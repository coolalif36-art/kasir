import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { isSqlConfigured } from './src/db/index.ts';
import {
  DEFAULT_STORE_ID,
  loadPersistedStoreState,
  savePersistedStoreState,
} from './src/db/users.ts';
import {
  downloadSupabaseStorageJson,
  getSupabaseEnvConfig,
  isSupabaseConfigured,
  listSupabaseStorageFiles,
  uploadFileToSupabaseStorage,
  verifySupabaseAccessToken,
} from './src/lib/supabaseServer.ts';
import {
  loadPosDatabaseFromSupabase,
  savePosDatabaseToSupabase,
} from './src/lib/supabaseRepo.ts';
import type {
  AuditLogRecord,
  AuditModule,
  AuthUser,
  BarcodeFormat,
  BranchRecord,
  BundleCategory,
  BundleItemRecord,
  BundlePromoRecord,
  CashMovementCategory,
  CashMovementRecord,
  CashMovementSource,
  CashMovementType,
  CashierShiftRecord,
  CategoryRecord,
  Distributor,
  DistributorPurchase,
  DistributorReturnCondition,
  DistributorReturnItem,
  DistributorReturnRecord,
  DistributorReturnSettlement,
  LabelElement,
  LabelElementType,
  LabelTemplate,
  Member,
  MemberTier,
  PaymentMethod,
  PermissionKey,
  PriceMode,
  Product,
  ProductType,
  PurchasePaymentMethod,
  ReceiptSettings,
  ReceivablePaymentRecord,
  RolePermissionsMap,
  SalesExchangeItem,
  SalesRefundMethod,
  SalesReturnCondition,
  SalesReturnItem,
  SalesReturnRecord,
  SalesReturnType,
  StockLogRecord,
  StockOpnameItem,
  StockOpnameRecord,
  StoreConfig,
  TransactionItemRecord,
  TransactionMemberTier,
  TransactionPaymentStatus,
  TransactionRecord,
  UnitRecord,
  UserRole,
} from './src/types/pos';

function isBookCategoryName(categoryName: string): boolean {
  const c = (categoryName || '').toLowerCase();
  if (!c) return false;
  if (
    c.includes('buku tulis') ||
    c.includes('buku gambar') ||
    c.includes('kertas') ||
    c.includes('alat tulis') ||
    c.includes('atk') ||
    c.includes('kantor') ||
    c.includes('seni')
  ) {
    return false;
  }
  return (
    c.includes('buku') ||
    c.includes('novel') ||
    c.includes('fiksi') ||
    c.includes('pelajaran') ||
    c.includes('referensi') ||
    c.includes('kamus') ||
    c.includes('komik') ||
    c.includes('majalah') ||
    c.includes('kitab') ||
    c.includes('lks')
  );
}

function resolveProductType(
  product: Pick<Product, 'productType' | 'category' | 'sku' | 'unit'>
): ProductType {
  if (product.productType === 'book' || product.productType === 'atk') {
    return product.productType;
  }
  const sku = (product.sku || '').toUpperCase();
  const unit = (product.unit || '').toLowerCase();
  if (sku.startsWith('BKU') || unit === 'eksemplar' || isBookCategoryName(product.category)) {
    return 'book';
  }
  return 'atk';
}

interface StoredUser extends AuthUser {
  passwordHash: string;
  supabaseAuthId?: string;
  email?: string;
}

interface PosDatabase {
  store: StoreConfig;
  branches: BranchRecord[];
  users: StoredUser[];
  categories: CategoryRecord[];
  units: UnitRecord[];
  products: Product[];
  members: Member[];
  distributors: Distributor[];
  purchases: DistributorPurchase[];
  stockOpnames: StockOpnameRecord[];
  transactions: TransactionRecord[];
  stockLogs: StockLogRecord[];
  shifts: CashierShiftRecord[];
  cashMovements: CashMovementRecord[];
  salesReturns: SalesReturnRecord[];
  distributorReturns: DistributorReturnRecord[];
  bundles: BundlePromoRecord[];
  auditLogs: AuditLogRecord[];
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  supabaseAccessToken?: string;
}

const PORT = Number(process.env.PORT) || 3000;
const BOOTSTRAP_OWNER_EMAIL = 'coolalif36@gmail.com';

function resolveWritableDataDir(): string {
  const preferred = path.resolve(process.cwd(), 'data');
  try {
    fs.mkdirSync(preferred, { recursive: true });
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.resolve('/tmp', 'kasirnusa-data');
    try {
      fs.mkdirSync(fallback, { recursive: true });
    } catch {
      // keep fallback path
    }
    return fallback;
  }
}

const DATA_DIR = resolveWritableDataDir();
const STORE_FILE = path.resolve(DATA_DIR, 'pos-store.json');

if (!STORE_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid data storage path configuration.');
}

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const VALID_ROLES: UserRole[] = ['owner', 'manager', 'cashier', 'warehouse'];
const VALID_TIERS: MemberTier[] = ['regular', 'silver', 'gold', 'platinum'];
const VALID_PAYMENTS: PaymentMethod[] = ['cash', 'qris', 'transfer', 'card', 'credit'];
const VALID_NON_CREDIT_PAYMENTS: Array<Exclude<PaymentMethod, 'credit'>> = [
  'cash',
  'qris',
  'transfer',
  'card',
];
const VALID_PRICE_MODES: PriceMode[] = ['auto', 'retail', 'member', 'gold', 'wholesale'];

const ALL_PERMISSIONS: PermissionKey[] = [
  'pos_checkout',
  'pos_discount',
  'inventory_view',
  'inventory_manage',
  'inventory_cost',
  'stock_adjust',
  'members_manage',
  'distributors_manage',
  'reports_view',
  'reports_profit',
  'transactions_edit',
  'transactions_void',
  'receivables_manage',
  'returns_manage',
  'bundles_manage',
  'receipt_settings',
  'branches_manage',
  'users_manage',
  'audit_backup',
];

function createDefaultPermissions(): RolePermissionsMap {
  return {
    owner: {
      pos_checkout: true,
      pos_discount: true,
      inventory_view: true,
      inventory_manage: true,
      inventory_cost: true,
      stock_adjust: true,
      members_manage: true,
      distributors_manage: true,
      reports_view: true,
      reports_profit: true,
      transactions_edit: true,
      transactions_void: true,
      receivables_manage: true,
      returns_manage: true,
      bundles_manage: true,
      receipt_settings: true,
      branches_manage: true,
      users_manage: true,
      audit_backup: true,
    },
    manager: {
      pos_checkout: true,
      pos_discount: true,
      inventory_view: true,
      inventory_manage: true,
      inventory_cost: true,
      stock_adjust: true,
      members_manage: true,
      distributors_manage: true,
      reports_view: true,
      reports_profit: true,
      transactions_edit: true,
      transactions_void: true,
      receivables_manage: true,
      returns_manage: true,
      bundles_manage: true,
      receipt_settings: true,
      branches_manage: true,
      users_manage: false,
      audit_backup: true,
    },
    cashier: {
      pos_checkout: true,
      pos_discount: false,
      inventory_view: true,
      inventory_manage: false,
      inventory_cost: false,
      stock_adjust: false,
      members_manage: true,
      distributors_manage: false,
      reports_view: true,
      reports_profit: false,
      transactions_edit: false,
      transactions_void: false,
      receivables_manage: true,
      returns_manage: true,
      bundles_manage: false,
      receipt_settings: true,
      branches_manage: false,
      users_manage: false,
      audit_backup: false,
    },
    warehouse: {
      pos_checkout: false,
      pos_discount: false,
      inventory_view: true,
      inventory_manage: true,
      inventory_cost: true,
      stock_adjust: true,
      members_manage: false,
      distributors_manage: true,
      reports_view: true,
      reports_profit: false,
      transactions_edit: false,
      transactions_void: false,
      receivables_manage: false,
      returns_manage: true,
      bundles_manage: false,
      receipt_settings: false,
      branches_manage: false,
      users_manage: false,
      audit_backup: false,
    },
  };
}

function createDefaultReceipt(): ReceiptSettings {
  return {
    paperWidth: '58mm',
    headerSubtitle: 'Buku Pelajaran, Novel & Alat Tulis Kantor Lengkap',
    footerMessage: 'Terima kasih telah berbelanja. Buku & ATK yang sudah dibeli dapat ditukar maks. 3 hari dengan nota.',
    promoMessage: 'Daftar Member Pelajar, Instansi & Reseller untuk harga khusus & poin!',
    showCashier: true,
    showMember: true,
    showSku: false,
    showPriceTier: true,
    showSavings: true,
    showTax: true,
    autoCut: true,
    copies: 1,
  };
}

function createDefaultCategories(now: string): CategoryRecord[] {
  return [
    { id: 'cat_pelajaran', code: 'KAT-001', name: 'Buku Pelajaran & Sekolah', description: 'Buku paket SD/SMP/SMA, LKS, dan buku ujian', active: true, createdAt: now, updatedAt: now },
    { id: 'cat_novel', code: 'KAT-002', name: 'Novel & Fiksi', description: 'Novel lokal, terjemahan, dan sastra populer', active: true, createdAt: now, updatedAt: now },
    { id: 'cat_anak', code: 'KAT-003', name: 'Buku Anak & Referensi', description: 'Komik edukasi, kamus, dan ensiklopedia', active: true, createdAt: now, updatedAt: now },
    { id: 'cat_tulis', code: 'KAT-004', name: 'Alat Tulis & Pulpen', description: 'Pulpen, pensil 2B, spidol, penghapus, dan correction tape', active: true, createdAt: now, updatedAt: now },
    { id: 'cat_kertas', code: 'KAT-005', name: 'Kertas, Buku Tulis & Map', description: 'Kertas HVS, buku tulis SiDU, binder, dan map snelhecter', active: true, createdAt: now, updatedAt: now },
    { id: 'cat_kantor', code: 'KAT-006', name: 'Perlengkapan Kantor & Filing', description: 'Stapler, binder clip, ordner, lakban, dan kalkulator', active: true, createdAt: now, updatedAt: now },
    { id: 'cat_seni', code: 'KAT-007', name: 'Perlengkapan Gambar & Seni', description: 'Pensil warna, krayon, buku gambar, dan kuas cat air', active: true, createdAt: now, updatedAt: now },
  ];
}

function createDefaultUnits(now: string): UnitRecord[] {
  return [
    { id: 'unt_pcs', code: 'PCS', name: 'pcs', conversionNote: 'Satuan eceran / buah', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_eks', code: 'EKS', name: 'eksemplar', conversionNote: 'Satuan buku per jilid / eksemplar', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_pak', code: 'PAK', name: 'pak', conversionNote: '1 pak (umumnya isi 10 buku tulis / 12 map)', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_lsn', code: 'LSN', name: 'lusin', conversionNote: '1 lusin = 12 pcs', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_box', code: 'BOX', name: 'box', conversionNote: '1 box pulpen / clip (umumnya isi 12 pcs)', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_rim', code: 'RIM', name: 'rim', conversionNote: '1 rim = 500 lembar kertas HVS', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_set', code: 'SET', name: 'set', conversionNote: '1 set alat gambar / penggaris', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_roll', code: 'ROL', name: 'roll', conversionNote: '1 roll lakban / sampul plastik', active: true, createdAt: now, updatedAt: now },
    { id: 'unt_dus', code: 'DUS', name: 'dus', conversionNote: '1 dus grosir (misal 5 rim HVS / 12 pak)', active: true, createdAt: now, updatedAt: now },
  ];
}

function createDefaultBranches(now: string, address: string, phone: string): BranchRecord[] {
  return [
    {
      id: 'br_pusat',
      code: 'PST',
      name: 'Toko Pusat',
      address,
      phone,
      notes: 'Cabang utama / gudang pusat',
      isMain: true,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function createEmptyDb(): PosDatabase {
  const now = new Date().toISOString();
  const defaultAddress = 'Jl. Pendidikan Raya No. 24, Bandung';
  const defaultPhone = '022-5550192';
  return {
    store: {
      name: 'Toko Buku & ATK KasirNusa',
      address: defaultAddress,
      phone: defaultPhone,
      taxRate: 11,
      silverThreshold: 300000,
      goldThreshold: 1500000,
      platinumThreshold: 4000000,
      pointsPerAmount: 10000,
      seededDemo: false,
      receipt: createDefaultReceipt(),
      permissions: createDefaultPermissions(),
      updatedAt: now,
    },
    branches: createDefaultBranches(now, defaultAddress, defaultPhone),
    users: [],
    categories: createDefaultCategories(now),
    units: createDefaultUnits(now),
    products: [],
    members: [],
    distributors: [],
    purchases: [],
    stockOpnames: [],
    transactions: [],
    stockLogs: [],
    shifts: [],
    cashMovements: [],
    salesReturns: [],
    distributorReturns: [],
    bundles: [],
    auditLogs: [],
  };
}

function hydratePosDatabase(parsed: Partial<PosDatabase>): PosDatabase {
  const base = createEmptyDb();
  const now = new Date().toISOString();

  const mergedStore: StoreConfig = {
    ...base.store,
    ...(parsed.store || {}),
    receipt: { ...base.store.receipt, ...(parsed.store?.receipt || {}) },
    permissions: {
      owner: base.store.permissions.owner,
      manager: { ...base.store.permissions.manager, ...(parsed.store?.permissions?.manager || {}) },
      cashier: { ...base.store.permissions.cashier, ...(parsed.store?.permissions?.cashier || {}) },
      warehouse: { ...base.store.permissions.warehouse, ...(parsed.store?.permissions?.warehouse || {}) },
    },
  };

  const branches: BranchRecord[] =
    Array.isArray(parsed.branches) && parsed.branches.length > 0
      ? parsed.branches
      : createDefaultBranches(now, mergedStore.address, mergedStore.phone);

  if (!branches.some((b) => b.isMain)) {
    branches[0].isMain = true;
  }
  const mainBranch = branches.find((b) => b.isMain) || branches[0];

  const products: Product[] = (Array.isArray(parsed.products) ? parsed.products : []).map((p) => {
    const hasMap = p.branchStocks && Object.keys(p.branchStocks).length > 0;
    const branchStocks: Record<string, number> = hasMap
      ? { ...p.branchStocks }
      : { [mainBranch.id]: Math.max(0, Math.round(Number(p.stock) || 0)) };
    const totalStock = Object.values(branchStocks).reduce(
      (sum, v) => sum + Math.max(0, Math.round(Number(v) || 0)),
      0
    );
    return {
      ...p,
      branchStocks,
      stock: totalStock,
    };
  });

  const transactions: TransactionRecord[] = (
    Array.isArray(parsed.transactions) ? parsed.transactions : []
  ).map((t) =>
    t.branchId
      ? t
      : {
          ...t,
          branchId: mainBranch.id,
          branchName: mainBranch.name,
          branchAddress: mainBranch.address || mergedStore.address,
          branchPhone: mainBranch.phone || mergedStore.phone,
        }
  );

  const purchases: DistributorPurchase[] = (
    Array.isArray(parsed.purchases) ? parsed.purchases : []
  ).map((po) =>
    po.branchId ? po : { ...po, branchId: mainBranch.id, branchName: mainBranch.name }
  );

  const stockOpnames: StockOpnameRecord[] = (
    Array.isArray(parsed.stockOpnames) ? parsed.stockOpnames : []
  ).map((op) =>
    op.branchId ? op : { ...op, branchId: mainBranch.id, branchName: mainBranch.name }
  );

  const stockLogs: StockLogRecord[] = (
    Array.isArray(parsed.stockLogs) ? parsed.stockLogs : []
  ).map((log) =>
    log.branchId ? log : { ...log, branchId: mainBranch.id, branchName: mainBranch.name }
  );

  return {
    store: mergedStore,
    branches,
    users: Array.isArray(parsed.users) ? parsed.users : [],
    categories:
      Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories
        : base.categories,
    units:
      Array.isArray(parsed.units) && parsed.units.length > 0
        ? parsed.units
        : base.units,
    products,
    members: Array.isArray(parsed.members) ? parsed.members : [],
    distributors: Array.isArray(parsed.distributors) ? parsed.distributors : [],
    purchases,
    stockOpnames,
    transactions,
    stockLogs,
    shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
    cashMovements: Array.isArray(parsed.cashMovements) ? parsed.cashMovements : [],
    salesReturns: Array.isArray(parsed.salesReturns) ? parsed.salesReturns : [],
    distributorReturns: Array.isArray(parsed.distributorReturns) ? parsed.distributorReturns : [],
    bundles: Array.isArray(parsed.bundles) ? parsed.bundles : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
  };
}

function loadDbFromDisk(): PosDatabase {
  try {
    if (!fs.existsSync(STORE_FILE)) {
      return createEmptyDb();
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PosDatabase>;
    return hydratePosDatabase(parsed);
  } catch (err) {
    console.error('Failed to read local POS fallback datastore:', err);
    return createEmptyDb();
  }
}

function saveDbToDiskFallback(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = path.resolve(DATA_DIR, `pos-store.${crypto.randomBytes(6).toString('hex')}.tmp`);
    if (!tmpFile.startsWith(DATA_DIR + path.sep)) return;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tmpFile, STORE_FILE);
  } catch (err) {
    console.error('Local fallback datastore write skipped:', err);
  }
}

function isRemoteDbConfigured(): boolean {
  return isSupabaseConfigured() || isSqlConfigured();
}

let db: PosDatabase = isRemoteDbConfigured() ? createEmptyDb() : loadDbFromDisk();
let dbLoadedFromRemote = false;
let dbLoadedWithSupabaseAuth = false;
let dbLastLoadedAt = 0;
let dbDirty = false;
let inFlightRemoteLoad: Promise<void> | null = null;
let persistQueue: Promise<void> = Promise.resolve();

async function ensureDbLoaded(forceRefresh = false, userAccessToken?: string): Promise<void> {
  if (!isRemoteDbConfigured()) return;
  const needsAuthUpgrade =
    isSupabaseConfigured() && Boolean(userAccessToken) && !dbLoadedWithSupabaseAuth;
  const isStale = Date.now() - dbLastLoadedAt > 10_000;
  if (dbLoadedFromRemote && !forceRefresh && !needsAuthUpgrade && (!isStale || dbDirty)) {
    return;
  }
  if (!inFlightRemoteLoad) {
    inFlightRemoteLoad = (async () => {
      try {
        let persisted: Record<string, unknown> | null = null;
        if (isSupabaseConfigured()) {
          persisted = await loadPosDatabaseFromSupabase(userAccessToken);
          if (userAccessToken) {
            dbLoadedWithSupabaseAuth = true;
          }
        } else if (isSqlConfigured()) {
          persisted = await loadPersistedStoreState(DEFAULT_STORE_ID);
        }

        if (persisted) {
          db = hydratePosDatabase(persisted as Partial<PosDatabase>);
        } else if (!dbLoadedFromRemote && !isSupabaseConfigured()) {
          // One-time migration if local fallback file already had store data
          const diskData = loadDbFromDisk();
          if (diskData.users.length > 0 || diskData.products.length > 0) {
            db = diskData;
            dbDirty = true;
          }
        }
        dbLoadedFromRemote = true;
        dbLastLoadedAt = Date.now();
      } finally {
        inFlightRemoteLoad = null;
      }
    })();
  }
  await inFlightRemoteLoad;
}

function saveDb(): void {
  dbDirty = true;
  if (!isRemoteDbConfigured()) {
    saveDbToDiskFallback();
  }
}

async function flushDbToStorage(userAccessToken?: string): Promise<void> {
  if (!isRemoteDbConfigured() || !dbDirty) return;

  const ownerWithAuth = db.users.find((u) => u.supabaseAuthId);
  const snapshot = JSON.parse(JSON.stringify(db)) as Record<string, unknown>;
  const meta = {
    name: db.store.name,
    address: db.store.address,
    phone: db.store.phone,
    taxRate: db.store.taxRate,
  };

  const task = persistQueue.then(async () => {
    if (isSupabaseConfigured()) {
      await savePosDatabaseToSupabase(
        snapshot,
        ownerWithAuth?.supabaseAuthId || null,
        userAccessToken
      );
    } else if (isSqlConfigured()) {
      await savePersistedStoreState(
        snapshot,
        meta,
        ownerWithAuth?.supabaseAuthId || null,
        DEFAULT_STORE_ID
      );
    }
    dbDirty = false;
    dbLastLoadedAt = Date.now();
  });

  // Keep queue healthy even if one write fails
  persistQueue = task.catch(() => {});
  await task;
}

// =========================================================================
// Cryptographic Password Hashing & Session Tokens
// =========================================================================
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      iat: Date.now(),
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
      jti: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): { sub: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeStringEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;
    return { sub: parsed.sub };
  } catch {
    return null;
  }
}

function getMainBranch(): BranchRecord {
  const main = db.branches.find((b) => b.isMain) || db.branches[0];
  if (main) return main;
  const now = new Date().toISOString();
  const created = createDefaultBranches(now, db.store.address, db.store.phone)[0];
  db.branches.push(created);
  return created;
}

function isUserBranchLocked(user: StoredUser): boolean {
  return user.role !== 'owner' && Boolean(user.branchId && user.branchId.trim());
}

function resolveAuthorizedBranch(
  user: StoredUser,
  requestedBranchId?: unknown,
  requireActive = true
): { branch?: BranchRecord; error?: string; status?: number } {
  const reqId = typeof requestedBranchId === 'string' ? requestedBranchId.trim() : '';

  if (isUserBranchLocked(user)) {
    if (reqId && reqId !== user.branchId) {
      return {
        status: 403,
        error: 'Akun Anda hanya diizinkan mengelola cabang penugasan Anda.',
      };
    }
    const assigned = db.branches.find((b) => b.id === user.branchId);
    if (!assigned) {
      return {
        status: 403,
        error: 'Cabang penugasan akun Anda tidak ditemukan. Hubungi Pemilik Toko.',
      };
    }
    if (requireActive && !assigned.active) {
      return {
        status: 403,
        error: `Cabang "${assigned.name}" sedang dinonaktifkan.`,
      };
    }
    return { branch: assigned };
  }

  const target = reqId
    ? db.branches.find((b) => b.id === reqId)
    : db.branches.find((b) => b.isMain && b.active) ||
      db.branches.find((b) => b.active) ||
      getMainBranch();

  if (!target) {
    return { status: 400, error: 'Cabang yang dipilih tidak ditemukan.' };
  }
  if (requireActive && !target.active) {
    return { status: 400, error: `Cabang "${target.name}" sedang dinonaktifkan.` };
  }
  return { branch: target };
}

function getBranchStock(product: Product, branchId: string): number {
  if (!product.branchStocks) {
    const main = getMainBranch();
    product.branchStocks = { [main.id]: Math.max(0, Math.round(Number(product.stock) || 0)) };
  }
  return Math.max(0, Math.round(Number(product.branchStocks[branchId]) || 0));
}

function setBranchStock(product: Product, branchId: string, nextQty: number): void {
  if (!product.branchStocks) {
    const main = getMainBranch();
    product.branchStocks = { [main.id]: Math.max(0, Math.round(Number(product.stock) || 0)) };
  }
  product.branchStocks[branchId] = Math.max(0, Math.round(nextQty));
  product.stock = Object.values(product.branchStocks).reduce(
    (sum, v) => sum + Math.max(0, Math.round(Number(v) || 0)),
    0
  );
}

function sanitizeUser(u: StoredUser): AuthUser {
  const effectiveBranchId = u.role === 'owner' ? '' : u.branchId || '';
  const branch = effectiveBranchId ? db.branches.find((b) => b.id === effectiveBranchId) : undefined;
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    branchId: effectiveBranchId,
    branchName: branch ? branch.name : 'Semua Cabang',
    active: u.active,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function cleanNum(val: unknown, min = 0, max = 1_000_000_000): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function genInvoiceNumber(prefix = 'INV'): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const r = String(crypto.randomInt(1000, 9999));
  return `${prefix}-${y}${m}${d}-${r}`;
}

function hasPermission(user: StoredUser, perm: PermissionKey): boolean {
  if (user.role === 'owner') return true;
  return Boolean(db.store.permissions[user.role]?.[perm]);
}

function resolveServerItemPrice(
  product: Product,
  qty: number,
  memberTier: TransactionMemberTier,
  priceMode: PriceMode
) {
  const retail = Math.max(0, product.priceRetail);
  const member = Math.max(0, product.priceMember || retail);
  const gold = Math.max(0, product.priceGold || member);
  const wholesale = Math.max(0, product.priceWholesale || gold);
  const minQty = Math.max(1, product.wholesaleMinQty || 5);

  if (priceMode !== 'auto') {
    const map = { retail, member, gold, wholesale };
    return { unitPrice: map[priceMode], appliedTier: priceMode, retailPrice: retail };
  }

  const candidates: Array<{ tier: 'retail' | 'member' | 'gold' | 'wholesale'; price: number }> = [
    { tier: 'retail', price: retail },
  ];
  if (memberTier === 'silver') candidates.push({ tier: 'member', price: member });
  if (memberTier === 'gold') candidates.push({ tier: 'gold', price: gold });
  if (memberTier === 'platinum') candidates.push({ tier: 'wholesale', price: wholesale });
  if (qty >= minQty) candidates.push({ tier: 'wholesale', price: wholesale });

  candidates.sort((a, b) => a.price - b.price);
  return { unitPrice: candidates[0].price, appliedTier: candidates[0].tier, retailPrice: retail };
}

function computeTier(totalSpent: number, store: StoreConfig): MemberTier {
  if (totalSpent >= store.platinumThreshold) return 'platinum';
  if (totalSpent >= store.goldThreshold) return 'gold';
  if (totalSpent >= store.silverThreshold) return 'silver';
  return 'regular';
}

function recordAuditLog(
  actor: StoredUser,
  module: AuditModule,
  action: string,
  summary: string,
  opts?: { targetId?: string; branch?: BranchRecord | { id?: string; name?: string } | null }
) {
  db.auditLogs.unshift({
    id: genId('aud'),
    module,
    action: action.slice(0, 80),
    summary: summary.slice(0, 280),
    targetId: opts?.targetId,
    branchId: opts?.branch?.id || '',
    branchName: opts?.branch?.name || '',
    actorId: actor.id,
    actorName: actor.displayName,
    actorRole: actor.role,
    createdAt: new Date().toISOString(),
  });
  if (db.auditLogs.length > 600) {
    db.auditLogs.length = 600;
  }
}

function computeShiftTotals(shift: CashierShiftRecord, endIsoOverride?: string) {
  const startTs = new Date(shift.openedAt).getTime();
  const endTs = new Date(endIsoOverride || shift.closedAt || new Date().toISOString()).getTime();

  let cashSalesTotal = 0;
  let qrisSalesTotal = 0;
  let transferSalesTotal = 0;
  let cardSalesTotal = 0;
  let creditSalesTotal = 0;
  let nonCashSalesTotal = 0;
  let grossSalesTotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  let receivableCashTotal = 0;
  let cashRefundTotal = 0;
  let drawerCashInTotal = 0;
  let drawerExpenseTotal = 0;
  let nonDrawerExpenseTotal = 0;
  let transactionCount = 0;

  for (const tx of db.transactions) {
    if (tx.status !== 'completed') continue;
    const txBranchId = tx.branchId || 'br_pusat';
    if (txBranchId !== shift.branchId) continue;

    const txTs = new Date(tx.createdAt).getTime();
    if (tx.cashierId === shift.cashierId && txTs >= startTs && txTs <= endTs) {
      transactionCount += 1;
      grossSalesTotal += tx.grandTotal;
      discountTotal += (tx.discountAmount || 0) + (tx.bundleDiscount || 0);
      taxTotal += tx.taxAmount || 0;

      if (tx.paymentMethod === 'cash') {
        cashSalesTotal += tx.grandTotal;
      } else if (tx.paymentMethod === 'qris') {
        qrisSalesTotal += tx.grandTotal;
        nonCashSalesTotal += tx.grandTotal;
      } else if (tx.paymentMethod === 'transfer') {
        transferSalesTotal += tx.grandTotal;
        nonCashSalesTotal += tx.grandTotal;
      } else if (tx.paymentMethod === 'card') {
        cardSalesTotal += tx.grandTotal;
        nonCashSalesTotal += tx.grandTotal;
      } else if (tx.paymentMethod === 'credit') {
        creditSalesTotal += tx.grandTotal;
      }
    }

    if (Array.isArray(tx.receivablePayments)) {
      for (const pay of tx.receivablePayments) {
        const payTs = new Date(pay.paidAt).getTime();
        if (pay.actorId === shift.cashierId && payTs >= startTs && payTs <= endTs) {
          if (pay.paymentMethod === 'cash') {
            receivableCashTotal += pay.amount;
          } else {
            nonCashSalesTotal += pay.amount;
          }
        }
      }
    }
  }

  for (const ret of db.salesReturns) {
    if (ret.branchId !== shift.branchId || ret.actorId !== shift.cashierId) continue;
    const retTs = new Date(ret.createdAt).getTime();
    if (retTs >= startTs && retTs <= endTs && ret.refundMethod === 'cash' && ret.netRefund > 0) {
      cashRefundTotal += ret.netRefund;
    }
  }

  for (const cm of db.cashMovements) {
    if (cm.branchId !== shift.branchId) continue;
    const cmTs = new Date(cm.createdAt).getTime();
    const belongsToShift =
      cm.shiftId === shift.id ||
      (!cm.shiftId && cm.actorId === shift.cashierId && cmTs >= startTs && cmTs <= endTs);
    if (!belongsToShift) continue;

    if (cm.type === 'cash_in') {
      if (cm.source === 'drawer') {
        drawerCashInTotal += cm.amount;
      }
    } else {
      if (cm.source === 'drawer') {
        drawerExpenseTotal += cm.amount;
      } else {
        nonDrawerExpenseTotal += cm.amount;
      }
    }
  }

  const expectedCash = Math.max(
    0,
    Math.round(
      shift.openingCash +
        cashSalesTotal +
        receivableCashTotal +
        drawerCashInTotal -
        cashRefundTotal -
        drawerExpenseTotal
    )
  );

  return {
    cashSalesTotal: Math.round(cashSalesTotal),
    qrisSalesTotal: Math.round(qrisSalesTotal),
    transferSalesTotal: Math.round(transferSalesTotal),
    cardSalesTotal: Math.round(cardSalesTotal),
    creditSalesTotal: Math.round(creditSalesTotal),
    nonCashSalesTotal: Math.round(nonCashSalesTotal),
    grossSalesTotal: Math.round(grossSalesTotal),
    discountTotal: Math.round(discountTotal),
    taxTotal: Math.round(taxTotal),
    receivableCashTotal: Math.round(receivableCashTotal),
    cashRefundTotal: Math.round(cashRefundTotal),
    drawerCashInTotal: Math.round(drawerCashInTotal),
    drawerExpenseTotal: Math.round(drawerExpenseTotal),
    nonDrawerExpenseTotal: Math.round(nonDrawerExpenseTotal),
    transactionCount,
    expectedCash,
  };
}

function buildBootstrapForUser(user: StoredUser) {
  const canCost = hasPermission(user, 'inventory_cost');
  const canProfit = hasPermission(user, 'reports_profit');
  const canUsers = hasPermission(user, 'users_manage');
  const canAudit = hasPermission(user, 'audit_backup') || canUsers;
  const lockedBranchId = isUserBranchLocked(user) ? user.branchId! : null;

  const safeProducts = db.products.map((p) => (canCost ? p : { ...p, costPrice: 0 }));

  const scopedTransactions = lockedBranchId
    ? db.transactions.filter((t) => t.branchId === lockedBranchId)
    : db.transactions;
  const safeTransactions = scopedTransactions.map((t) =>
    canProfit
      ? t
      : {
          ...t,
          totalCost: 0,
          grossProfit: 0,
          items: t.items.map((i) => ({ ...i, costPrice: 0 })),
        }
  );

  const scopedOpnames = lockedBranchId
    ? db.stockOpnames.filter((op) => op.branchId === lockedBranchId)
    : db.stockOpnames;
  const safeOpnames = scopedOpnames.map((op) =>
    canCost
      ? op
      : {
          ...op,
          totalDiffValue: 0,
          items: op.items.map((i) => ({ ...i, costPrice: 0, diffValue: 0 })),
        }
  );

  const scopedPurchases = lockedBranchId
    ? db.purchases.filter((po) => po.branchId === lockedBranchId)
    : db.purchases;

  const scopedStockLogs = lockedBranchId
    ? db.stockLogs.filter((l) => l.branchId === lockedBranchId)
    : db.stockLogs;

  const scopedShifts = (
    lockedBranchId ? db.shifts.filter((s) => s.branchId === lockedBranchId) : db.shifts
  ).map((s) => {
    if (s.status !== 'open') return s;
    const live = computeShiftTotals(s);
    return {
      ...s,
      ...live,
    };
  });

  const scopedCashMovements = lockedBranchId
    ? db.cashMovements.filter((cm) => cm.branchId === lockedBranchId)
    : db.cashMovements;

  const scopedSalesReturns = lockedBranchId
    ? db.salesReturns.filter((r) => r.branchId === lockedBranchId)
    : db.salesReturns;

  const scopedDistributorReturns = lockedBranchId
    ? db.distributorReturns.filter((r) => r.branchId === lockedBranchId)
    : db.distributorReturns;

  const scopedAuditLogs = canAudit
    ? (lockedBranchId
        ? db.auditLogs.filter((a) => !a.branchId || a.branchId === lockedBranchId)
        : db.auditLogs
      ).slice(0, 300)
    : [];

  return {
    user: sanitizeUser(user),
    store: db.store,
    branches: db.branches,
    categories: db.categories,
    units: db.units,
    products: safeProducts,
    members: db.members,
    distributors: db.distributors,
    purchases:
      hasPermission(user, 'distributors_manage') || hasPermission(user, 'stock_adjust')
        ? scopedPurchases
        : [],
    stockOpnames:
      hasPermission(user, 'stock_adjust') || hasPermission(user, 'inventory_view')
        ? safeOpnames
        : [],
    transactions: safeTransactions,
    stockLogs: scopedStockLogs,
    shifts: scopedShifts,
    cashMovements: scopedCashMovements,
    salesReturns: scopedSalesReturns,
    distributorReturns:
      hasPermission(user, 'returns_manage') || hasPermission(user, 'stock_adjust')
        ? scopedDistributorReturns
        : [],
    bundles: db.bundles,
    auditLogs: scopedAuditLogs,
    users: canUsers ? db.users.map(sanitizeUser) : [sanitizeUser(user)],
  };
}

async function resolveUserFromSupabaseToken(
  accessToken: string,
  fallbackDisplayName?: string
): Promise<StoredUser | null> {
  try {
    const sbUser = await verifySupabaseAccessToken(accessToken);
    if (!sbUser?.id) return null;

    const email = (sbUser.email || '').trim().toLowerCase();
    const metaName =
      typeof sbUser.user_metadata?.display_name === 'string'
        ? sbUser.user_metadata.display_name
        : typeof sbUser.user_metadata?.full_name === 'string'
          ? sbUser.user_metadata.full_name
          : '';
    const displayName = (fallbackDisplayName || metaName || email.split('@')[0] || 'Pemilik Toko')
      .trim()
      .slice(0, 100);

    let user = db.users.find(
      (u) =>
        u.supabaseAuthId === sbUser.id ||
        (email && u.email && u.email.toLowerCase() === email)
    );

    if (!user) {
      const canAutoProvisionOwner =
        db.users.length === 0 || (email && email === BOOTSTRAP_OWNER_EMAIL.toLowerCase());
      if (!canAutoProvisionOwner) {
        return null;
      }

      const now = new Date().toISOString();
      const baseUsername =
        (email.split('@')[0] || 'owner')
          .toLowerCase()
          .replace(/[^a-z0-9_.-]/g, '')
          .slice(0, 32) || 'owner';
      let uniqueUsername = baseUsername;
      let suffix = 1;
      while (db.users.some((u) => u.username.toLowerCase() === uniqueUsername)) {
        uniqueUsername = `${baseUsername}${suffix++}`;
      }

      user = {
        id: genId('usr'),
        username: uniqueUsername,
        displayName,
        role: 'owner',
        active: true,
        passwordHash: '',
        supabaseAuthId: sbUser.id,
        email: email || undefined,
        createdAt: now,
        updatedAt: now,
      };
      db.users.push(user);
      saveDb();
    } else if (!user.supabaseAuthId) {
      user.supabaseAuthId = sbUser.id;
      if (email && !user.email) user.email = email;
      user.updatedAt = new Date().toISOString();
      saveDb();
    }

    if (!user.active) return null;
    return user;
  } catch (err) {
    console.error('Supabase token verification failed:', err);
    return null;
  }
}

// =========================================================================
// Auth & Permission Middleware
// =========================================================================
async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesi login tidak ditemukan. Silakan masuk kembali.' });
    return;
  }
  const token = authHeader.slice(7).trim();

  // 1. Check fast server-signed HMAC token (for staff username/password login)
  const decodedHmac = verifySessionToken(token);
  if (decodedHmac) {
    const user = db.users.find((u) => u.id === decodedHmac.sub);
    if (!user || !user.active) {
      res.status(403).json({ error: 'Akun Anda tidak aktif atau tidak ditemukan.' });
      return;
    }
    req.authUser = user;
    next();
    return;
  }

  // 2. Verify Supabase Auth JWT (for cloud owner/staff accounts)
  try {
    const sbUser = await resolveUserFromSupabaseToken(token);
    if (!sbUser) {
      res.status(401).json({ error: 'Sesi login telah berakhir atau akun belum terdaftar di toko ini.' });
      return;
    }
    req.authUser = sbUser;
    req.supabaseAccessToken = token;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(500).json({ error: 'Gagal memverifikasi sesi login.' });
  }
}

function requirePermission(perm: PermissionKey) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser || !hasPermission(req.authUser, perm)) {
      res.status(403).json({ error: 'Peran Anda tidak memiliki hak akses untuk tindakan ini.' });
      return;
    }
    next();
  };
}

// =========================================================================
// Express Application Setup
// =========================================================================
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));

// Health Check (Public, fast Cloud Run startup probe — never touches DB)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Public Supabase Client Config (only exposes SUPABASE_URL & public SUPABASE_ANON_KEY)
app.get('/api/auth/config', (_req, res) => {
  const cfg = getSupabaseEnvConfig();
  res.json({
    enabled: Boolean(cfg.url && cfg.anonKey),
    url: cfg.url,
    anonKey: cfg.anonKey,
  });
});

// Lazy Supabase/DB hydration + atomic pre-response durability middleware for all /api/* routes
app.use('/api', async (req: AuthedRequest, res, next) => {
  if (req.path === '/health' || req.path === '/auth/config') {
    next();
    return;
  }

  // Extract caller's Supabase JWT (if present and not a local HMAC staff token) for RLS queries
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const rawToken = authHeader.slice(7).trim();
    if (rawToken && !verifySessionToken(rawToken)) {
      req.supabaseAccessToken = rawToken;
    }
  }

  try {
    await ensureDbLoaded(false, req.supabaseAccessToken);
  } catch (err) {
    console.error('Database load error on API request:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal terhubung ke database toko.',
    });
    return;
  }

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (dbDirty && isRemoteDbConfigured()) {
        flushDbToStorage(req.supabaseAccessToken)
          .then(() => {
            origJson(body);
          })
          .catch((err) => {
            console.error('Database persist error before response:', err);
            if (!res.headersSent) {
              res.status(500);
              origJson({
                error:
                  err instanceof Error
                    ? err.message
                    : 'Gagal menyimpan perubahan ke database.',
              });
            }
          });
        return res;
      }
      return origJson(body);
    }) as typeof res.json;
  }

  next();
});

function applyBackupPayloadToDb(raw: unknown): { ok: true } | { ok: false; error: string } {
  const obj = raw as Record<string, unknown> | null | undefined;
  const payload = (obj?.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown> | null | undefined;
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: 'Format file backup JSON tidak valid.' };
  }
  if (
    !payload.store ||
    typeof payload.store !== 'object' ||
    !Array.isArray(payload.products) ||
    !Array.isArray(payload.transactions)
  ) {
    return {
      ok: false,
      error: 'File backup tidak lengkap (wajib memuat data toko, produk, dan transaksi).',
    };
  }

  const base = createEmptyDb();
  const payloadStore = payload.store as Partial<StoreConfig>;
  const nextBranches: BranchRecord[] =
    Array.isArray(payload.branches) && payload.branches.length > 0
      ? (payload.branches as BranchRecord[])
      : db.branches.length > 0
        ? db.branches
        : base.branches;

  const mergedStore: StoreConfig = {
    ...base.store,
    ...payloadStore,
    receipt: { ...base.store.receipt, ...(payloadStore.receipt || {}) },
    permissions: {
      owner: base.store.permissions.owner,
      manager: { ...base.store.permissions.manager, ...(payloadStore.permissions?.manager || {}) },
      cashier: { ...base.store.permissions.cashier, ...(payloadStore.permissions?.cashier || {}) },
      warehouse: { ...base.store.permissions.warehouse, ...(payloadStore.permissions?.warehouse || {}) },
    },
    updatedAt: new Date().toISOString(),
  };

  // Preserve current user accounts & password hashes so login sessions remain intact and secure
  db.store = mergedStore;
  db.branches = nextBranches;
  db.categories =
    Array.isArray(payload.categories) && payload.categories.length > 0
      ? (payload.categories as CategoryRecord[])
      : base.categories;
  db.units =
    Array.isArray(payload.units) && payload.units.length > 0
      ? (payload.units as UnitRecord[])
      : base.units;
  db.products = payload.products as Product[];
  db.members = Array.isArray(payload.members) ? (payload.members as Member[]) : [];
  db.distributors = Array.isArray(payload.distributors) ? (payload.distributors as Distributor[]) : [];
  db.purchases = Array.isArray(payload.purchases) ? (payload.purchases as DistributorPurchase[]) : [];
  db.stockOpnames = Array.isArray(payload.stockOpnames) ? (payload.stockOpnames as StockOpnameRecord[]) : [];
  db.transactions = payload.transactions as TransactionRecord[];
  db.stockLogs = Array.isArray(payload.stockLogs) ? (payload.stockLogs as StockLogRecord[]) : [];
  db.shifts = Array.isArray(payload.shifts) ? (payload.shifts as CashierShiftRecord[]) : [];
  db.cashMovements = Array.isArray(payload.cashMovements) ? (payload.cashMovements as CashMovementRecord[]) : [];
  db.salesReturns = Array.isArray(payload.salesReturns) ? (payload.salesReturns as SalesReturnRecord[]) : [];
  db.distributorReturns = Array.isArray(payload.distributorReturns)
    ? (payload.distributorReturns as DistributorReturnRecord[])
    : [];
  db.bundles = Array.isArray(payload.bundles) ? (payload.bundles as BundlePromoRecord[]) : [];
  db.auditLogs = Array.isArray(payload.auditLogs) ? (payload.auditLogs as AuditLogRecord[]) : [];

  return { ok: true };
}

// Auth Status (Public)
app.get('/api/auth/status', (_req, res) => {
  res.json({
    needsSetup: db.users.length === 0,
    storeName: db.store.name,
    supabaseEnabled: isSupabaseConfigured(),
  });
});

// Supabase Auth Session Exchange Endpoint (Links Supabase Auth Account to SQL tables)
app.post('/api/auth/supabase/session', async (req: AuthedRequest, res) => {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const bodyToken = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';
  const accessToken = bearerToken || bodyToken;

  if (!accessToken) {
    res.status(401).json({ error: 'Token sesi Supabase tidak ditemukan.' });
    return;
  }

  req.supabaseAccessToken = accessToken;

  try {
    // Re-hydrate using caller's Supabase JWT so RLS-protected store data is always loaded first
    if (isSupabaseConfigured()) {
      await ensureDbLoaded(true, accessToken);
    }

    const wasEmpty = db.users.length === 0;
    const displayName = cleanStr(req.body?.displayName, 100);
    const user = await resolveUserFromSupabaseToken(accessToken, displayName || undefined);
    if (!user) {
      res.status(403).json({
        error: 'Akun email ini belum terdaftar sebagai pengelola toko. Hubungi Pemilik Toko.',
      });
      return;
    }

    const restoreBackup = req.body?.restoreBackup;
    const storeName = cleanStr(req.body?.storeName, 100);
    if (wasEmpty && restoreBackup && typeof restoreBackup === 'object') {
      const applied = applyBackupPayloadToDb(restoreBackup);
      if (!applied.ok) {
        res.status(400).json({ error: applied.error });
        return;
      }
      recordAuditLog(
        user,
        'system',
        'Restore Saat Login Pertama',
        `Memulihkan backup (${db.products.length} barang, ${db.transactions.length} transaksi)`
      );
      saveDb();
    }
    if (wasEmpty && storeName) {
      db.store.name = storeName;
      db.store.updatedAt = new Date().toISOString();
      saveDb();
    }

    res.json({
      token: accessToken,
      data: buildBootstrapForUser(user),
    });
  } catch (err) {
    console.error('Supabase sign-in route failed:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal masuk dengan akun Supabase.',
    });
  }
});

// One-time Initial Owner Setup (locks permanently after first owner is registered)
app.post('/api/auth/setup', (req, res) => {
  if (db.users.length > 0) {
    res.status(403).json({ error: 'Setup awal sudah selesai. Silakan login dengan akun terdaftar.' });
    return;
  }

  const username = cleanStr(req.body?.username, 40).toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  const displayName = cleanStr(req.body?.displayName, 100);
  const storeName = cleanStr(req.body?.storeName, 100);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const restoreBackup = req.body?.restoreBackup;

  if (username.length < 3) {
    res.status(400).json({ error: 'Username minimal 3 karakter (huruf, angka, titik, atau underscore).' });
    return;
  }
  if (displayName.length < 2) {
    res.status(400).json({ error: 'Nama lengkap wajib diisi.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
    return;
  }

  if (restoreBackup !== undefined && restoreBackup !== null) {
    const applied = applyBackupPayloadToDb(restoreBackup);
    if (!applied.ok) {
      res.status(400).json({ error: applied.error });
      return;
    }
  }

  const now = new Date().toISOString();
  const owner: StoredUser = {
    id: genId('usr'),
    username,
    displayName,
    role: 'owner',
    active: true,
    passwordHash: hashPassword(password),
    createdAt: now,
    updatedAt: now,
  };

  if (storeName) {
    db.store.name = storeName;
    db.store.updatedAt = now;
  }
  db.users.push(owner);
  if (restoreBackup) {
    recordAuditLog(
      owner,
      'system',
      'Restore Saat Setup Awal',
      `Membuat akun pemilik dan memulihkan backup (${db.products.length} barang, ${db.transactions.length} transaksi, ${db.members.length} member)`
    );
  }
  saveDb();

  const token = signSessionToken(owner.id);
  res.status(201).json({
    token,
    data: buildBootstrapForUser(owner),
  });
});

// Username & Password Login
app.post('/api/auth/login', (req, res) => {
  const username = cleanStr(req.body?.username, 40).toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    res.status(400).json({ error: 'Username dan kata sandi wajib diisi.' });
    return;
  }

  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const hasRealEnvPasscode = envPasscode.length >= 8 && !envPasscode.startsWith('MY_');
  if (hasRealEnvPasscode && username === 'admin' && timingSafeStringEqual(password, envPasscode)) {
    let adminUser = db.users.find((u) => u.role === 'owner' && u.active);
    if (!adminUser) {
      const now = new Date().toISOString();
      adminUser = {
        id: genId('usr'),
        username: 'admin',
        displayName: 'Pemilik Toko',
        role: 'owner',
        active: true,
        passwordHash: hashPassword(envPasscode),
        createdAt: now,
        updatedAt: now,
      };
      db.users.push(adminUser);
      saveDb();
    }
    const token = signSessionToken(adminUser.id);
    res.json({ token, data: buildBootstrapForUser(adminUser) });
    return;
  }

  const found = db.users.find((u) => u.username.toLowerCase() === username);
  if (!found || !verifyPassword(password, found.passwordHash)) {
    res.status(401).json({ error: 'Username atau kata sandi salah.' });
    return;
  }
  if (!found.active) {
    res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan. Hubungi Pemilik Toko.' });
    return;
  }

  const token = signSessionToken(found.id);
  res.json({
    token,
    data: buildBootstrapForUser(found),
  });
});

// Full State Bootstrap / Refresh
app.get('/api/state', requireAuth, (req: AuthedRequest, res) => {
  res.json(buildBootstrapForUser(req.authUser!));
});

// Explicit User-Triggered Demo Data Seeding (Toko Buku & ATK)
app.post('/api/store/seed-demo', requireAuth, requirePermission('inventory_manage'), (req: AuthedRequest, res) => {
  if (db.store.seededDemo) {
    res.json(buildBootstrapForUser(req.authUser!));
    return;
  }
  const now = new Date().toISOString();

  // Ensure Bookstore & ATK categories and units exist
  for (const cat of createDefaultCategories(now)) {
    if (!db.categories.some((c) => c.name.toLowerCase() === cat.name.toLowerCase())) {
      db.categories.push(cat);
    }
  }
  for (const unit of createDefaultUnits(now)) {
    if (!db.units.some((u) => u.name.toLowerCase() === unit.name.toLowerCase())) {
      db.units.push(unit);
    }
  }

  const distBuku: Distributor = {
    id: genId('dst'),
    code: 'DST-001',
    name: 'PT Distribusi Buku Nusantara',
    contactPerson: 'Hendra Gunawan',
    phone: '0812-8890-1122',
    email: 'order@distribusibuku.co.id',
    address: 'Jl. Palmerah Selatan No. 18, Jakarta Pusat',
    supplyCategory: 'Buku Pelajaran, Novel & Kamus',
    paymentTerms: 'Tempo 30 Hari',
    notes: 'Distributor resmi penerbit nasional, retur buku edisi lama maks. 60 hari',
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  const distKertas: Distributor = {
    id: genId('dst'),
    code: 'DST-002',
    name: 'CV Sumber Kertas & ATK Jaya',
    contactPerson: 'Dewi Anggraini',
    phone: '0813-4421-9008',
    email: 'sales@sumberkertasatk.id',
    address: 'Kawasan Pergudangan Soekarno-Hatta Blok B-9, Bandung',
    supplyCategory: 'Kertas HVS, Buku Tulis & Map',
    paymentTerms: 'Tempo 14 Hari',
    notes: 'Minimal order 10 dus HVS gratis kirim area kota',
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  const distAtk: Distributor = {
    id: genId('dst'),
    code: 'DST-003',
    name: 'PT Prima Alat Tulis Mandiri',
    contactPerson: 'Rudi Hartono',
    phone: '0815-7721-3344',
    email: 'cs@primaatk.co.id',
    address: 'Jl. Mangga Dua Raya Blok D-14, Jakarta Utara',
    supplyCategory: 'Pulpen, Pensil, Spidol & Perlengkapan Kantor',
    paymentTerms: 'Tunai / COD',
    notes: 'Diskon faktur 3% untuk pembelian di atas Rp 5.000.000',
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  db.distributors.push(distBuku, distKertas, distAtk);

  const demoProducts: Array<Omit<Product, 'id' | 'createdAt' | 'updatedAt'>> = [
    {
      sku: 'ATK-SDU-38',
      barcode: '8991389220381',
      name: 'Buku Tulis Sinar Dunia (SiDU) 38 Lembar',
      category: 'Kertas, Buku Tulis & Map',
      publisherBrand: 'Sinar Dunia (SiDU)',
      authorVariant: '38 Lembar Garis',
      shelfLocation: 'Rak B1',
      unit: 'pcs',
      packUnit: 'pak',
      packConversion: 10,
      distributorId: distKertas.id,
      distributorName: distKertas.name,
      costPrice: 2800,
      priceRetail: 4000,
      priceMember: 3800,
      priceGold: 3500,
      priceWholesale: 3200,
      wholesaleMinQty: 10,
      stock: 180,
      minStock: 30,
      active: true,
    },
    {
      sku: 'KRT-HVS-A475',
      barcode: '8991389310754',
      name: 'Kertas HVS A4 75gsm Sinar Dunia (1 Rim)',
      category: 'Kertas, Buku Tulis & Map',
      publisherBrand: 'Sinar Dunia (SiDU)',
      authorVariant: 'A4 · 75 gsm · 500 Lbr',
      shelfLocation: 'Rak B2',
      unit: 'rim',
      packUnit: 'dus',
      packConversion: 5,
      distributorId: distKertas.id,
      distributorName: distKertas.name,
      costPrice: 46500,
      priceRetail: 56000,
      priceMember: 54000,
      priceGold: 52000,
      priceWholesale: 49500,
      wholesaleMinQty: 5,
      stock: 45,
      minStock: 10,
      active: true,
    },
    {
      sku: 'ATK-JYK-JK100',
      barcode: '8993988281009',
      name: 'Pulpen Gel Joyko JK-100 0.5mm Hitam',
      category: 'Alat Tulis & Pulpen',
      publisherBrand: 'Joyko',
      authorVariant: 'Gel 0.5mm Hitam',
      shelfLocation: 'Etalase A1',
      unit: 'pcs',
      packUnit: 'box',
      packConversion: 12,
      distributorId: distAtk.id,
      distributorName: distAtk.name,
      costPrice: 2100,
      priceRetail: 3500,
      priceMember: 3200,
      priceGold: 2900,
      priceWholesale: 2500,
      wholesaleMinQty: 12,
      stock: 144,
      minStock: 24,
      active: true,
    },
    {
      sku: 'ATK-FBC-2B',
      barcode: '4005401112525',
      name: 'Pensil 2B Faber-Castell Castell 9000 Asli Ujian',
      category: 'Alat Tulis & Pulpen',
      publisherBrand: 'Faber-Castell',
      authorVariant: '2B Komputer / Ujian',
      shelfLocation: 'Etalase A2',
      unit: 'pcs',
      packUnit: 'lusin',
      packConversion: 12,
      distributorId: distAtk.id,
      distributorName: distAtk.name,
      costPrice: 3600,
      priceRetail: 5500,
      priceMember: 5000,
      priceGold: 4600,
      priceWholesale: 4200,
      wholesaleMinQty: 12,
      stock: 96,
      minStock: 24,
      active: true,
    },
    {
      sku: 'ATK-SNW-BG12',
      barcode: '4970129727514',
      name: 'Spidol Whiteboard Snowman BG-12 Hitam',
      category: 'Alat Tulis & Pulpen',
      publisherBrand: 'Snowman',
      authorVariant: 'Boardmarker Hitam',
      shelfLocation: 'Etalase A3',
      unit: 'pcs',
      packUnit: 'lusin',
      packConversion: 12,
      distributorId: distAtk.id,
      distributorName: distAtk.name,
      costPrice: 6800,
      priceRetail: 10000,
      priceMember: 9500,
      priceGold: 8800,
      priceWholesale: 8000,
      wholesaleMinQty: 12,
      stock: 10,
      minStock: 12,
      active: true,
    },
    {
      sku: 'BKU-NVL-BUMI',
      barcode: '9786020332956',
      name: 'Novel Bumi (Edisi Revisi)',
      category: 'Novel & Fiksi',
      publisherBrand: 'Gramedia Pustaka Utama',
      authorVariant: 'Tere Liye',
      shelfLocation: 'Rak F1',
      unit: 'eksemplar',
      packUnit: '',
      packConversion: 1,
      distributorId: distBuku.id,
      distributorName: distBuku.name,
      costPrice: 68000,
      priceRetail: 99000,
      priceMember: 92000,
      priceGold: 88000,
      priceWholesale: 82000,
      wholesaleMinQty: 5,
      stock: 18,
      minStock: 4,
      active: true,
    },
    {
      sku: 'BKU-SMP-MTK8',
      barcode: '9786231801234',
      name: 'Matematika SMP/MTs Kelas 8 Kurikulum Merdeka',
      category: 'Buku Pelajaran & Sekolah',
      publisherBrand: 'Penerbit Erlangga',
      authorVariant: 'Tim Kurikulum Merdeka',
      shelfLocation: 'Rak P2',
      unit: 'eksemplar',
      packUnit: 'pak',
      packConversion: 10,
      distributorId: distBuku.id,
      distributorName: distBuku.name,
      costPrice: 74000,
      priceRetail: 105000,
      priceMember: 98000,
      priceGold: 92000,
      priceWholesale: 85000,
      wholesaleMinQty: 10,
      stock: 32,
      minStock: 8,
      active: true,
    },
    {
      sku: 'BKU-KMS-ENG',
      barcode: '9789792211450',
      name: 'Kamus Lengkap Inggris-Indonesia & Indonesia-Inggris (HC)',
      category: 'Buku Anak & Referensi',
      publisherBrand: 'Gramedia Pustaka Utama',
      authorVariant: 'John M. Echols & Hassan Shadily',
      shelfLocation: 'Rak R1',
      unit: 'eksemplar',
      packUnit: '',
      packConversion: 1,
      distributorId: distBuku.id,
      distributorName: distBuku.name,
      costPrice: 112000,
      priceRetail: 158000,
      priceMember: 148000,
      priceGold: 140000,
      priceWholesale: 130000,
      wholesaleMinQty: 3,
      stock: 6,
      minStock: 4,
      active: true,
    },
    {
      sku: 'ATK-MAP-SNLF4',
      barcode: '8997021104022',
      name: 'Map Snelhecter Plastik Folio (F4) Transparan',
      category: 'Kertas, Buku Tulis & Map',
      publisherBrand: 'Bantex / InterX',
      authorVariant: 'Folio F4 Bening',
      shelfLocation: 'Rak C1',
      unit: 'pcs',
      packUnit: 'pak',
      packConversion: 12,
      distributorId: distKertas.id,
      distributorName: distKertas.name,
      costPrice: 2200,
      priceRetail: 4000,
      priceMember: 3600,
      priceGold: 3200,
      priceWholesale: 2800,
      wholesaleMinQty: 12,
      stock: 84,
      minStock: 24,
      active: true,
    },
    {
      sku: 'ATK-JYK-BC200',
      barcode: '8993988292005',
      name: 'Binder Clip Joyko No. 200 (41mm)',
      category: 'Perlengkapan Kantor & Filing',
      publisherBrand: 'Joyko',
      authorVariant: 'Ukuran 41mm Hitam',
      shelfLocation: 'Rak C2',
      unit: 'box',
      packUnit: 'dus',
      packConversion: 12,
      distributorId: distAtk.id,
      distributorName: distAtk.name,
      costPrice: 12500,
      priceRetail: 18500,
      priceMember: 17000,
      priceGold: 16000,
      priceWholesale: 14500,
      wholesaleMinQty: 6,
      stock: 5,
      minStock: 8,
      active: true,
    },
  ];

  const mainBranch = getMainBranch();
  let secondBranch = db.branches.find((b) => !b.isMain);
  if (!secondBranch) {
    secondBranch = {
      id: genId('br'),
      code: 'CBG2',
      name: 'Cabang Kampus Selatan',
      address: 'Jl. Dipatiukur No. 68, Bandung',
      phone: '022-5550844',
      notes: 'Outlet dekat area kampus & sekolah',
      isMain: false,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    db.branches.push(secondBranch);
  }

  for (const p of demoProducts) {
    const mainQty = Math.ceil(p.stock * 0.65);
    const secondQty = Math.max(0, p.stock - mainQty);
    db.products.push({
      ...p,
      productType: resolveProductType(p),
      branchStocks: {
        [mainBranch.id]: mainQty,
        [secondBranch.id]: secondQty,
      },
      stock: mainQty + secondQty,
      id: genId('prd'),
      createdAt: now,
      updatedAt: now,
    });
  }

  db.members.push(
    {
      id: genId('mbr'),
      memberCode: 'MBR-001',
      name: 'Dina Kartika (Pelajar SMA)',
      tier: 'silver',
      phone: '0812-3300-4411',
      email: 'dina.kartika@contoh.id',
      address: 'Jl. Dipatiukur No. 14, Bandung',
      notes: 'Pelanggan rutin novel & buku tulis',
      points: 45,
      totalSpent: 450000,
      transactionCount: 5,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: genId('mbr'),
      memberCode: 'MBR-002',
      name: 'SMP Harapan Bangsa (Bendahara BOS)',
      tier: 'gold',
      phone: '022-4209-1122',
      email: 'pengadaan@smpharapan.sch.id',
      address: 'Jl. Cihampelas No. 88, Bandung',
      notes: 'Pengadaan rutin kertas HVS, spidol, dan buku paket',
      points: 280,
      totalSpent: 2800000,
      transactionCount: 11,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: genId('mbr'),
      memberCode: 'MBR-003',
      name: 'Toko Fotokopi & ATK Berkah (Reseller)',
      tier: 'platinum',
      phone: '0813-7788-2211',
      email: 'berkah.atk@contoh.id',
      address: 'Ruko Pendidikan Blok A-3, Cimahi',
      notes: 'Mitra grosir tetap untuk HVS, buku tulis & pulpen box',
      points: 620,
      totalSpent: 6200000,
      transactionCount: 24,
      createdAt: now,
      updatedAt: now,
    }
  );

  if (db.bundles.length === 0 && db.products.length >= 4) {
    const atkProducts = db.products.filter((p) => resolveProductType(p) === 'atk');
    const bookProducts = db.products.filter((p) => resolveProductType(p) === 'book');
    const pickAtk = atkProducts.slice(0, 3);
    if (pickAtk.length >= 2) {
      const bundleItems: BundleItemRecord[] = pickAtk.map((p, idx) => ({
        productId: p.id,
        sku: p.sku,
        productName: p.name,
        unit: p.unit,
        qty: idx === 0 ? 2 : 1,
      }));
      const normalTotal = bundleItems.reduce((sum, bi) => {
        const prod = db.products.find((p) => p.id === bi.productId);
        return sum + (prod ? prod.priceRetail * bi.qty : 0);
      }, 0);
      db.bundles.push({
        id: genId('bnd'),
        code: 'PKT-ATK-01',
        barcode: '899900000101',
        name: 'Paket Alat Tulis Tahun Ajaran Baru',
        description: 'Paket hemat ATK pelajar untuk persiapan masuk sekolah',
        category: 'sekolah',
        items: bundleItems,
        normalTotal,
        bundlePrice: Math.max(1000, Math.round((normalTotal * 0.88) / 500) * 500),
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    if (bookProducts.length >= 2) {
      const bItems: BundleItemRecord[] = bookProducts.slice(0, 2).map((p) => ({
        productId: p.id,
        sku: p.sku,
        productName: p.name,
        unit: p.unit,
        qty: 1,
      }));
      const normalTotal = bItems.reduce((sum, bi) => {
        const prod = db.products.find((p) => p.id === bi.productId);
        return sum + (prod ? prod.priceRetail * bi.qty : 0);
      }, 0);
      db.bundles.push({
        id: genId('bnd'),
        code: 'PKT-BKU-01',
        barcode: '899900000202',
        name: 'Paket Baca & Belajar Hemat',
        description: 'Bundling khusus koleksi buku pilihan dengan diskon paket',
        category: 'buku',
        items: bItems,
        normalTotal,
        bundlePrice: Math.max(1000, Math.round((normalTotal * 0.9) / 500) * 500),
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  db.store.seededDemo = true;
  db.store.updatedAt = now;
  recordAuditLog(req.authUser!, 'system', 'Seed Data Demo', 'Memuat katalog demo Toko Buku & ATK beserta cabang & bundling');
  saveDb();

  res.json(buildBootstrapForUser(req.authUser!));
});

// =========================================================================
// Branches (Multi-Cabang) & Inter-Branch Stock Transfer
// =========================================================================
app.post('/api/branches', requireAuth, requirePermission('branches_manage'), (req, res) => {
  const b = req.body || {};
  const name = cleanStr(b.name, 80);
  const code =
    cleanStr(b.code, 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '') ||
    `CBG${db.branches.length + 1}`;
  if (!name) {
    res.status(400).json({ error: 'Nama cabang wajib diisi.' });
    return;
  }
  if (db.branches.some((br) => br.code.toLowerCase() === code.toLowerCase())) {
    res.status(409).json({ error: `Kode cabang "${code}" sudah digunakan.` });
    return;
  }
  if (db.branches.some((br) => br.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: `Cabang "${name}" sudah terdaftar.` });
    return;
  }
  const now = new Date().toISOString();
  const branch: BranchRecord = {
    id: genId('br'),
    code,
    name,
    address: cleanStr(b.address, 200),
    phone: cleanStr(b.phone, 30),
    notes: cleanStr(b.notes, 200),
    isMain: false,
    active: b.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.branches.push(branch);
  saveDb();
  res.status(201).json({ branch });
});

app.put('/api/branches/:id', requireAuth, requirePermission('branches_manage'), (req, res) => {
  const branch = db.branches.find((br) => br.id === req.params.id);
  if (!branch) {
    res.status(404).json({ error: 'Cabang tidak ditemukan.' });
    return;
  }
  const b = req.body || {};
  const nextName = cleanStr(b.name, 80) || branch.name;
  const nextCode =
    cleanStr(b.code, 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || branch.code;

  if (db.branches.some((br) => br.id !== branch.id && br.code.toLowerCase() === nextCode.toLowerCase())) {
    res.status(409).json({ error: `Kode cabang "${nextCode}" sudah digunakan cabang lain.` });
    return;
  }
  if (db.branches.some((br) => br.id !== branch.id && br.name.toLowerCase() === nextName.toLowerCase())) {
    res.status(409).json({ error: `Nama cabang "${nextName}" sudah digunakan.` });
    return;
  }
  if (branch.isMain && b.active === false) {
    res.status(400).json({ error: 'Cabang utama (Pusat) tidak dapat dinonaktifkan.' });
    return;
  }
  if (b.active === false && db.branches.filter((br) => br.active && br.id !== branch.id).length === 0) {
    res.status(400).json({ error: 'Harus ada minimal 1 cabang yang aktif.' });
    return;
  }

  branch.code = nextCode;
  branch.name = nextName;
  branch.address = cleanStr(b.address, 200);
  branch.phone = cleanStr(b.phone, 30);
  branch.notes = cleanStr(b.notes, 200);
  branch.active = branch.isMain ? true : b.active !== false;
  branch.updatedAt = new Date().toISOString();

  saveDb();
  res.json({ branch });
});

app.delete('/api/branches/:id', requireAuth, requirePermission('branches_manage'), (req, res) => {
  const idx = db.branches.findIndex((br) => br.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Cabang tidak ditemukan.' });
    return;
  }
  const branch = db.branches[idx];
  if (branch.isMain) {
    res.status(400).json({ error: 'Cabang utama (Toko Pusat) tidak dapat dihapus.' });
    return;
  }
  const remainingStock = db.products.reduce(
    (sum, p) => sum + getBranchStock(p, branch.id),
    0
  );
  if (remainingStock > 0) {
    res.status(400).json({
      error: `Cabang "${branch.name}" masih memiliki ${remainingStock} unit stok. Transfer stok ke cabang lain terlebih dahulu sebelum menghapus.`,
    });
    return;
  }
  const assignedUsers = db.users.filter((u) => u.branchId === branch.id);
  if (assignedUsers.length > 0) {
    res.status(400).json({
      error: `Masih ada ${assignedUsers.length} akun pengguna yang ditugaskan di cabang ini. Pindahkan penugasan akun terlebih dahulu.`,
    });
    return;
  }
  for (const p of db.products) {
    if (p.branchStocks && Object.prototype.hasOwnProperty.call(p.branchStocks, branch.id)) {
      delete p.branchStocks[branch.id];
    }
  }
  db.branches.splice(idx, 1);
  saveDb();
  res.json({ ok: true });
});

app.post('/api/stock/transfer', requireAuth, requirePermission('stock_adjust'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const product = db.products.find((p) => p.id === b.productId);
  if (!product) {
    res.status(404).json({ error: 'Produk tidak ditemukan.' });
    return;
  }
  const fromCheck = resolveAuthorizedBranch(req.authUser!, b.fromBranchId, true);
  if (!fromCheck.branch) {
    res.status(fromCheck.status || 400).json({ error: fromCheck.error || 'Cabang asal tidak valid.' });
    return;
  }
  const toBranch = db.branches.find((br) => br.id === cleanStr(b.toBranchId, 60));
  if (!toBranch || !toBranch.active) {
    res.status(400).json({ error: 'Cabang tujuan tidak ditemukan atau sedang nonaktif.' });
    return;
  }
  if (fromCheck.branch.id === toBranch.id) {
    res.status(400).json({ error: 'Cabang asal dan cabang tujuan tidak boleh sama.' });
    return;
  }
  const qty = Math.round(cleanNum(b.qty, 0, 1_000_000));
  if (qty <= 0) {
    res.status(400).json({ error: 'Jumlah transfer minimal 1 unit.' });
    return;
  }
  const fromBefore = getBranchStock(product, fromCheck.branch.id);
  if (fromBefore < qty) {
    res.status(400).json({
      error: `Stok "${product.name}" di ${fromCheck.branch.name} hanya ${fromBefore} ${product.unit}.`,
    });
    return;
  }

  const toBefore = getBranchStock(product, toBranch.id);
  const fromAfter = fromBefore - qty;
  const toAfter = toBefore + qty;
  const now = new Date().toISOString();
  const refId = genInvoiceNumber('TRF');
  const noteText = cleanStr(b.notes, 160);

  setBranchStock(product, fromCheck.branch.id, fromAfter);
  setBranchStock(product, toBranch.id, toAfter);
  product.updatedAt = now;

  db.stockLogs.unshift(
    {
      id: genId('slg'),
      branchId: toBranch.id,
      branchName: toBranch.name,
      productId: product.id,
      productName: product.name,
      type: 'transfer_in',
      quantityChange: qty,
      stockBefore: toBefore,
      stockAfter: toAfter,
      reason: `Terima transfer dari ${fromCheck.branch.name}${noteText ? ` · ${noteText}` : ''}`,
      referenceId: refId,
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      createdAt: now,
    },
    {
      id: genId('slg'),
      branchId: fromCheck.branch.id,
      branchName: fromCheck.branch.name,
      productId: product.id,
      productName: product.name,
      type: 'transfer_out',
      quantityChange: -qty,
      stockBefore: fromBefore,
      stockAfter: fromAfter,
      reason: `Kirim transfer ke ${toBranch.name}${noteText ? ` · ${noteText}` : ''}`,
      referenceId: refId,
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      createdAt: now,
    }
  );

  saveDb();
  res.json({ product, referenceId: refId });
});

// =========================================================================
// Products & Bulk Excel Import
// =========================================================================
app.post('/api/products', requireAuth, requirePermission('inventory_manage'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const sku = cleanStr(b.sku, 40).replace(/[^a-zA-Z0-9_.-]/g, '');
  const name = cleanStr(b.name, 120);
  if (!sku || !name) {
    res.status(400).json({ error: 'SKU dan nama produk wajib diisi.' });
    return;
  }
  if (db.products.some((p) => p.sku.toLowerCase() === sku.toLowerCase())) {
    res.status(409).json({ error: `SKU "${sku}" sudah digunakan oleh produk lain.` });
    return;
  }

  const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId, false);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error });
    return;
  }
  const targetBranch = branchCheck.branch;

  const dist = db.distributors.find((d) => d.id === b.distributorId);
  const now = new Date().toISOString();
  const canCost = hasPermission(req.authUser!, 'inventory_cost');
  const retail = cleanNum(b.priceRetail);

  const category = cleanStr(b.category, 60) || 'Alat Tulis & Pulpen';
  const unit = cleanStr(b.unit, 24) || 'pcs';
  const explicitType: ProductType | undefined =
    b.productType === 'book' || b.productType === 'atk' ? b.productType : undefined;
  const initialStock = Math.round(cleanNum(b.stock, 0, 10_000_000));

  const product: Product = {
    id: genId('prd'),
    sku,
    barcode: cleanStr(b.barcode, 64),
    name,
    productType: resolveProductType({ productType: explicitType, category, sku, unit }),
    category,
    publisherBrand: cleanStr(b.publisherBrand, 80),
    authorVariant: cleanStr(b.authorVariant, 80),
    shelfLocation: cleanStr(b.shelfLocation, 40),
    unit,
    packUnit: cleanStr(b.packUnit, 24),
    packConversion: Math.round(cleanNum(b.packConversion ?? 1, 1, 10000)),
    distributorId: dist ? dist.id : '',
    distributorName: dist ? dist.name : cleanStr(b.distributorName, 100),
    costPrice: canCost ? cleanNum(b.costPrice) : 0,
    priceRetail: retail,
    priceMember: cleanNum(b.priceMember ?? retail),
    priceGold: cleanNum(b.priceGold ?? retail),
    priceWholesale: cleanNum(b.priceWholesale ?? retail),
    wholesaleMinQty: Math.round(cleanNum(b.wholesaleMinQty, 1, 100000)),
    stock: initialStock,
    branchStocks: { [targetBranch.id]: initialStock },
    minStock: Math.round(cleanNum(b.minStock, 0, 1_000_000)),
    active: b.active !== false,
    createdAt: now,
    updatedAt: now,
  };

  db.products.push(product);
  saveDb();
  res.status(201).json({ product });
});

app.put('/api/products/:id', requireAuth, requirePermission('inventory_manage'), (req: AuthedRequest, res) => {
  const product = db.products.find((p) => p.id === req.params.id);
  if (!product) {
    res.status(404).json({ error: 'Produk tidak ditemukan.' });
    return;
  }
  const b = req.body || {};
  const sku = cleanStr(b.sku, 40).replace(/[^a-zA-Z0-9_.-]/g, '') || product.sku;
  const name = cleanStr(b.name, 120) || product.name;
  const dist = db.distributors.find((d) => d.id === b.distributorId);
  const canCost = hasPermission(req.authUser!, 'inventory_cost');
  const category = cleanStr(b.category, 60) || 'Alat Tulis & Pulpen';
  const unit = cleanStr(b.unit, 24) || 'pcs';
  const explicitType: ProductType | undefined =
    b.productType === 'book' || b.productType === 'atk' ? b.productType : product.productType;

  const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId, false);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error });
    return;
  }
  const targetBranch = branchCheck.branch;

  product.sku = sku;
  product.barcode = cleanStr(b.barcode, 64);
  product.name = name;
  product.productType = resolveProductType({ productType: explicitType, category, sku, unit });
  product.category = category;
  product.publisherBrand = cleanStr(b.publisherBrand, 80);
  product.authorVariant = cleanStr(b.authorVariant, 80);
  product.shelfLocation = cleanStr(b.shelfLocation, 40);
  product.unit = unit;
  product.packUnit = cleanStr(b.packUnit, 24);
  product.packConversion = Math.round(cleanNum(b.packConversion ?? 1, 1, 10000));
  product.distributorId = dist ? dist.id : '';
  product.distributorName = dist ? dist.name : cleanStr(b.distributorName, 100);
  if (canCost) {
    product.costPrice = cleanNum(b.costPrice);
  }
  product.priceRetail = cleanNum(b.priceRetail);
  product.priceMember = cleanNum(b.priceMember);
  product.priceGold = cleanNum(b.priceGold);
  product.priceWholesale = cleanNum(b.priceWholesale);
  product.wholesaleMinQty = Math.round(cleanNum(b.wholesaleMinQty, 1, 100000));
  if (b.stock !== undefined) {
    setBranchStock(product, targetBranch.id, Math.round(cleanNum(b.stock, 0, 10_000_000)));
  }
  product.minStock = Math.round(cleanNum(b.minStock, 0, 1_000_000));
  product.active = b.active !== false;
  product.updatedAt = new Date().toISOString();

  saveDb();
  res.json({ product });
});

app.delete('/api/products/:id', requireAuth, requirePermission('inventory_manage'), (req, res) => {
  const idx = db.products.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Produk tidak ditemukan.' });
    return;
  }
  db.products.splice(idx, 1);
  saveDb();
  res.json({ ok: true });
});

// Bulk Import Products from Excel
app.post('/api/products/import', requireAuth, requirePermission('inventory_manage'), (req: AuthedRequest, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0 || rows.length > 500) {
    res.status(400).json({ error: 'Jumlah baris import harus antara 1 sampai 500 barang.' });
    return;
  }

  const branchCheck = resolveAuthorizedBranch(req.authUser!, req.body?.branchId, true);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error });
    return;
  }
  const targetBranch = branchCheck.branch;

  const now = new Date().toISOString();
  const canCost = hasPermission(req.authUser!, 'inventory_cost');
  let createdCount = 0;
  let updatedCount = 0;

  for (const row of rows) {
    const sku = cleanStr(row?.sku, 40).replace(/[^a-zA-Z0-9_.-]/g, '');
    const name = cleanStr(row?.name, 120);
    if (!sku || !name) continue;

    const distName = cleanStr(row?.distributorName, 100);
    const matchedDist = distName
      ? db.distributors.find((d) => d.name.toLowerCase() === distName.toLowerCase())
      : undefined;

    const retail = cleanNum(row?.priceRetail);
    const existing = db.products.find((p) => p.sku.toLowerCase() === sku.toLowerCase());

    if (existing) {
      const prevStock = getBranchStock(existing, targetBranch.id);
      const nextStock = Math.round(cleanNum(row?.stock, 0, 10_000_000));
      existing.name = name;
      existing.barcode = cleanStr(row?.barcode, 64) || existing.barcode;
      existing.category = cleanStr(row?.category, 60) || existing.category;
      existing.publisherBrand = cleanStr(row?.publisherBrand, 80) || existing.publisherBrand || '';
      existing.authorVariant = cleanStr(row?.authorVariant, 80) || existing.authorVariant || '';
      existing.shelfLocation = cleanStr(row?.shelfLocation, 40) || existing.shelfLocation || '';
      existing.unit = cleanStr(row?.unit, 24) || existing.unit;
      existing.packUnit = cleanStr(row?.packUnit, 24) || existing.packUnit || '';
      existing.packConversion = Math.round(
        cleanNum(row?.packConversion ?? existing.packConversion ?? 1, 1, 10000)
      );
      if (matchedDist) {
        existing.distributorId = matchedDist.id;
        existing.distributorName = matchedDist.name;
      } else if (distName) {
        existing.distributorName = distName;
      }
      if (canCost) existing.costPrice = cleanNum(row?.costPrice);
      existing.priceRetail = retail;
      existing.priceMember = cleanNum(row?.priceMember ?? retail);
      existing.priceGold = cleanNum(row?.priceGold ?? retail);
      existing.priceWholesale = cleanNum(row?.priceWholesale ?? retail);
      existing.wholesaleMinQty = Math.round(cleanNum(row?.wholesaleMinQty, 1, 100000));
      setBranchStock(existing, targetBranch.id, nextStock);
      existing.minStock = Math.round(cleanNum(row?.minStock, 0, 1_000_000));
      existing.updatedAt = now;

      if (nextStock !== prevStock) {
        db.stockLogs.unshift({
          id: genId('slg'),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: existing.id,
          productName: existing.name,
          type: 'import',
          quantityChange: nextStock - prevStock,
          stockBefore: prevStock,
          stockAfter: nextStock,
          reason: `Pembaruan stok via Import Excel (${targetBranch.name})`,
          referenceId: `XLS-${Date.now().toString().slice(-6)}`,
          actorId: req.authUser!.id,
          actorName: req.authUser!.displayName,
          createdAt: now,
        });
      }
      updatedCount++;
    } else {
      const stock = Math.round(cleanNum(row?.stock, 0, 10_000_000));
      const importCategory = cleanStr(row?.category, 60) || 'Alat Tulis & Pulpen';
      const importUnit = cleanStr(row?.unit, 24) || 'pcs';
      const prod: Product = {
        id: genId('prd'),
        sku,
        barcode: cleanStr(row?.barcode, 64),
        name,
        productType: resolveProductType({ category: importCategory, sku, unit: importUnit }),
        category: importCategory,
        publisherBrand: cleanStr(row?.publisherBrand, 80),
        authorVariant: cleanStr(row?.authorVariant, 80),
        shelfLocation: cleanStr(row?.shelfLocation, 40),
        unit: importUnit,
        packUnit: cleanStr(row?.packUnit, 24),
        packConversion: Math.round(cleanNum(row?.packConversion ?? 1, 1, 10000)),
        distributorId: matchedDist ? matchedDist.id : '',
        distributorName: matchedDist ? matchedDist.name : distName,
        costPrice: canCost ? cleanNum(row?.costPrice) : 0,
        priceRetail: retail,
        priceMember: cleanNum(row?.priceMember ?? retail),
        priceGold: cleanNum(row?.priceGold ?? retail),
        priceWholesale: cleanNum(row?.priceWholesale ?? retail),
        wholesaleMinQty: Math.round(cleanNum(row?.wholesaleMinQty, 1, 100000)),
        stock,
        branchStocks: { [targetBranch.id]: stock },
        minStock: Math.round(cleanNum(row?.minStock, 0, 1_000_000)),
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      db.products.push(prod);
      if (stock > 0) {
        db.stockLogs.unshift({
          id: genId('slg'),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: prod.id,
          productName: prod.name,
          type: 'import',
          quantityChange: stock,
          stockBefore: 0,
          stockAfter: stock,
          reason: `Stok awal via Import Excel (${targetBranch.name})`,
          referenceId: `XLS-${Date.now().toString().slice(-6)}`,
          actorId: req.authUser!.id,
          actorName: req.authUser!.displayName,
          createdAt: now,
        });
      }
      createdCount++;
    }
  }

  saveDb();
  res.json({ createdCount, updatedCount });
});

// Stock Adjustment / Restock
app.post('/api/products/:id/adjust-stock', requireAuth, requirePermission('stock_adjust'), (req: AuthedRequest, res) => {
  const product = db.products.find((p) => p.id === req.params.id);
  if (!product) {
    res.status(404).json({ error: 'Produk tidak ditemukan.' });
    return;
  }

  const branchCheck = resolveAuthorizedBranch(req.authUser!, req.body?.branchId, true);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error });
    return;
  }
  const targetBranch = branchCheck.branch;

  const type = req.body?.type === 'restock' ? 'restock' : 'adjustment';
  const rawDelta = Math.round(Number(req.body?.quantityChange) || 0);
  if (rawDelta === 0) {
    res.status(400).json({ error: 'Jumlah perubahan stok tidak boleh 0.' });
    return;
  }

  const before = getBranchStock(product, targetBranch.id);
  const after = Math.max(0, before + rawDelta);
  const actualDelta = after - before;
  const now = new Date().toISOString();

  setBranchStock(product, targetBranch.id, after);
  product.updatedAt = now;

  db.stockLogs.unshift({
    id: genId('slg'),
    branchId: targetBranch.id,
    branchName: targetBranch.name,
    productId: product.id,
    productName: product.name,
    type,
    quantityChange: actualDelta,
    stockBefore: before,
    stockAfter: after,
    reason: cleanStr(req.body?.reason, 200) || (type === 'restock' ? 'Stok masuk' : 'Penyesuaian stok opname'),
    referenceId: `ADJ-${Date.now().toString().slice(-6)}`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.displayName,
    createdAt: now,
  });

  saveDb();
  res.json({ product });
});

// =========================================================================
// Distributors & Distributor Stock Purchases
// =========================================================================
app.post('/api/distributors', requireAuth, requirePermission('distributors_manage'), (req, res) => {
  const b = req.body || {};
  const code = cleanStr(b.code, 32).replace(/[^a-zA-Z0-9_-]/g, '');
  const name = cleanStr(b.name, 120);
  if (!code || !name) {
    res.status(400).json({ error: 'Kode dan nama distributor wajib diisi.' });
    return;
  }
  const now = new Date().toISOString();
  const distributor: Distributor = {
    id: genId('dst'),
    code,
    name,
    contactPerson: cleanStr(b.contactPerson, 100),
    phone: cleanStr(b.phone, 30),
    email: cleanStr(b.email, 160),
    address: cleanStr(b.address, 200),
    supplyCategory: cleanStr(b.supplyCategory, 80),
    paymentTerms: cleanStr(b.paymentTerms, 60) || 'Tunai / COD',
    notes: cleanStr(b.notes, 200),
    active: b.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.distributors.push(distributor);
  saveDb();
  res.status(201).json({ distributor });
});

app.put('/api/distributors/:id', requireAuth, requirePermission('distributors_manage'), (req, res) => {
  const dist = db.distributors.find((d) => d.id === req.params.id);
  if (!dist) {
    res.status(404).json({ error: 'Distributor tidak ditemukan.' });
    return;
  }
  const b = req.body || {};
  dist.code = cleanStr(b.code, 32).replace(/[^a-zA-Z0-9_-]/g, '') || dist.code;
  dist.name = cleanStr(b.name, 120) || dist.name;
  dist.contactPerson = cleanStr(b.contactPerson, 100);
  dist.phone = cleanStr(b.phone, 30);
  dist.email = cleanStr(b.email, 160);
  dist.address = cleanStr(b.address, 200);
  dist.supplyCategory = cleanStr(b.supplyCategory, 80);
  dist.paymentTerms = cleanStr(b.paymentTerms, 60) || 'Tunai / COD';
  dist.notes = cleanStr(b.notes, 200);
  dist.active = b.active !== false;
  dist.updatedAt = new Date().toISOString();

  // Keep linked product distributor names synced
  for (const p of db.products) {
    if (p.distributorId === dist.id) {
      p.distributorName = dist.name;
    }
  }
  saveDb();
  res.json({ distributor: dist });
});

app.delete('/api/distributors/:id', requireAuth, requirePermission('distributors_manage'), (req, res) => {
  const idx = db.distributors.findIndex((d) => d.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Distributor tidak ditemukan.' });
    return;
  }
  const removed = db.distributors.splice(idx, 1)[0];
  for (const p of db.products) {
    if (p.distributorId === removed.id) {
      p.distributorId = '';
    }
  }
  saveDb();
  res.json({ ok: true });
});

// =========================================================================
// Master Data: Categories & Units
// =========================================================================
app.post('/api/categories', requireAuth, requirePermission('inventory_manage'), (req, res) => {
  const b = req.body || {};
  const name = cleanStr(b.name, 60);
  const code =
    cleanStr(b.code, 24).replace(/[^a-zA-Z0-9_-]/g, '') ||
    `KAT-${String(db.categories.length + 1).padStart(3, '0')}`;
  if (!name) {
    res.status(400).json({ error: 'Nama kategori wajib diisi.' });
    return;
  }
  if (db.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: `Kategori "${name}" sudah terdaftar.` });
    return;
  }
  const now = new Date().toISOString();
  const category: CategoryRecord = {
    id: genId('cat'),
    code,
    name,
    description: cleanStr(b.description, 160),
    active: b.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.categories.push(category);
  saveDb();
  res.status(201).json({ category });
});

app.put('/api/categories/:id', requireAuth, requirePermission('inventory_manage'), (req, res) => {
  const cat = db.categories.find((c) => c.id === req.params.id);
  if (!cat) {
    res.status(404).json({ error: 'Kategori tidak ditemukan.' });
    return;
  }
  const b = req.body || {};
  const nextName = cleanStr(b.name, 60) || cat.name;
  if (
    db.categories.some(
      (c) => c.id !== cat.id && c.name.toLowerCase() === nextName.toLowerCase()
    )
  ) {
    res.status(409).json({ error: `Kategori "${nextName}" sudah digunakan.` });
    return;
  }
  const prevName = cat.name;
  cat.code = cleanStr(b.code, 24).replace(/[^a-zA-Z0-9_-]/g, '') || cat.code;
  cat.name = nextName;
  cat.description = cleanStr(b.description, 160);
  cat.active = b.active !== false;
  cat.updatedAt = new Date().toISOString();

  if (prevName !== nextName) {
    for (const p of db.products) {
      if (p.category.toLowerCase() === prevName.toLowerCase()) {
        p.category = nextName;
      }
    }
  }
  saveDb();
  res.json({ category: cat });
});

app.delete('/api/categories/:id', requireAuth, requirePermission('inventory_manage'), (req, res) => {
  const idx = db.categories.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Kategori tidak ditemukan.' });
    return;
  }
  db.categories.splice(idx, 1);
  saveDb();
  res.json({ ok: true });
});

app.post('/api/units', requireAuth, requirePermission('inventory_manage'), (req, res) => {
  const b = req.body || {};
  const name = cleanStr(b.name, 24);
  const code =
    cleanStr(b.code, 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '') ||
    name.toUpperCase().slice(0, 6);
  if (!name) {
    res.status(400).json({ error: 'Nama satuan wajib diisi.' });
    return;
  }
  if (db.units.some((u) => u.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: `Satuan "${name}" sudah terdaftar.` });
    return;
  }
  const now = new Date().toISOString();
  const unit: UnitRecord = {
    id: genId('unt'),
    code,
    name,
    conversionNote: cleanStr(b.conversionNote, 120),
    active: b.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.units.push(unit);
  saveDb();
  res.status(201).json({ unit });
});

app.put('/api/units/:id', requireAuth, requirePermission('inventory_manage'), (req, res) => {
  const unit = db.units.find((u) => u.id === req.params.id);
  if (!unit) {
    res.status(404).json({ error: 'Satuan tidak ditemukan.' });
    return;
  }
  const b = req.body || {};
  const nextName = cleanStr(b.name, 24) || unit.name;
  if (
    db.units.some(
      (u) => u.id !== unit.id && u.name.toLowerCase() === nextName.toLowerCase()
    )
  ) {
    res.status(409).json({ error: `Satuan "${nextName}" sudah digunakan.` });
    return;
  }
  const prevName = unit.name;
  unit.code = cleanStr(b.code, 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || unit.code;
  unit.name = nextName;
  unit.conversionNote = cleanStr(b.conversionNote, 120);
  unit.active = b.active !== false;
  unit.updatedAt = new Date().toISOString();

  if (prevName !== nextName) {
    for (const p of db.products) {
      if (p.unit.toLowerCase() === prevName.toLowerCase()) {
        p.unit = nextName;
      }
    }
  }
  saveDb();
  res.json({ unit });
});

app.delete('/api/units/:id', requireAuth, requirePermission('inventory_manage'), (req, res) => {
  const idx = db.units.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Satuan tidak ditemukan.' });
    return;
  }
  db.units.splice(idx, 1);
  saveDb();
  res.json({ ok: true });
});

// Record Purchase / Stock-In from Distributor
app.post('/api/distributors/purchases', requireAuth, requirePermission('stock_adjust'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId, true);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error });
    return;
  }
  const targetBranch = branchCheck.branch;

  const distributor = db.distributors.find((d) => d.id === b.distributorId);
  if (!distributor) {
    res.status(400).json({ error: 'Pilih distributor terlebih dahulu.' });
    return;
  }
  const rawItems = Array.isArray(b.items) ? b.items : [];
  if (rawItems.length === 0) {
    res.status(400).json({ error: 'Tambahkan minimal 1 barang pembelian.' });
    return;
  }

  const now = new Date().toISOString();
  const invoiceNumber = cleanStr(b.invoiceNumber, 40) || genInvoiceNumber(`PO-${targetBranch.code}`);
  const updateCostPrice = Boolean(b.updateCostPrice) && hasPermission(req.authUser!, 'inventory_cost');
  const validPurchasePay: PurchasePaymentMethod[] = ['cash', 'transfer', 'credit'];
  const paymentMethod: PurchasePaymentMethod = validPurchasePay.includes(b.paymentMethod)
    ? b.paymentMethod
    : 'cash';
  const paymentStatus = paymentMethod === 'credit' ? 'unpaid' : 'paid';
  const dueDate = paymentMethod === 'credit' ? cleanStr(b.dueDate, 30) : '';

  const items: DistributorPurchase['items'] = [];
  let subtotal = 0;

  for (const row of rawItems) {
    const prod = db.products.find((p) => p.id === row.productId);
    const qty = Math.round(cleanNum(row.qty, 1, 100000));
    const unitCost = Math.round(cleanNum(row.unitCost, 0));
    if (!prod || qty <= 0) continue;

    const before = getBranchStock(prod, targetBranch.id);
    const after = before + qty;
    setBranchStock(prod, targetBranch.id, after);
    prod.distributorId = distributor.id;
    prod.distributorName = distributor.name;
    if (updateCostPrice && unitCost > 0) {
      prod.costPrice = unitCost;
    }
    prod.updatedAt = now;

    const lineTotal = qty * unitCost;
    subtotal += lineTotal;
    items.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      unit: prod.unit,
      qty,
      unitCost,
      lineTotal,
    });

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: targetBranch.id,
      branchName: targetBranch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'restock',
      quantityChange: qty,
      stockBefore: before,
      stockAfter: after,
      reason: `Pembelian dari ${distributor.name} (${invoiceNumber})`,
      referenceId: invoiceNumber,
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      createdAt: now,
    });
  }

  if (items.length === 0) {
    res.status(400).json({ error: 'Tidak ada item pembelian yang valid.' });
    return;
  }

  const discountAmount = Math.min(subtotal, Math.round(cleanNum(b.discountAmount, 0)));
  const totalAmount = Math.max(0, subtotal - discountAmount);

  const purchase: DistributorPurchase = {
    id: genId('po'),
    invoiceNumber,
    branchId: targetBranch.id,
    branchName: targetBranch.name,
    distributorId: distributor.id,
    distributorName: distributor.name,
    items,
    subtotal,
    discountAmount,
    totalAmount,
    paymentMethod,
    paymentStatus,
    dueDate,
    paidAt: paymentStatus === 'paid' ? now : undefined,
    notes: cleanStr(b.notes, 200),
    actorId: req.authUser!.id,
    actorName: req.authUser!.displayName,
    createdAt: now,
  };

  db.purchases.unshift(purchase);
  saveDb();
  res.status(201).json({ purchase });
});

app.post('/api/distributors/purchases/:id/pay', requireAuth, requirePermission('stock_adjust'), (req: AuthedRequest, res) => {
  const po = db.purchases.find((p) => p.id === req.params.id);
  if (!po) {
    res.status(404).json({ error: 'Faktur pembelian tidak ditemukan.' });
    return;
  }
  if (isUserBranchLocked(req.authUser!) && po.branchId && po.branchId !== req.authUser!.branchId) {
    res.status(403).json({ error: 'Anda tidak memiliki akses untuk melunasi faktur cabang lain.' });
    return;
  }
  po.paymentStatus = 'paid';
  po.paidAt = new Date().toISOString();
  saveDb();
  res.json({ purchase: po });
});

// =========================================================================
// Stock Opname (Batch Physical Count & Variance Adjustment)
// =========================================================================
app.post('/api/stock-opname', requireAuth, requirePermission('stock_adjust'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId, true);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error });
    return;
  }
  const targetBranch = branchCheck.branch;

  const rawItems = Array.isArray(b.items) ? b.items : [];
  if (rawItems.length === 0 || rawItems.length > 1000) {
    res.status(400).json({ error: 'Masukkan minimal 1 barang untuk diproses dalam stok opname.' });
    return;
  }

  const now = new Date().toISOString();
  const opnameNumber = cleanStr(b.opnameNumber, 40) || genInvoiceNumber(`SO-${targetBranch.code}`);
  const location = cleanStr(b.location, 80) || targetBranch.name;
  const categoryFilter = cleanStr(b.categoryFilter, 60) || 'Semua Kategori';
  const notes = cleanStr(b.notes, 240);

  const items: StockOpnameItem[] = [];
  let matchedCount = 0;
  let surplusCount = 0;
  let shortageCount = 0;
  let totalDiffQty = 0;
  let totalDiffValue = 0;

  for (const row of rawItems) {
    const prod = db.products.find((p) => p.id === row?.productId);
    if (!prod) continue;

    const systemStock = getBranchStock(prod, targetBranch.id);
    const physicalStock = Math.round(cleanNum(row?.physicalStock, 0, 10_000_000));
    const diffQty = physicalStock - systemStock;
    const costPrice = prod.costPrice || 0;
    const diffValue = diffQty * costPrice;
    const note = cleanStr(row?.note, 140);

    if (diffQty === 0) matchedCount++;
    else if (diffQty > 0) surplusCount++;
    else shortageCount++;

    totalDiffQty += diffQty;
    totalDiffValue += diffValue;

    items.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      category: prod.category,
      unit: prod.unit,
      systemStock,
      physicalStock,
      diffQty,
      costPrice,
      diffValue,
      note,
    });

    if (diffQty !== 0) {
      setBranchStock(prod, targetBranch.id, physicalStock);
      prod.updatedAt = now;
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: targetBranch.id,
        branchName: targetBranch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'adjustment',
        quantityChange: diffQty,
        stockBefore: systemStock,
        stockAfter: physicalStock,
        reason: note
          ? `Stok Opname ${opnameNumber}: ${note}`
          : `Penyesuaian Stok Opname ${opnameNumber}`,
        referenceId: opnameNumber,
        actorId: req.authUser!.id,
        actorName: req.authUser!.displayName,
        createdAt: now,
      });
    }
  }

  if (items.length === 0) {
    res.status(400).json({ error: 'Tidak ada produk valid pada daftar stok opname.' });
    return;
  }

  const opname: StockOpnameRecord = {
    id: genId('so'),
    opnameNumber,
    branchId: targetBranch.id,
    branchName: targetBranch.name,
    location,
    categoryFilter,
    notes,
    items,
    totalChecked: items.length,
    matchedCount,
    surplusCount,
    shortageCount,
    totalDiffQty,
    totalDiffValue,
    actorId: req.authUser!.id,
    actorName: req.authUser!.displayName,
    createdAt: now,
  };

  db.stockOpnames.unshift(opname);
  saveDb();

  const canCost = hasPermission(req.authUser!, 'inventory_cost');
  res.status(201).json({
    opname: canCost
      ? opname
      : {
          ...opname,
          totalDiffValue: 0,
          items: opname.items.map((i) => ({ ...i, costPrice: 0, diffValue: 0 })),
        },
  });
});

// =========================================================================
// Members & Loyalty Tiers
// =========================================================================
app.post('/api/members', requireAuth, requirePermission('members_manage'), (req, res) => {
  const b = req.body || {};
  const memberCode = cleanStr(b.memberCode, 32).replace(/[^a-zA-Z0-9_-]/g, '');
  const name = cleanStr(b.name, 100);
  const tier: MemberTier = VALID_TIERS.includes(b.tier) ? b.tier : 'regular';
  if (!memberCode || !name) {
    res.status(400).json({ error: 'Kode member dan nama pelanggan wajib diisi.' });
    return;
  }

  const now = new Date().toISOString();
  const member: Member = {
    id: genId('mbr'),
    memberCode,
    name,
    tier,
    phone: cleanStr(b.phone, 30),
    email: cleanStr(b.email, 160),
    address: cleanStr(b.address, 200),
    notes: cleanStr(b.notes, 200),
    points: Math.round(cleanNum(b.points, 0)),
    totalSpent: 0,
    transactionCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  db.members.push(member);
  saveDb();
  res.status(201).json({ member });
});

app.put('/api/members/:id', requireAuth, requirePermission('members_manage'), (req, res) => {
  const member = db.members.find((m) => m.id === req.params.id);
  if (!member) {
    res.status(404).json({ error: 'Member tidak ditemukan.' });
    return;
  }
  const b = req.body || {};
  member.memberCode = cleanStr(b.memberCode, 32).replace(/[^a-zA-Z0-9_-]/g, '') || member.memberCode;
  member.name = cleanStr(b.name, 100) || member.name;
  if (VALID_TIERS.includes(b.tier)) member.tier = b.tier;
  member.phone = cleanStr(b.phone, 30);
  member.email = cleanStr(b.email, 160);
  member.address = cleanStr(b.address, 200);
  member.notes = cleanStr(b.notes, 200);
  member.points = Math.round(cleanNum(b.points, 0));
  member.updatedAt = new Date().toISOString();

  saveDb();
  res.json({ member });
});

app.delete('/api/members/:id', requireAuth, requirePermission('members_manage'), (req, res) => {
  const idx = db.members.findIndex((m) => m.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Member tidak ditemukan.' });
    return;
  }
  db.members.splice(idx, 1);
  saveDb();
  res.json({ ok: true });
});

// =========================================================================
// POS Checkout & Void / Return
// =========================================================================
app.post('/api/transactions/checkout', requireAuth, requirePermission('pos_checkout'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId, true);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error });
    return;
  }
  const targetBranch = branchCheck.branch;

  const rawItems = Array.isArray(b.items) ? b.items : [];
  if (rawItems.length === 0) {
    res.status(400).json({ error: 'Keranjang belanja masih kosong.' });
    return;
  }

  const paymentMethod: PaymentMethod = VALID_PAYMENTS.includes(b.paymentMethod)
    ? b.paymentMethod
    : 'cash';
  const requestedMode: PriceMode = VALID_PRICE_MODES.includes(b.priceMode) ? b.priceMode : 'auto';
  const canDiscount = hasPermission(req.authUser!, 'pos_discount');
  const priceMode: PriceMode = canDiscount ? requestedMode : 'auto';
  const extraDiscount = canDiscount ? Math.round(cleanNum(b.extraDiscount, 0)) : 0;

  const member = b.memberId ? db.members.find((m) => m.id === b.memberId) || null : null;
  const memberTier: TransactionMemberTier = member ? member.tier : 'walkin';

  // Validate branch stock across all items before mutating anything
  const lines: Array<{
    product: Product;
    qty: number;
    unitPrice: number;
    appliedTier: 'retail' | 'member' | 'gold' | 'wholesale';
    retailPrice: number;
    lineTotal: number;
  }> = [];

  for (const row of rawItems) {
    const product = db.products.find((p) => p.id === row.productId);
    const qty = Math.round(cleanNum(row.qty, 1, 100000));
    if (!product) {
      res.status(400).json({ error: 'Salah satu produk di keranjang tidak ditemukan.' });
      return;
    }
    const availableBranchStock = getBranchStock(product, targetBranch.id);
    if (availableBranchStock < qty) {
      res.status(400).json({
        error: `Stok "${product.name}" di ${targetBranch.name} tidak mencukupi (tersisa ${availableBranchStock} ${product.unit}).`,
      });
      return;
    }
    const resolved = resolveServerItemPrice(product, qty, memberTier, priceMode);
    lines.push({
      product,
      qty,
      unitPrice: resolved.unitPrice,
      appliedTier: resolved.appliedTier,
      retailPrice: resolved.retailPrice,
      lineTotal: Math.round(resolved.unitPrice * qty),
    });
  }

  let subtotal = 0;
  let totalRetail = 0;
  let totalCost = 0;
  let itemCount = 0;

  for (const line of lines) {
    subtotal += line.lineTotal;
    totalRetail += Math.round(line.retailPrice * line.qty);
    totalCost += Math.round(line.product.costPrice * line.qty);
    itemCount += line.qty;
  }

  // Server-authoritative Bundle Promo Discount calculation
  let bundleDiscount = 0;
  const bundleNames: string[] = [];
  if (Array.isArray(b.bundleIds) && b.bundleIds.length > 0) {
    const qtyPool = new Map<string, number>();
    for (const line of lines) {
      qtyPool.set(line.product.id, (qtyPool.get(line.product.id) || 0) + line.qty);
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    for (const rawId of b.bundleIds.slice(0, 20)) {
      const bId = cleanStr(rawId, 80);
      const bundle = db.bundles.find((bn) => bn.id === bId && bn.active);
      if (!bundle || bundle.items.length === 0) continue;
      if (bundle.startDate && todayIso < bundle.startDate) continue;
      if (bundle.endDate && todayIso > bundle.endDate) continue;
      const canApply = bundle.items.every(
        (bi) => (qtyPool.get(bi.productId) || 0) >= bi.qty
      );
      if (!canApply) continue;
      let lineSumForBundle = 0;
      for (const bi of bundle.items) {
        qtyPool.set(bi.productId, (qtyPool.get(bi.productId) || 0) - bi.qty);
        const matchedLine = lines.find((l) => l.product.id === bi.productId);
        if (matchedLine) {
          lineSumForBundle += matchedLine.unitPrice * bi.qty;
        }
      }
      const savings = Math.max(0, Math.round(lineSumForBundle - bundle.bundlePrice));
      if (savings > 0) {
        bundleDiscount += savings;
      }
      bundleNames.push(bundle.name);
    }
  }

  const safeBundleDiscount = Math.min(subtotal, bundleDiscount);
  const safeExtraDiscount = Math.min(Math.max(0, subtotal - safeBundleDiscount), extraDiscount);
  const tierSavings = Math.max(0, totalRetail - subtotal);
  const totalDiscount = tierSavings + safeExtraDiscount + safeBundleDiscount;
  const taxableBase = Math.max(0, subtotal - safeBundleDiscount - safeExtraDiscount);
  const storeDefaultTaxRate = cleanNum(db.store.taxRate, 0, 30);
  const applyPpn =
    typeof b.applyPpn === 'boolean' ? b.applyPpn : storeDefaultTaxRate > 0;
  const taxRate = applyPpn ? (storeDefaultTaxRate > 0 ? storeDefaultTaxRate : 11) : 0;
  const taxAmount = applyPpn ? Math.round((taxableBase * taxRate) / 100) : 0;
  const grandTotal = taxableBase + taxAmount;
  const grossProfit = taxableBase - totalCost;

  let amountPaid = grandTotal;
  let paymentStatus: TransactionPaymentStatus = 'paid';
  let remainingBalance = 0;
  let dueDate: string | undefined = undefined;
  const receivablePayments: ReceivablePaymentRecord[] = [];
  const now = new Date().toISOString();

  if (paymentMethod === 'cash') {
    amountPaid = Math.round(cleanNum(b.amountPaid, 0));
    if (amountPaid < grandTotal) {
      res.status(400).json({ error: 'Nominal tunai kurang dari total tagihan.' });
      return;
    }
  } else if (paymentMethod === 'credit') {
    const dp = Math.min(grandTotal, Math.round(cleanNum(b.amountPaid, 0)));
    amountPaid = dp;
    remainingBalance = Math.max(0, grandTotal - dp);
    paymentStatus = remainingBalance === 0 ? 'paid' : dp > 0 ? 'partial' : 'unpaid';
    const rawDue = cleanStr(b.dueDate, 20);
    if (rawDue && /^\d{4}-\d{2}-\d{2}$/.test(rawDue)) {
      dueDate = rawDue;
    } else {
      const defDue = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
      dueDate = defDue.toISOString().slice(0, 10);
    }
    if (dp > 0) {
      const dpMethodRaw = b.dpPaymentMethod as Exclude<PaymentMethod, 'credit'>;
      const dpMethod: Exclude<PaymentMethod, 'credit'> = VALID_NON_CREDIT_PAYMENTS.includes(dpMethodRaw)
        ? dpMethodRaw
        : 'cash';
      receivablePayments.push({
        id: genId('rpy'),
        receiptNumber: genInvoiceNumber('DP'),
        amount: dp,
        paymentMethod: dpMethod,
        paidAt: now,
        actorId: req.authUser!.id,
        actorName: req.authUser!.displayName,
        note: 'Uang Muka (DP) saat transaksi',
      });
    }
  }

  const changeAmount = paymentMethod === 'cash' ? Math.max(0, amountPaid - grandTotal) : 0;
  const invoiceNumber = genInvoiceNumber(`INV-${targetBranch.code}`);
  const txId = genId('trx');

  const txItems: TransactionItemRecord[] = lines.map((line, i) => ({
    id: `${txId}_i${i}`,
    productId: line.product.id,
    sku: line.product.sku,
    productName: line.product.name,
    category: line.product.category,
    productType: resolveProductType(line.product),
    unit: line.product.unit,
    qty: line.qty,
    unitPrice: line.unitPrice,
    costPrice: line.product.costPrice,
    appliedTier: line.appliedTier,
    lineTotal: line.lineTotal,
  }));

  // Deduct branch stock and append audit logs
  for (const line of lines) {
    const before = getBranchStock(line.product, targetBranch.id);
    const after = before - line.qty;
    setBranchStock(line.product, targetBranch.id, after);
    line.product.updatedAt = now;
    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: targetBranch.id,
      branchName: targetBranch.name,
      productId: line.product.id,
      productName: line.product.name,
      type: 'sale',
      quantityChange: -line.qty,
      stockBefore: before,
      stockAfter: after,
      reason: `Penjualan ${invoiceNumber} (${targetBranch.name})`,
      referenceId: invoiceNumber,
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      createdAt: now,
    });
  }

  // Update member points and auto-upgrade tier
  let upgradedTier: MemberTier | null = null;
  let pointsEarned = 0;
  if (member) {
    member.totalSpent += grandTotal;
    member.transactionCount += 1;
    const rate = Math.max(100, db.store.pointsPerAmount || 10000);
    pointsEarned = Math.floor(grandTotal / rate);
    member.points += pointsEarned;

    const tierOrder: Record<MemberTier, number> = {
      regular: 0,
      silver: 1,
      gold: 2,
      platinum: 3,
    };
    const nextComputed = computeTier(member.totalSpent, db.store);
    if (tierOrder[nextComputed] > tierOrder[member.tier]) {
      member.tier = nextComputed;
      upgradedTier = nextComputed;
    }
    member.updatedAt = now;
  }

  const transaction: TransactionRecord = {
    id: txId,
    invoiceNumber,
    branchId: targetBranch.id,
    branchName: targetBranch.name,
    branchAddress: targetBranch.address || db.store.address,
    branchPhone: targetBranch.phone || db.store.phone,
    cashierId: req.authUser!.id,
    cashierName: req.authUser!.displayName,
    memberId: member ? member.id : '',
    memberName: member ? member.name : 'Pelanggan Umum',
    memberTier,
    priceMode,
    itemCount,
    itemsSummary: lines.map((l) => `${l.product.name} ${l.qty}x`).join(', ').slice(0, 300),
    items: txItems,
    subtotal,
    discountAmount: totalDiscount,
    bundleDiscount: safeBundleDiscount > 0 ? safeBundleDiscount : undefined,
    bundleNames: bundleNames.length > 0 ? bundleNames : undefined,
    isPpn: applyPpn,
    taxRate,
    taxAmount,
    grandTotal,
    totalCost,
    grossProfit,
    paymentMethod,
    paymentStatus,
    dueDate,
    remainingBalance,
    receivablePayments: receivablePayments.length > 0 ? receivablePayments : undefined,
    amountPaid,
    changeAmount,
    status: 'completed',
    notes: cleanStr(b.notes, 200),
    createdAt: now,
    updatedAt: now,
  };

  db.transactions.unshift(transaction);
  recordAuditLog(
    req.authUser!,
    paymentMethod === 'credit' ? 'receivable' : 'pos',
    paymentMethod === 'credit' ? 'Nota Tempo B2B' : 'Transaksi Kasir',
    `${invoiceNumber} (${transaction.memberName}) total Rp ${grandTotal.toLocaleString('id-ID')}${paymentMethod === 'credit' ? ` · Sisa Piutang Rp ${remainingBalance.toLocaleString('id-ID')}` : ''}`,
    { targetId: transaction.id, branch: targetBranch }
  );
  saveDb();

  const canProfit = hasPermission(req.authUser!, 'reports_profit');
  res.status(201).json({
    transaction: canProfit
      ? transaction
      : { ...transaction, totalCost: 0, grossProfit: 0 },
    upgradedTier,
    pointsEarned,
  });
});

app.post('/api/transactions/:id/void', requireAuth, requirePermission('transactions_void'), (req: AuthedRequest, res) => {
  const tx = db.transactions.find((t) => t.id === req.params.id);
  if (!tx) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    return;
  }
  if (isUserBranchLocked(req.authUser!) && tx.branchId && tx.branchId !== req.authUser!.branchId) {
    res.status(403).json({ error: 'Anda tidak memiliki akses untuk membatalkan transaksi cabang lain.' });
    return;
  }
  if (tx.status === 'voided') {
    res.status(400).json({ error: 'Transaksi sudah dibatalkan sebelumnya.' });
    return;
  }

  const returnBranch =
    db.branches.find((b) => b.id === tx.branchId) || getMainBranch();
  const now = new Date().toISOString();
  const reason = cleanStr(req.body?.reason, 180) || 'Pembatalan transaksi';
  tx.status = 'voided';
  tx.remainingBalance = 0;
  tx.notes = `VOID: ${reason}`.slice(0, 200);
  tx.updatedAt = now;

  for (const item of tx.items) {
    const product = db.products.find((p) => p.id === item.productId);
    if (!product) continue;
    const before = getBranchStock(product, returnBranch.id);
    const after = before + item.qty;
    setBranchStock(product, returnBranch.id, after);
    product.updatedAt = now;
    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: returnBranch.id,
      branchName: returnBranch.name,
      productId: product.id,
      productName: product.name,
      type: 'void_return',
      quantityChange: item.qty,
      stockBefore: before,
      stockAfter: after,
      reason: `Retur Void ${tx.invoiceNumber} (${returnBranch.name})`,
      referenceId: tx.invoiceNumber,
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      createdAt: now,
    });
  }

  recordAuditLog(
    req.authUser!,
    'sales',
    'Void Transaksi',
    `Membatalkan ${tx.invoiceNumber} (Rp ${tx.grandTotal.toLocaleString('id-ID')}): ${reason}`,
    { targetId: tx.id, branch: returnBranch }
  );
  saveDb();
  res.json({ transaction: tx });
});

app.put(
  '/api/transactions/:id',
  requireAuth,
  requirePermission('transactions_edit'),
  (req: AuthedRequest, res) => {
    const tx = db.transactions.find((t) => t.id === req.params.id);
    if (!tx) {
      res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
      return;
    }
    if (
      isUserBranchLocked(req.authUser!) &&
      tx.branchId &&
      tx.branchId !== req.authUser!.branchId
    ) {
      res
        .status(403)
        .json({ error: 'Anda tidak memiliki akses untuk mengubah transaksi cabang lain.' });
      return;
    }
    if (tx.status === 'voided') {
      res.status(400).json({ error: 'Transaksi yang sudah dibatalkan (Void) tidak dapat diedit.' });
      return;
    }

    const b = req.body || {};
    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Transaksi harus memiliki minimal 1 barang.' });
      return;
    }
    if (rawItems.length > 100) {
      res.status(400).json({ error: 'Maksimal 100 baris item per transaksi.' });
      return;
    }

    const txBranch = db.branches.find((br) => br.id === tx.branchId) || getMainBranch();
    const memberId = cleanStr(b.memberId, 60);
    const newMember = memberId ? db.members.find((m) => m.id === memberId) || null : null;
    const memberTier: TransactionMemberTier = newMember ? newMember.tier : 'walkin';

    const validPriceModes: PriceMode[] = ['auto', 'retail', 'member', 'gold', 'wholesale'];
    const priceMode: PriceMode = validPriceModes.includes(b.priceMode)
      ? b.priceMode
      : tx.priceMode || 'auto';

    const validPaymentMethods: PaymentMethod[] = ['cash', 'qris', 'transfer', 'card'];
    const paymentMethod: PaymentMethod = validPaymentMethods.includes(b.paymentMethod)
      ? b.paymentMethod
      : tx.paymentMethod;

    // Aggregate incoming items by productId to keep line quantities consistent
    const mergedInputs = new Map<string, { qty: number; customUnitPrice?: number }>();
    for (const raw of rawItems) {
      const productId = cleanStr(raw?.productId, 80);
      const qty = Math.round(cleanNum(raw?.qty, 0, 10000));
      if (!productId || qty <= 0) {
        res.status(400).json({ error: 'Setiap item harus memiliki produk dan jumlah > 0.' });
        return;
      }
      const existing = mergedInputs.get(productId);
      const customPrice =
        raw?.unitPrice !== undefined && raw?.unitPrice !== null && raw?.unitPrice !== ''
          ? Math.round(cleanNum(raw.unitPrice, 0))
          : undefined;
      if (existing) {
        existing.qty += qty;
        if (customPrice !== undefined) existing.customUnitPrice = customPrice;
      } else {
        mergedInputs.set(productId, { qty, customUnitPrice: customPrice });
      }
    }

    // Build old qty map per productId
    const oldQtyMap = new Map<string, number>();
    for (const item of tx.items) {
      oldQtyMap.set(item.productId, (oldQtyMap.get(item.productId) || 0) + item.qty);
    }

    // Pre-validate products & net branch stock deltas BEFORE any mutation
    const resolvedLines: Array<{
      product: Product;
      qty: number;
      unitPrice: number;
      appliedTier: TransactionItemRecord['appliedTier'];
      retailPrice: number;
      lineTotal: number;
    }> = [];

    for (const [productId, entry] of mergedInputs.entries()) {
      const product = db.products.find((p) => p.id === productId);
      if (!product) {
        res.status(400).json({ error: 'Salah satu produk tidak ditemukan di katalog.' });
        return;
      }
      const oldQty = oldQtyMap.get(productId) || 0;
      const delta = entry.qty - oldQty;
      if (delta > 0) {
        const available = getBranchStock(product, txBranch.id);
        if (available < delta) {
          res.status(400).json({
            error: `Stok "${product.name}" di ${txBranch.name} tidak mencukupi untuk penambahan +${delta} (tersisa ${available} ${product.unit}).`,
          });
          return;
        }
      }

      const resolved = resolveServerItemPrice(product, entry.qty, memberTier, priceMode);
      const unitPrice =
        entry.customUnitPrice !== undefined && entry.customUnitPrice > 0
          ? entry.customUnitPrice
          : resolved.unitPrice;
      resolvedLines.push({
        product,
        qty: entry.qty,
        unitPrice,
        appliedTier: resolved.appliedTier,
        retailPrice: resolved.retailPrice,
        lineTotal: Math.round(unitPrice * entry.qty),
      });
    }

    let subtotal = 0;
    let totalRetail = 0;
    let totalCost = 0;
    let itemCount = 0;
    for (const line of resolvedLines) {
      subtotal += line.lineTotal;
      totalRetail += Math.round(line.retailPrice * line.qty);
      totalCost += Math.round(line.product.costPrice * line.qty);
      itemCount += line.qty;
    }

    const extraDiscount = Math.min(subtotal, Math.round(cleanNum(b.extraDiscount, 0)));
    const tierSavings = Math.max(0, totalRetail - subtotal);
    const totalDiscount = tierSavings + extraDiscount;
    const taxableBase = Math.max(0, subtotal - extraDiscount);
    const storeDefaultTaxRate = cleanNum(db.store.taxRate, 0, 30);
    const applyPpn =
      typeof b.applyPpn === 'boolean' ? b.applyPpn : Boolean(tx.isPpn ?? tx.taxAmount > 0);
    const taxRate = applyPpn ? (storeDefaultTaxRate > 0 ? storeDefaultTaxRate : 11) : 0;
    const taxAmount = applyPpn ? Math.round((taxableBase * taxRate) / 100) : 0;
    const grandTotal = taxableBase + taxAmount;
    const grossProfit = taxableBase - totalCost;
    const amountPaid =
      paymentMethod === 'cash'
        ? Math.round(cleanNum(b.amountPaid, 0))
        : grandTotal;

    if (paymentMethod === 'cash' && amountPaid < grandTotal) {
      res.status(400).json({ error: 'Nominal tunai yang dibayarkan kurang dari total tagihan baru.' });
      return;
    }

    const changeAmount = Math.max(0, amountPaid - grandTotal);
    const now = new Date().toISOString();
    const editReason = cleanStr(b.editReason, 160);
    const userNotes = cleanStr(b.notes, 200);

    // Apply net branch stock adjustments and record audit logs
    const allProductIds = new Set<string>([
      ...Array.from(oldQtyMap.keys()),
      ...Array.from(mergedInputs.keys()),
    ]);
    for (const productId of allProductIds) {
      const oldQty = oldQtyMap.get(productId) || 0;
      const newQty = mergedInputs.get(productId)?.qty || 0;
      const delta = newQty - oldQty; // positive = sold more (stock decreases), negative = returned (stock increases)
      if (delta === 0) continue;

      const product = db.products.find((p) => p.id === productId);
      if (!product) continue;

      const before = getBranchStock(product, txBranch.id);
      const after = Math.max(0, before - delta);
      setBranchStock(product, txBranch.id, after);
      product.updatedAt = now;

      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: txBranch.id,
        branchName: txBranch.name,
        productId: product.id,
        productName: product.name,
        type: 'adjustment',
        quantityChange: -delta,
        stockBefore: before,
        stockAfter: after,
        reason: `Edit Nota ${tx.invoiceNumber}${editReason ? `: ${editReason}` : ''}`.slice(0, 180),
        referenceId: tx.invoiceNumber,
        actorId: req.authUser!.id,
        actorName: req.authUser!.displayName,
        createdAt: now,
      });
    }

    // Reconcile Member points & spend
    const rate = Math.max(100, db.store.pointsPerAmount || 10000);
    const oldMember = tx.memberId ? db.members.find((m) => m.id === tx.memberId) || null : null;
    if (oldMember) {
      const oldPoints = Math.floor(tx.grandTotal / rate);
      oldMember.totalSpent = Math.max(0, oldMember.totalSpent - tx.grandTotal);
      oldMember.transactionCount = Math.max(0, oldMember.transactionCount - 1);
      oldMember.points = Math.max(0, oldMember.points - oldPoints);
      oldMember.updatedAt = now;
    }
    if (newMember) {
      const newPoints = Math.floor(grandTotal / rate);
      newMember.totalSpent += grandTotal;
      newMember.transactionCount += 1;
      newMember.points += newPoints;
      const tierOrder: Record<MemberTier, number> = {
        regular: 0,
        silver: 1,
        gold: 2,
        platinum: 3,
      };
      const nextComputed = computeTier(newMember.totalSpent, db.store);
      if (tierOrder[nextComputed] > tierOrder[newMember.tier]) {
        newMember.tier = nextComputed;
      }
      newMember.updatedAt = now;
    }

    // Update transaction fields in place
    tx.memberId = newMember ? newMember.id : '';
    tx.memberName = newMember ? newMember.name : 'Pelanggan Umum';
    tx.memberTier = memberTier;
    tx.priceMode = priceMode;
    tx.itemCount = itemCount;
    tx.itemsSummary = resolvedLines
      .map((l) => `${l.product.name} ${l.qty}x`)
      .join(', ')
      .slice(0, 300);
    tx.items = resolvedLines.map((line, i) => ({
      id: `${tx.id}_e${i}`,
      productId: line.product.id,
      sku: line.product.sku,
      productName: line.product.name,
      category: line.product.category,
      productType: resolveProductType(line.product),
      unit: line.product.unit,
      qty: line.qty,
      unitPrice: line.unitPrice,
      costPrice: line.product.costPrice,
      appliedTier: line.appliedTier,
      lineTotal: line.lineTotal,
    }));
    tx.subtotal = subtotal;
    tx.discountAmount = totalDiscount;
    tx.isPpn = applyPpn;
    tx.taxRate = taxRate;
    tx.taxAmount = taxAmount;
    tx.grandTotal = grandTotal;
    tx.totalCost = totalCost;
    tx.grossProfit = grossProfit;
    tx.paymentMethod = paymentMethod;
    tx.amountPaid = amountPaid;
    tx.changeAmount = changeAmount;
    tx.notes = editReason
      ? `${userNotes ? `${userNotes} · ` : ''}Diedit: ${editReason}`.slice(0, 200)
      : userNotes;
    tx.editedAt = now;
    tx.editedBy = req.authUser!.displayName;
    tx.updatedAt = now;

    recordAuditLog(
      req.authUser!,
      'sales',
      'Edit Transaksi Penjualan',
      `${tx.invoiceNumber} diubah · Total baru Rp ${grandTotal.toLocaleString('id-ID')}${editReason ? ` (${editReason})` : ''}`,
      { targetId: tx.id, branch: txBranch }
    );
    saveDb();

    const canProfit = hasPermission(req.authUser!, 'reports_profit');
    res.json({
      transaction: canProfit ? tx : { ...tx, totalCost: 0, grossProfit: 0 },
    });
  }
);

// =========================================================================
// Store Settings, Receipt Settings & Granular Access Control
// =========================================================================
app.put('/api/store/settings', requireAuth, requirePermission('users_manage'), (req, res) => {
  const b = req.body || {};
  const silver = cleanNum(b.silverThreshold, 0);
  const gold = Math.max(silver, cleanNum(b.goldThreshold, silver));
  const platinum = Math.max(gold, cleanNum(b.platinumThreshold, gold));

  db.store.name = cleanStr(b.name, 100) || db.store.name;
  db.store.address = cleanStr(b.address, 200);
  db.store.phone = cleanStr(b.phone, 30);
  db.store.taxRate = cleanNum(b.taxRate, 0, 30);
  db.store.silverThreshold = silver;
  db.store.goldThreshold = gold;
  db.store.platinumThreshold = platinum;
  db.store.pointsPerAmount = cleanNum(b.pointsPerAmount, 100, 10_000_000);
  db.store.updatedAt = new Date().toISOString();

  saveDb();
  res.json({ store: db.store });
});

app.put('/api/store/receipt', requireAuth, requirePermission('receipt_settings'), (req, res) => {
  const b = req.body || {};
  db.store.receipt = {
    paperWidth: b.paperWidth === '80mm' ? '80mm' : '58mm',
    headerSubtitle: cleanStr(b.headerSubtitle, 120),
    footerMessage: cleanStr(b.footerMessage, 240),
    promoMessage: cleanStr(b.promoMessage, 200),
    showCashier: Boolean(b.showCashier),
    showMember: Boolean(b.showMember),
    showSku: Boolean(b.showSku),
    showPriceTier: Boolean(b.showPriceTier),
    showSavings: Boolean(b.showSavings),
    showTax: Boolean(b.showTax),
    autoCut: Boolean(b.autoCut),
    copies: Math.round(cleanNum(b.copies, 1, 3)),
  };
  if (typeof b.storeName === 'string' && b.storeName.trim()) {
    db.store.name = cleanStr(b.storeName, 100);
  }
  if (typeof b.storeAddress === 'string') {
    db.store.address = cleanStr(b.storeAddress, 200);
  }
  if (typeof b.storePhone === 'string') {
    db.store.phone = cleanStr(b.storePhone, 30);
  }
  db.store.updatedAt = new Date().toISOString();

  saveDb();
  res.json({ store: db.store });
});

const VALID_LABEL_ELEMENT_TYPES: LabelElementType[] = [
  'store_name',
  'branch_name',
  'product_name',
  'price_retail',
  'price_member',
  'price_gold',
  'price_wholesale',
  'barcode',
  'sku',
  'shelf_location',
  'publisher_brand',
  'author_variant',
  'category',
  'custom_text',
  'divider',
];
const VALID_BARCODE_FORMATS: BarcodeFormat[] = ['CODE128', 'EAN13', 'CODE39'];

function cleanHexColor(val: unknown, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return /^#[0-9a-fA-F]{3,6}$/.test(trimmed) ? trimmed : fallback;
}

app.put('/api/store/label-templates', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const perms = db.store.permissions[user.role];
  const allowed =
    user.role === 'owner' || Boolean(perms?.inventory_manage) || Boolean(perms?.receipt_settings);
  if (!allowed) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengubah template label barang.' });
    return;
  }

  const incoming = req.body?.labelTemplates;
  if (!Array.isArray(incoming) || incoming.length === 0) {
    res.status(400).json({ error: 'Daftar template label tidak boleh kosong.' });
    return;
  }
  if (incoming.length > 30) {
    res.status(400).json({ error: 'Maksimal 30 template label yang dapat disimpan.' });
    return;
  }

  const now = new Date().toISOString();
  const sanitized: LabelTemplate[] = incoming.map((raw: Record<string, unknown>, idx: number) => {
    const labelWidthMm = Math.round(cleanNum(raw.labelWidthMm, 15, 200) * 10) / 10;
    const labelHeightMm = Math.round(cleanNum(raw.labelHeightMm, 10, 200) * 10) / 10;
    const rawEls = Array.isArray(raw.elements) ? raw.elements.slice(0, 25) : [];

    const elements: LabelElement[] = rawEls
      .filter((el): el is Record<string, unknown> => Boolean(el && typeof el === 'object'))
      .map((el, eIdx) => {
        const elType: LabelElementType = VALID_LABEL_ELEMENT_TYPES.includes(
          el.type as LabelElementType
        )
          ? (el.type as LabelElementType)
          : 'custom_text';
        const align =
          el.align === 'center' || el.align === 'right' ? el.align : 'left';
        const fontWeight = el.fontWeight === 'bold' ? 'bold' : 'normal';
        const barcodeFormat: BarcodeFormat = VALID_BARCODE_FORMATS.includes(
          el.barcodeFormat as BarcodeFormat
        )
          ? (el.barcodeFormat as BarcodeFormat)
          : 'CODE128';
        return {
          id: cleanStr(el.id, 48) || `el_${idx}_${eIdx}`,
          type: elType,
          visible: el.visible !== false,
          x: Math.round(cleanNum(el.x, 0, labelWidthMm) * 10) / 10,
          y: Math.round(cleanNum(el.y, 0, labelHeightMm) * 10) / 10,
          w: Math.round(cleanNum(el.w, 2, labelWidthMm) * 10) / 10,
          h: Math.round(cleanNum(el.h, 0.5, labelHeightMm) * 10) / 10,
          fontSize: Math.round(cleanNum(el.fontSize, 4, 32) * 10) / 10,
          fontWeight,
          align,
          color: cleanHexColor(el.color, '#0f172a'),
          bgColor: cleanHexColor(el.bgColor, ''),
          prefix: cleanStr(el.prefix, 30),
          suffix: cleanStr(el.suffix, 30),
          customText: cleanStr(el.customText, 80),
          barcodeFormat,
          barcodeSource: el.barcodeSource === 'sku' ? 'sku' : 'barcode',
          showBarcodeText: el.showBarcodeText !== false,
          maxLines: el.maxLines === 2 ? 2 : 1,
        };
      });

    return {
      id: cleanStr(raw.id, 60) || `tpl_${Date.now()}_${idx}`,
      name: cleanStr(raw.name, 80) || `Template Label ${idx + 1}`,
      description: cleanStr(raw.description, 160),
      paperMode: raw.paperMode === 'a4' ? 'a4' : 'thermal',
      labelWidthMm,
      labelHeightMm,
      columns: Math.round(cleanNum(raw.columns, 1, 8)),
      rowsPerPage: Math.round(cleanNum(raw.rowsPerPage, 0, 20)),
      gapXMm: Math.round(cleanNum(raw.gapXMm, 0, 30) * 10) / 10,
      gapYMm: Math.round(cleanNum(raw.gapYMm, 0, 30) * 10) / 10,
      marginTopMm: Math.round(cleanNum(raw.marginTopMm, 0, 40) * 10) / 10,
      marginLeftMm: Math.round(cleanNum(raw.marginLeftMm, 0, 40) * 10) / 10,
      showBorder: Boolean(raw.showBorder),
      borderRadiusMm: Math.round(cleanNum(raw.borderRadiusMm, 0, 8) * 10) / 10,
      showCutMarks: Boolean(raw.showCutMarks),
      elements,
      isPreset: Boolean(raw.isPreset),
      updatedAt: now,
    };
  });

  const requestedActive = cleanStr(req.body?.activeLabelTemplateId, 60);
  db.store.labelTemplates = sanitized;
  db.store.activeLabelTemplateId = sanitized.some((t) => t.id === requestedActive)
    ? requestedActive
    : sanitized[0].id;
  db.store.updatedAt = now;

  saveDb();
  res.json({ store: db.store });
});

app.put('/api/store/permissions', requireAuth, requirePermission('users_manage'), (req, res) => {
  const incoming = req.body?.permissions as Partial<RolePermissionsMap> | undefined;
  if (!incoming || typeof incoming !== 'object') {
    res.status(400).json({ error: 'Format matriks hak akses tidak valid.' });
    return;
  }

  for (const role of ['manager', 'cashier', 'warehouse'] as const) {
    if (incoming[role] && typeof incoming[role] === 'object') {
      const updatedRole = { ...db.store.permissions[role] };
      for (const key of ALL_PERMISSIONS) {
        if (typeof incoming[role]![key] === 'boolean') {
          updatedRole[key] = incoming[role]![key];
        }
      }
      db.store.permissions[role] = updatedRole;
    }
  }
  // Owner always retains full access to prevent lockout
  db.store.permissions.owner = createDefaultPermissions().owner;
  db.store.updatedAt = new Date().toISOString();

  saveDb();
  res.json({ store: db.store });
});

// =========================================================================
// User Management (Register, Edit Level/Profile/Password, Toggle, Delete)
// =========================================================================
app.post('/api/users', requireAuth, requirePermission('users_manage'), (req, res) => {
  const b = req.body || {};
  const username = cleanStr(b.username, 40).toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  const displayName = cleanStr(b.displayName, 100);
  const password = typeof b.password === 'string' ? b.password : '';
  const role: UserRole = VALID_ROLES.includes(b.role) ? b.role : 'cashier';

  if (username.length < 3) {
    res.status(400).json({ error: 'Username minimal 3 karakter (huruf/angka).' });
    return;
  }
  if (!displayName) {
    res.status(400).json({ error: 'Nama lengkap wajib diisi.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
    return;
  }
  if (db.users.some((u) => u.username.toLowerCase() === username)) {
    res.status(409).json({ error: `Username "${username}" sudah terdaftar.` });
    return;
  }

  const rawBranchId = cleanStr(b.branchId, 60);
  if (role !== 'owner' && rawBranchId && !db.branches.some((br) => br.id === rawBranchId)) {
    res.status(400).json({ error: 'Cabang penugasan yang dipilih tidak ditemukan.' });
    return;
  }

  const now = new Date().toISOString();
  const user: StoredUser = {
    id: genId('usr'),
    username,
    displayName,
    role,
    branchId: role === 'owner' ? '' : rawBranchId,
    active: b.active !== false,
    passwordHash: hashPassword(password),
    createdAt: now,
    updatedAt: now,
  };

  db.users.push(user);
  saveDb();
  res.status(201).json({ user: sanitizeUser(user) });
});

app.put('/api/users/:id', requireAuth, requirePermission('users_manage'), (req: AuthedRequest, res) => {
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }

  const b = req.body || {};
  const nextUsername = cleanStr(b.username, 40).toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  if (nextUsername.length >= 3) {
    const duplicate = db.users.some(
      (u) => u.id !== target.id && u.username.toLowerCase() === nextUsername
    );
    if (duplicate) {
      res.status(409).json({ error: `Username "${nextUsername}" sudah digunakan.` });
      return;
    }
    target.username = nextUsername;
  }

  const nextName = cleanStr(b.displayName, 100);
  if (nextName) target.displayName = nextName;

  const activeOwners = db.users.filter((u) => u.role === 'owner' && u.active);
  const isLastActiveOwner = target.role === 'owner' && target.active && activeOwners.length <= 1;

  if (VALID_ROLES.includes(b.role)) {
    if (isLastActiveOwner && b.role !== 'owner') {
      res.status(400).json({ error: 'Harus ada minimal 1 akun Pemilik (Owner) yang aktif.' });
      return;
    }
    target.role = b.role;
  }

  if (target.role === 'owner') {
    target.branchId = '';
  } else if (typeof b.branchId === 'string') {
    const nextBranchId = cleanStr(b.branchId, 60);
    if (nextBranchId && !db.branches.some((br) => br.id === nextBranchId)) {
      res.status(400).json({ error: 'Cabang penugasan yang dipilih tidak ditemukan.' });
      return;
    }
    target.branchId = nextBranchId;
  }

  if (typeof b.active === 'boolean') {
    if (isLastActiveOwner && !b.active) {
      res.status(400).json({ error: 'Akun Pemilik terakhir tidak dapat dinonaktifkan.' });
      return;
    }
    if (target.id === req.authUser!.id && !b.active) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun sendiri.' });
      return;
    }
    target.active = b.active;
  }

  if (typeof b.password === 'string' && b.password.length > 0) {
    if (b.password.length < 6 || b.password.length > 128) {
      res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
      return;
    }
    target.passwordHash = hashPassword(b.password);
  }

  target.updatedAt = new Date().toISOString();
  saveDb();
  res.json({ user: sanitizeUser(target) });
});

app.delete('/api/users/:id', requireAuth, requirePermission('users_manage'), (req: AuthedRequest, res) => {
  const idx = db.users.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }
  const target = db.users[idx];
  if (target.id === req.authUser!.id) {
    res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan.' });
    return;
  }
  const activeOwners = db.users.filter((u) => u.role === 'owner' && u.active);
  if (target.role === 'owner' && activeOwners.length <= 1) {
    res.status(400).json({ error: 'Akun Pemilik terakhir tidak dapat dihapus.' });
    return;
  }

  db.users.splice(idx, 1);
  recordAuditLog(
    req.authUser!,
    'users',
    'Hapus User',
    `Menghapus akun pengguna "${target.displayName}" (@${target.username})`,
    { targetId: target.id }
  );
  saveDb();
  res.json({ ok: true });
});

// =========================================================================
// 1. Cashier Shift & Cash Drawer Management (Buka / Tutup Shift)
// =========================================================================
app.post('/api/shifts/open', requireAuth, requirePermission('pos_checkout'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error || 'Cabang tidak valid.' });
    return;
  }
  const branch = branchCheck.branch;
  const existingOpen = db.shifts.find(
    (s) => s.status === 'open' && s.cashierId === req.authUser!.id && s.branchId === branch.id
  );
  if (existingOpen) {
    res.status(409).json({
      error: `Anda masih memiliki shift aktif (${existingOpen.shiftNumber}) di ${branch.name}. Tutup shift tersebut terlebih dahulu.`,
    });
    return;
  }

  const openingCash = Math.round(cleanNum(b.openingCash, 0));
  const now = new Date().toISOString();
  const shift: CashierShiftRecord = {
    id: genId('shf'),
    shiftNumber: genInvoiceNumber(`SHF-${branch.code}`),
    branchId: branch.id,
    branchName: branch.name,
    cashierId: req.authUser!.id,
    cashierName: req.authUser!.displayName,
    status: 'open',
    openingCash,
    expectedCash: openingCash,
    actualCash: null,
    variance: null,
    cashSalesTotal: 0,
    nonCashSalesTotal: 0,
    receivableCashTotal: 0,
    cashRefundTotal: 0,
    transactionCount: 0,
    openingNotes: cleanStr(b.openingNotes, 200),
    closingNotes: '',
    openedAt: now,
  };

  db.shifts.unshift(shift);
  recordAuditLog(
    req.authUser!,
    'shift',
    'Buka Shift Kasir',
    `${shift.shiftNumber} dibuka di ${branch.name} dengan modal awal Rp ${openingCash.toLocaleString('id-ID')}`,
    { targetId: shift.id, branch }
  );
  saveDb();
  res.status(201).json({ shift });
});

app.post('/api/shifts/:id/close', requireAuth, requirePermission('pos_checkout'), (req: AuthedRequest, res) => {
  const shift = db.shifts.find((s) => s.id === req.params.id);
  if (!shift) {
    res.status(404).json({ error: 'Data shift tidak ditemukan.' });
    return;
  }
  if (shift.status === 'closed') {
    res.status(400).json({ error: 'Shift ini sudah ditutup sebelumnya.' });
    return;
  }
  const canCloseOthers =
    req.authUser!.role === 'owner' ||
    req.authUser!.role === 'manager' ||
    hasPermission(req.authUser!, 'users_manage');
  if (shift.cashierId !== req.authUser!.id && !canCloseOthers) {
    res.status(403).json({ error: 'Anda hanya dapat menutup shift milik Anda sendiri.' });
    return;
  }
  if (isUserBranchLocked(req.authUser!) && shift.branchId !== req.authUser!.branchId) {
    res.status(403).json({ error: 'Anda tidak memiliki akses untuk menutup shift cabang lain.' });
    return;
  }

  const now = new Date().toISOString();
  const totals = computeShiftTotals(shift, now);
  const actualCash = Math.round(cleanNum(req.body?.actualCash, 0));
  const variance = actualCash - totals.expectedCash;

  shift.cashSalesTotal = totals.cashSalesTotal;
  shift.qrisSalesTotal = totals.qrisSalesTotal;
  shift.transferSalesTotal = totals.transferSalesTotal;
  shift.cardSalesTotal = totals.cardSalesTotal;
  shift.creditSalesTotal = totals.creditSalesTotal;
  shift.nonCashSalesTotal = totals.nonCashSalesTotal;
  shift.grossSalesTotal = totals.grossSalesTotal;
  shift.discountTotal = totals.discountTotal;
  shift.taxTotal = totals.taxTotal;
  shift.receivableCashTotal = totals.receivableCashTotal;
  shift.cashRefundTotal = totals.cashRefundTotal;
  shift.drawerCashInTotal = totals.drawerCashInTotal;
  shift.drawerExpenseTotal = totals.drawerExpenseTotal;
  shift.nonDrawerExpenseTotal = totals.nonDrawerExpenseTotal;
  shift.transactionCount = totals.transactionCount;
  shift.expectedCash = totals.expectedCash;
  shift.actualCash = actualCash;
  shift.variance = variance;
  shift.closingNotes = cleanStr(req.body?.closingNotes, 240);
  shift.status = 'closed';
  shift.closedAt = now;

  recordAuditLog(
    req.authUser!,
    'shift',
    'Tutup Shift Kasir',
    `${shift.shiftNumber} ditutup · Kas fisik Rp ${actualCash.toLocaleString('id-ID')} vs sistem Rp ${totals.expectedCash.toLocaleString('id-ID')} (selisih ${variance >= 0 ? '+' : ''}Rp ${variance.toLocaleString('id-ID')})`,
    { targetId: shift.id, branch: { id: shift.branchId, name: shift.branchName } }
  );
  saveDb();
  res.json({ shift });
});

// Cash Drawer Expenses & Cash-In Movements (Pengeluaran / Saldo Keluar & Kas Masuk)
const VALID_CASH_TYPES: CashMovementType[] = ['expense', 'cash_in'];
const VALID_CASH_SOURCES: CashMovementSource[] = ['drawer', 'bank_transfer', 'petty_cash'];
const VALID_CASH_CATEGORIES: CashMovementCategory[] = [
  'operasional',
  'konsumsi',
  'transport',
  'belanja_kecil',
  'setor_pusat',
  'tambah_modal',
  'lainnya',
];

app.post('/api/cash-movements', requireAuth, requirePermission('pos_checkout'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId);
  if (!branchCheck.branch) {
    res.status(branchCheck.status || 400).json({ error: branchCheck.error || 'Cabang tidak valid.' });
    return;
  }
  const branch = branchCheck.branch;

  const type: CashMovementType = VALID_CASH_TYPES.includes(b.type) ? b.type : 'expense';
  const source: CashMovementSource = VALID_CASH_SOURCES.includes(b.source) ? b.source : 'drawer';
  const category: CashMovementCategory = VALID_CASH_CATEGORIES.includes(b.category)
    ? b.category
    : type === 'cash_in'
      ? 'tambah_modal'
      : 'operasional';
  const amount = Math.round(cleanNum(b.amount, 0));
  const description = cleanStr(b.description, 240);
  const recipient = cleanStr(b.recipient, 100);

  if (amount <= 0) {
    res.status(400).json({ error: 'Nominal pengeluaran / kas masuk harus lebih dari Rp 0.' });
    return;
  }
  if (description.length < 3) {
    res.status(400).json({ error: 'Isi keterangan peruntukan minimal 3 karakter (misal: beli kertas struk, ongkir kurir).' });
    return;
  }

  let linkedShift: CashierShiftRecord | undefined;
  if (typeof b.shiftId === 'string' && b.shiftId.trim()) {
    linkedShift = db.shifts.find(
      (s) => s.id === b.shiftId.trim() && s.status === 'open' && s.branchId === branch.id
    );
  }
  if (!linkedShift) {
    linkedShift = db.shifts.find(
      (s) => s.status === 'open' && s.cashierId === req.authUser!.id && s.branchId === branch.id
    );
  }

  const now = new Date().toISOString();
  const movement: CashMovementRecord = {
    id: genId('cmv'),
    shiftId: linkedShift?.id,
    shiftNumber: linkedShift?.shiftNumber,
    branchId: branch.id,
    branchName: branch.name,
    type,
    source,
    category,
    amount,
    description,
    recipient: recipient || undefined,
    actorId: req.authUser!.id,
    actorName: req.authUser!.displayName,
    createdAt: now,
  };

  db.cashMovements.unshift(movement);

  const sourceLabel =
    source === 'drawer'
      ? 'Kas Laci'
      : source === 'bank_transfer'
        ? 'Transfer Bank'
        : 'Kas Kecil/Brankas';
  recordAuditLog(
    req.authUser!,
    'shift',
    type === 'expense' ? 'Catat Pengeluaran Kas' : 'Catat Kas Masuk',
    `${type === 'expense' ? 'Keluar' : 'Masuk'} Rp ${amount.toLocaleString('id-ID')} (${sourceLabel}) — ${description}${linkedShift ? ` [${linkedShift.shiftNumber}]` : ''}`,
    { targetId: movement.id, branch }
  );
  saveDb();
  res.status(201).json({ movement });
});

app.delete('/api/cash-movements/:id', requireAuth, requirePermission('pos_checkout'), (req: AuthedRequest, res) => {
  const idx = db.cashMovements.findIndex((m) => m.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Catatan pengeluaran / mutasi kas tidak ditemukan.' });
    return;
  }
  const target = db.cashMovements[idx];
  if (isUserBranchLocked(req.authUser!) && target.branchId !== req.authUser!.branchId) {
    res.status(403).json({ error: 'Anda tidak memiliki akses untuk menghapus mutasi cabang lain.' });
    return;
  }
  const linkedShift = target.shiftId ? db.shifts.find((s) => s.id === target.shiftId) : undefined;
  if (linkedShift && linkedShift.status === 'closed') {
    res.status(400).json({ error: 'Mutasi kas dari shift yang sudah ditutup tidak dapat dihapus.' });
    return;
  }
  const isOwnerOrManager =
    req.authUser!.role === 'owner' ||
    req.authUser!.role === 'manager' ||
    hasPermission(req.authUser!, 'users_manage');
  if (target.actorId !== req.authUser!.id && !isOwnerOrManager) {
    res.status(403).json({ error: 'Anda hanya dapat menghapus catatan mutasi milik Anda sendiri.' });
    return;
  }

  db.cashMovements.splice(idx, 1);
  recordAuditLog(
    req.authUser!,
    'shift',
    'Hapus Mutasi Kas',
    `Menghapus ${target.type === 'expense' ? 'pengeluaran' : 'kas masuk'} Rp ${target.amount.toLocaleString('id-ID')} — ${target.description}`,
    { targetId: target.id, branch: { id: target.branchId, name: target.branchName } }
  );
  saveDb();
  res.json({ ok: true });
});

// =========================================================================
// 2. B2B Receivables / Installment Payments (Piutang Instansi & Sekolah)
// =========================================================================
app.post(
  '/api/transactions/:id/pay-receivable',
  requireAuth,
  requirePermission('receivables_manage'),
  (req: AuthedRequest, res) => {
    const tx = db.transactions.find((t) => t.id === req.params.id);
    if (!tx) {
      res.status(404).json({ error: 'Nota transaksi tidak ditemukan.' });
      return;
    }
    if (isUserBranchLocked(req.authUser!) && tx.branchId && tx.branchId !== req.authUser!.branchId) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk melunasi piutang cabang lain.' });
      return;
    }
    if (tx.status === 'voided') {
      res.status(400).json({ error: 'Nota yang sudah dibatalkan (Void) tidak dapat dibayar.' });
      return;
    }
    if (tx.paymentMethod !== 'credit') {
      res.status(400).json({ error: 'Transaksi ini bukan transaksi Tempo / Piutang.' });
      return;
    }

    const currentRemaining =
      typeof tx.remainingBalance === 'number'
        ? Math.max(0, tx.remainingBalance)
        : Math.max(0, tx.grandTotal - tx.amountPaid);

    if (currentRemaining <= 0) {
      res.status(400).json({ error: 'Piutang untuk nota ini sudah lunas.' });
      return;
    }

    const b = req.body || {};
    const amount = Math.round(cleanNum(b.amount, 0));
    if (amount <= 0) {
      res.status(400).json({ error: 'Nominal pembayaran harus lebih dari Rp 0.' });
      return;
    }
    if (amount > currentRemaining) {
      res.status(400).json({
        error: `Nominal pembayaran melebihi sisa piutang (Rp ${currentRemaining.toLocaleString('id-ID')}).`,
      });
      return;
    }

    const methodRaw = b.paymentMethod as Exclude<PaymentMethod, 'credit'>;
    const payMethod: Exclude<PaymentMethod, 'credit'> = VALID_NON_CREDIT_PAYMENTS.includes(methodRaw)
      ? methodRaw
      : 'transfer';
    const now = new Date().toISOString();

    const payment: ReceivablePaymentRecord = {
      id: genId('rpy'),
      receiptNumber: genInvoiceNumber('KW'),
      amount,
      paymentMethod: payMethod,
      paidAt: now,
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      note: cleanStr(b.note, 180) || 'Pembayaran cicilan piutang',
    };

    tx.receivablePayments = Array.isArray(tx.receivablePayments) ? tx.receivablePayments : [];
    tx.receivablePayments.push(payment);
    tx.amountPaid = Math.min(tx.grandTotal, (tx.amountPaid || 0) + amount);
    tx.remainingBalance = Math.max(0, currentRemaining - amount);
    tx.paymentStatus = tx.remainingBalance === 0 ? 'paid' : 'partial';
    tx.updatedAt = now;

    recordAuditLog(
      req.authUser!,
      'receivable',
      tx.remainingBalance === 0 ? 'Pelunasan Piutang' : 'Cicilan Piutang',
      `${tx.invoiceNumber} (${tx.memberName}) bayar Rp ${amount.toLocaleString('id-ID')} via ${payMethod.toUpperCase()} · Sisa Rp ${tx.remainingBalance.toLocaleString('id-ID')}`,
      { targetId: tx.id, branch: { id: tx.branchId, name: tx.branchName } }
    );
    saveDb();
    res.json({ transaction: tx, payment });
  }
);

// =========================================================================
// 3. Sales Returns & Exchanges + Distributor Returns (Retur & Tukar Barang)
// =========================================================================
app.post(
  '/api/returns/sales',
  requireAuth,
  requirePermission('returns_manage'),
  (req: AuthedRequest, res) => {
    const b = req.body || {};
    const tx = db.transactions.find((t) => t.id === cleanStr(b.transactionId, 80));
    if (!tx) {
      res.status(404).json({ error: 'Transaksi asal tidak ditemukan.' });
      return;
    }
    if (isUserBranchLocked(req.authUser!) && tx.branchId && tx.branchId !== req.authUser!.branchId) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk memproses retur cabang lain.' });
      return;
    }
    if (tx.status === 'voided') {
      res.status(400).json({ error: 'Transaksi yang sudah di-Void tidak dapat diretur.' });
      return;
    }

    const txBranch = db.branches.find((br) => br.id === tx.branchId) || getMainBranch();
    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Pilih minimal 1 barang yang akan diretur.' });
      return;
    }

    // Calculate previously returned quantities per productId for this invoice
    const prevReturned = new Map<string, number>();
    for (const r of db.salesReturns) {
      if (r.transactionId !== tx.id) continue;
      for (const it of r.items) {
        prevReturned.set(it.productId, (prevReturned.get(it.productId) || 0) + it.qty);
      }
    }

    const returnItems: SalesReturnItem[] = [];
    for (const raw of rawItems) {
      const productId = cleanStr(raw?.productId, 80);
      const qty = Math.round(cleanNum(raw?.qty, 0, 10000));
      const condition: SalesReturnCondition = raw?.condition === 'damaged' ? 'damaged' : 'good';
      if (!productId || qty <= 0) continue;

      const origItem = tx.items.find((i) => i.productId === productId);
      if (!origItem) {
        res.status(400).json({ error: 'Barang yang diretur tidak tercatat pada nota tersebut.' });
        return;
      }
      const alreadyRet = prevReturned.get(productId) || 0;
      const maxReturnable = Math.max(0, origItem.qty - alreadyRet);
      if (qty > maxReturnable) {
        res.status(400).json({
          error: `Qty retur "${origItem.productName}" melebihi sisa yg dapat diretur (maks ${maxReturnable} ${origItem.unit}).`,
        });
        return;
      }

      returnItems.push({
        productId: origItem.productId,
        sku: origItem.sku,
        productName: origItem.productName,
        unit: origItem.unit,
        qty,
        unitPrice: origItem.unitPrice,
        lineTotal: Math.round(origItem.unitPrice * qty),
        condition,
      });
    }

    if (returnItems.length === 0) {
      res.status(400).json({ error: 'Masukkan minimal 1 item retur dengan qty > 0.' });
      return;
    }

    const returnType: SalesReturnType = b.returnType === 'exchange' ? 'exchange' : 'refund';
    const validRefundMethods: SalesRefundMethod[] = ['cash', 'qris', 'transfer', 'store_credit'];
    const refundMethod: SalesRefundMethod = validRefundMethods.includes(b.refundMethod)
      ? b.refundMethod
      : 'cash';

    const exchangeItems: SalesExchangeItem[] = [];
    if (returnType === 'exchange' && Array.isArray(b.exchangeItems)) {
      for (const rawEx of b.exchangeItems) {
        const productId = cleanStr(rawEx?.productId, 80);
        const qty = Math.round(cleanNum(rawEx?.qty, 0, 10000));
        if (!productId || qty <= 0) continue;
        const prod = db.products.find((p) => p.id === productId);
        if (!prod) {
          res.status(400).json({ error: 'Barang pengganti tidak ditemukan di katalog.' });
          return;
        }
        const avail = getBranchStock(prod, txBranch.id);
        if (avail < qty) {
          res.status(400).json({
            error: `Stok pengganti "${prod.name}" di ${txBranch.name} tidak cukup (tersisa ${avail} ${prod.unit}).`,
          });
          return;
        }
        exchangeItems.push({
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          unit: prod.unit,
          qty,
          unitPrice: prod.priceRetail,
          lineTotal: Math.round(prod.priceRetail * qty),
        });
      }
      if (exchangeItems.length === 0) {
        res.status(400).json({ error: 'Pilih minimal 1 barang pengganti untuk mode Tukar Barang.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const returnNumber = genInvoiceNumber(`RET-${txBranch.code}`);
    const reason = cleanStr(b.reason, 200) || (returnType === 'exchange' ? 'Tukar barang' : 'Retur pelanggan');

    // Restock good returned items
    for (const ri of returnItems) {
      if (ri.condition !== 'good') continue;
      const prod = db.products.find((p) => p.id === ri.productId);
      if (!prod) continue;
      const before = getBranchStock(prod, txBranch.id);
      const after = before + ri.qty;
      setBranchStock(prod, txBranch.id, after);
      prod.updatedAt = now;
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: txBranch.id,
        branchName: txBranch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'sales_return',
        quantityChange: ri.qty,
        stockBefore: before,
        stockAfter: after,
        reason: `Retur Layak Jual ${returnNumber} (dari ${tx.invoiceNumber})`,
        referenceId: returnNumber,
        actorId: req.authUser!.id,
        actorName: req.authUser!.displayName,
        createdAt: now,
      });
    }

    // Deduct replacement items for exchanges
    for (const ex of exchangeItems) {
      const prod = db.products.find((p) => p.id === ex.productId);
      if (!prod) continue;
      const before = getBranchStock(prod, txBranch.id);
      const after = Math.max(0, before - ex.qty);
      setBranchStock(prod, txBranch.id, after);
      prod.updatedAt = now;
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: txBranch.id,
        branchName: txBranch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'sale',
        quantityChange: -ex.qty,
        stockBefore: before,
        stockAfter: after,
        reason: `Barang Pengganti Tukar ${returnNumber} (nota ${tx.invoiceNumber})`,
        referenceId: returnNumber,
        actorId: req.authUser!.id,
        actorName: req.authUser!.displayName,
        createdAt: now,
      });
    }

    const returnTotal = returnItems.reduce((s, i) => s + i.lineTotal, 0);
    const exchangeTotal = exchangeItems.reduce((s, i) => s + i.lineTotal, 0);
    const netRefund = returnTotal - exchangeTotal;

    const record: SalesReturnRecord = {
      id: genId('sret'),
      returnNumber,
      branchId: txBranch.id,
      branchName: txBranch.name,
      transactionId: tx.id,
      invoiceNumber: tx.invoiceNumber,
      memberName: tx.memberName,
      returnType,
      refundMethod,
      items: returnItems,
      exchangeItems,
      returnTotal,
      exchangeTotal,
      netRefund,
      reason,
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      createdAt: now,
    };

    db.salesReturns.unshift(record);
    recordAuditLog(
      req.authUser!,
      'return',
      returnType === 'exchange' ? 'Tukar Barang Penjualan' : 'Retur Penjualan',
      `${returnNumber} dari ${tx.invoiceNumber} · Nilai retur Rp ${returnTotal.toLocaleString('id-ID')}${returnType === 'exchange' ? ` · Tukar Rp ${exchangeTotal.toLocaleString('id-ID')}` : ''}`,
      { targetId: record.id, branch: txBranch }
    );
    saveDb();
    res.status(201).json({ salesReturn: record });
  }
);

app.post(
  '/api/returns/distributor',
  requireAuth,
  (req: AuthedRequest, res) => {
    if (
      !hasPermission(req.authUser!, 'returns_manage') &&
      !hasPermission(req.authUser!, 'stock_adjust')
    ) {
      res.status(403).json({ error: 'Anda tidak memiliki hak akses untuk retur distributor.' });
      return;
    }
    const b = req.body || {};
    const branchCheck = resolveAuthorizedBranch(req.authUser!, b.branchId);
    if (!branchCheck.branch) {
      res.status(branchCheck.status || 400).json({ error: branchCheck.error || 'Cabang tidak valid.' });
      return;
    }
    const branch = branchCheck.branch;
    const distributor = db.distributors.find((d) => d.id === cleanStr(b.distributorId, 80));
    if (!distributor) {
      res.status(400).json({ error: 'Distributor tujuan retur wajib dipilih.' });
      return;
    }

    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Tambahkan minimal 1 barang yang diretur ke distributor.' });
      return;
    }

    const validConditions: DistributorReturnCondition[] = ['damaged', 'expired', 'wrong_item', 'overstock'];
    const validSettlements: DistributorReturnSettlement[] = ['credit_note', 'cash_refund', 'replacement'];
    const settlement: DistributorReturnSettlement = validSettlements.includes(b.settlement)
      ? b.settlement
      : 'credit_note';

    const items: DistributorReturnItem[] = [];
    for (const raw of rawItems) {
      const productId = cleanStr(raw?.productId, 80);
      const qty = Math.round(cleanNum(raw?.qty, 0, 10000));
      const prod = db.products.find((p) => p.id === productId);
      if (!prod || qty <= 0) {
        res.status(400).json({ error: 'Produk atau jumlah retur tidak valid.' });
        return;
      }
      const avail = getBranchStock(prod, branch.id);
      if (avail < qty) {
        res.status(400).json({
          error: `Stok "${prod.name}" di ${branch.name} tidak mencukupi (tersisa ${avail} ${prod.unit}).`,
        });
        return;
      }
      const unitCost =
        raw?.unitCost !== undefined && Number(raw.unitCost) > 0
          ? Math.round(cleanNum(raw.unitCost, 0))
          : Math.round(prod.costPrice || prod.priceWholesale || prod.priceRetail);
      const condition: DistributorReturnCondition = validConditions.includes(raw?.condition)
        ? raw.condition
        : 'damaged';

      items.push({
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        unit: prod.unit,
        qty,
        unitCost,
        lineTotal: Math.round(unitCost * qty),
        condition,
      });
    }

    const now = new Date().toISOString();
    const returnNumber = genInvoiceNumber(`RTD-${branch.code}`);

    for (const item of items) {
      const prod = db.products.find((p) => p.id === item.productId);
      if (!prod) continue;
      const before = getBranchStock(prod, branch.id);
      const after = Math.max(0, before - item.qty);
      setBranchStock(prod, branch.id, after);
      prod.updatedAt = now;
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: branch.id,
        branchName: branch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'distributor_return',
        quantityChange: -item.qty,
        stockBefore: before,
        stockAfter: after,
        reason: `Retur ke ${distributor.name} (${returnNumber})`,
        referenceId: returnNumber,
        actorId: req.authUser!.id,
        actorName: req.authUser!.displayName,
        createdAt: now,
      });
    }

    const totalAmount = items.reduce((s, i) => s + i.lineTotal, 0);
    const record: DistributorReturnRecord = {
      id: genId('dret'),
      returnNumber,
      branchId: branch.id,
      branchName: branch.name,
      distributorId: distributor.id,
      distributorName: distributor.name,
      purchaseInvoice: cleanStr(b.purchaseInvoice, 60),
      items,
      totalAmount,
      settlement,
      notes: cleanStr(b.notes, 200),
      actorId: req.authUser!.id,
      actorName: req.authUser!.displayName,
      createdAt: now,
    };

    db.distributorReturns.unshift(record);
    recordAuditLog(
      req.authUser!,
      'return',
      'Retur ke Distributor',
      `${returnNumber} ke ${distributor.name} (${items.length} jenis barang, Rp ${totalAmount.toLocaleString('id-ID')})`,
      { targetId: record.id, branch }
    );
    saveDb();
    res.status(201).json({ distributorReturn: record });
  }
);

// =========================================================================
// 4. Promotional Bundles (Paket Bundling & Promo Musiman)
// =========================================================================
function parseBundlePayload(b: Record<string, unknown>, existingId?: string) {
  const name = cleanStr(b.name, 120);
  if (name.length < 2) return { error: 'Nama paket bundling minimal 2 karakter.' };

  const code = (cleanStr(b.code, 40) || `PKT-${crypto.randomInt(100, 999)}`).toUpperCase();
  const barcode = cleanStr(b.barcode, 50) || code;
  const dupCode = db.bundles.some(
    (bn) => bn.id !== existingId && bn.code.toLowerCase() === code.toLowerCase()
  );
  if (dupCode) return { error: `Kode paket "${code}" sudah digunakan.` };

  const validCats: BundleCategory[] = ['sekolah', 'atk', 'buku', 'musiman'];
  const category: BundleCategory = validCats.includes(b.category as BundleCategory)
    ? (b.category as BundleCategory)
    : 'sekolah';

  const rawItems = Array.isArray(b.items) ? b.items : [];
  if (rawItems.length === 0) return { error: 'Tambahkan minimal 1 barang ke dalam paket bundling.' };

  const merged = new Map<string, number>();
  for (const raw of rawItems) {
    const pid = cleanStr((raw as Record<string, unknown>)?.productId, 80);
    const qty = Math.round(cleanNum((raw as Record<string, unknown>)?.qty, 0, 1000));
    if (!pid || qty <= 0) continue;
    merged.set(pid, (merged.get(pid) || 0) + qty);
  }

  const items: BundleItemRecord[] = [];
  let normalTotal = 0;
  for (const [productId, qty] of merged.entries()) {
    const prod = db.products.find((p) => p.id === productId);
    if (!prod) return { error: 'Salah satu barang komponen paket tidak ditemukan di katalog.' };
    items.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      unit: prod.unit,
      qty,
    });
    normalTotal += Math.round(prod.priceRetail * qty);
  }

  if (items.length === 0) return { error: 'Komponen paket tidak valid.' };
  const bundlePrice = Math.round(cleanNum(b.bundlePrice, 0));
  if (bundlePrice <= 0) return { error: 'Harga paket harus lebih dari Rp 0.' };

  const startDate = cleanStr(b.startDate, 20);
  const endDate = cleanStr(b.endDate, 20);

  return {
    data: {
      code,
      barcode,
      name,
      description: cleanStr(b.description, 220),
      category,
      items,
      normalTotal,
      bundlePrice,
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : undefined,
      endDate: /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : undefined,
      active: b.active !== false,
    },
  };
}

app.post('/api/bundles', requireAuth, requirePermission('bundles_manage'), (req: AuthedRequest, res) => {
  const parsed = parseBundlePayload(req.body || {});
  if (parsed.error || !parsed.data) {
    res.status(400).json({ error: parsed.error || 'Data paket tidak valid.' });
    return;
  }
  const now = new Date().toISOString();
  const bundle: BundlePromoRecord = {
    id: genId('bnd'),
    ...parsed.data,
    createdAt: now,
    updatedAt: now,
  };
  db.bundles.unshift(bundle);
  recordAuditLog(
    req.authUser!,
    'bundle',
    'Buat Paket Bundling',
    `${bundle.code} · ${bundle.name} (Rp ${bundle.bundlePrice.toLocaleString('id-ID')} dari normal Rp ${bundle.normalTotal.toLocaleString('id-ID')})`,
    { targetId: bundle.id }
  );
  saveDb();
  res.status(201).json({ bundle });
});

app.put('/api/bundles/:id', requireAuth, requirePermission('bundles_manage'), (req: AuthedRequest, res) => {
  const bundle = db.bundles.find((bn) => bn.id === req.params.id);
  if (!bundle) {
    res.status(404).json({ error: 'Paket bundling tidak ditemukan.' });
    return;
  }
  const parsed = parseBundlePayload(req.body || {}, bundle.id);
  if (parsed.error || !parsed.data) {
    res.status(400).json({ error: parsed.error || 'Data paket tidak valid.' });
    return;
  }
  Object.assign(bundle, parsed.data, { updatedAt: new Date().toISOString() });
  recordAuditLog(
    req.authUser!,
    'bundle',
    'Edit Paket Bundling',
    `Memperbarui ${bundle.code} · ${bundle.name} (Rp ${bundle.bundlePrice.toLocaleString('id-ID')})`,
    { targetId: bundle.id }
  );
  saveDb();
  res.json({ bundle });
});

app.delete('/api/bundles/:id', requireAuth, requirePermission('bundles_manage'), (req: AuthedRequest, res) => {
  const idx = db.bundles.findIndex((bn) => bn.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Paket bundling tidak ditemukan.' });
    return;
  }
  const [removed] = db.bundles.splice(idx, 1);
  recordAuditLog(
    req.authUser!,
    'bundle',
    'Hapus Paket Bundling',
    `Menghapus paket ${removed.code} · ${removed.name}`,
    { targetId: removed.id }
  );
  saveDb();
  res.json({ ok: true });
});

// =========================================================================
// 5. System Backup & Restore (Safe Sanitized JSON — Never Exposes Hashes)
// =========================================================================
app.get('/api/system/backup', requireAuth, requirePermission('audit_backup'), (req: AuthedRequest, res) => {
  const now = new Date().toISOString();
  const backupPayload = {
    schemaVersion: 2,
    appName: 'KasirNusa',
    exportedAt: now,
    exportedBy: req.authUser!.displayName,
    data: {
      store: db.store,
      branches: db.branches,
      categories: db.categories,
      units: db.units,
      products: db.products,
      members: db.members,
      distributors: db.distributors,
      purchases: db.purchases,
      stockOpnames: db.stockOpnames,
      transactions: db.transactions,
      stockLogs: db.stockLogs,
      shifts: db.shifts,
      cashMovements: db.cashMovements,
      salesReturns: db.salesReturns,
      distributorReturns: db.distributorReturns,
      bundles: db.bundles,
      auditLogs: db.auditLogs,
    },
  };

  recordAuditLog(
    req.authUser!,
    'system',
    'Unduh Backup Data',
    `Mengekspor backup database lengkap (${db.products.length} barang, ${db.transactions.length} transaksi)`
  );
  saveDb();
  res.json(backupPayload);
});

app.post('/api/system/restore', requireAuth, requirePermission('audit_backup'), (req: AuthedRequest, res) => {
  if (req.authUser!.role !== 'owner' && !hasPermission(req.authUser!, 'users_manage')) {
    res.status(403).json({
      error: 'Pemulihan (Restore) database hanya diizinkan untuk Pemilik (Owner) atau pengelola sistem.',
    });
    return;
  }

  const applied = applyBackupPayloadToDb(req.body);
  if (!applied.ok) {
    res.status(400).json({ error: applied.error });
    return;
  }

  recordAuditLog(
    req.authUser!,
    'system',
    'Restore Database',
    `Memulihkan database dari file backup (${db.products.length} barang, ${db.transactions.length} transaksi, ${db.members.length} member)`
  );
  saveDb();

  res.json({
    ok: true,
    restoredCounts: {
      products: db.products.length,
      transactions: db.transactions.length,
      members: db.members.length,
      branches: db.branches.length,
    },
  });
});

// =========================================================================
// Supabase Storage File Upload, Listing & Cloud Backup Restore
// =========================================================================
app.post('/api/storage/upload', requireAuth, async (req: AuthedRequest, res) => {
  if (!isSupabaseConfigured()) {
    res.status(503).json({ error: 'Supabase Storage belum aktif di konfigurasi server.' });
    return;
  }
  const b = (req.body || {}) as Record<string, unknown>;
  const folder = cleanStr(b.folder, 30) || 'attachments';
  const fileName = cleanStr(b.fileName, 120);
  const contentBase64 = typeof b.contentBase64 === 'string' ? b.contentBase64.trim() : '';
  const contentType = cleanStr(b.contentType, 120) || 'application/octet-stream';

  if (!fileName || !contentBase64) {
    res.status(400).json({ error: 'Nama file dan isi file wajib disertakan.' });
    return;
  }

  try {
    const uploaded = await uploadFileToSupabaseStorage({
      folder,
      fileName,
      contentBase64,
      contentType,
      userAccessToken: req.supabaseAccessToken,
    });
    recordAuditLog(
      req.authUser!,
      'system',
      'Unggah File Cloud Storage',
      `Mengunggah ${uploaded.name} (${(uploaded.size / 1024).toFixed(1)} KB) ke folder ${uploaded.folder}`
    );
    saveDb();
    res.status(201).json({ file: uploaded });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal mengunggah file ke Supabase Storage.',
    });
  }
});

app.get('/api/storage/files', requireAuth, requirePermission('audit_backup'), async (req: AuthedRequest, res) => {
  const folder = cleanStr(req.query.folder, 30) || 'backups';
  if (!isSupabaseConfigured()) {
    res.json({ enabled: false, files: [] });
    return;
  }
  try {
    const files = await listSupabaseStorageFiles({
      folder,
      userAccessToken: req.supabaseAccessToken,
    });
    res.json({ enabled: true, files });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal memuat daftar file Supabase Storage.',
    });
  }
});

app.post('/api/storage/restore', requireAuth, requirePermission('audit_backup'), async (req: AuthedRequest, res) => {
  if (req.authUser!.role !== 'owner' && !hasPermission(req.authUser!, 'users_manage')) {
    res.status(403).json({
      error: 'Pemulihan (Restore) database hanya diizinkan untuk Pemilik (Owner) atau pengelola sistem.',
    });
    return;
  }
  const objectPath = cleanStr(req.body?.path, 300);
  if (!objectPath) {
    res.status(400).json({ error: 'Path file backup wajib diisi.' });
    return;
  }
  try {
    const backupJson = await downloadSupabaseStorageJson({
      objectPath,
      userAccessToken: req.supabaseAccessToken,
    });
    const applied = applyBackupPayloadToDb(backupJson);
    if (!applied.ok) {
      res.status(400).json({ error: applied.error });
      return;
    }
    recordAuditLog(
      req.authUser!,
      'system',
      'Restore dari Cloud Storage',
      `Memulihkan backup ${objectPath} (${db.products.length} barang, ${db.transactions.length} transaksi)`
    );
    saveDb();
    res.json({
      ok: true,
      restoredCounts: {
        products: db.products.length,
        transactions: db.transactions.length,
        members: db.members.length,
        branches: db.branches.length,
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal memulihkan backup dari Supabase Storage.',
    });
  }
});

// =========================================================================
// Authenticated Print Bridge (1-Click Unsandboxed Web Print from Iframes)
// =========================================================================
const printFormParser = express.urlencoded({ extended: false, limit: '20mb' });

async function verifyPrintSessionToken(rawToken: unknown): Promise<StoredUser | null> {
  if (typeof rawToken !== 'string' || !rawToken.trim()) return null;
  const trimmed = rawToken.trim();
  const verified = verifySessionToken(trimmed);
  if (verified) {
    const user = db.users.find((u) => u.id === verified.sub && u.active);
    return user || null;
  }
  return resolveUserFromSupabaseToken(trimmed);
}

function escapePrintTitleHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizePrintBodyHtml(raw: string): string {
  return raw
    .replace(/<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|link|meta|base)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

app.post('/api/print/render', printFormParser, async (req, res) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const user = await verifyPrintSessionToken(b.token);
  if (!user) {
    res
      .status(401)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .send('<!doctype html><html lang="id"><body style="font-family:sans-serif;padding:24px;"><h3>Sesi login tidak valid</h3><p>Silakan masuk kembali ke aplikasi KasirNusa lalu ulangi cetak.</p></body></html>');
    return;
  }

  const title = cleanStr(b.title, 160) || 'Cetak Dokumen KasirNusa';
  const rawPageSize = typeof b.pageSizeCss === 'string' ? b.pageSizeCss.trim() : '80mm auto';
  const pageSizeCss = /^[0-9a-zA-Z.\s]+$/.test(rawPageSize) ? rawPageSize : '80mm auto';
  const rawWidth = typeof b.widthCss === 'string' ? b.widthCss.trim() : '80mm';
  const widthCss = /^[0-9.]+(mm|px|%)$/.test(rawWidth) ? rawWidth : '80mm';
  const bodyHtml = sanitizePrintBodyHtml(typeof b.bodyHtml === 'string' ? b.bodyHtml : '');
  const extraCss = (typeof b.extraCss === 'string' ? b.extraCss : '').replace(/<\s*\/\s*style/gi, '');
  const nonce = crypto.randomBytes(16).toString('base64');

  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapePrintTitleHtml(title)}</title>
<style>
  @page { size: ${pageSizeCss}; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body {
    margin: 0;
    padding: 0;
    background: #f4f4f5;
    color: #09090b;
    font-family: 'Courier New', Courier, monospace;
  }
  .print-toolbar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 16px;
    background: #18181b;
    color: #ffffff;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
  }
  .print-toolbar-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .print-toolbar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .print-toolbar-btn {
    border: 0;
    border-radius: 8px;
    background: #0d9488;
    color: #ffffff;
    font-weight: 600;
    font-size: 13px;
    padding: 8px 14px;
    cursor: pointer;
    white-space: nowrap;
  }
  .print-toolbar-btn:hover { background: #0f766e; }
  .print-toolbar-close {
    border: 1px solid rgba(255,255,255,0.2);
    border-radius: 8px;
    background: transparent;
    color: #e4e4e7;
    font-weight: 500;
    font-size: 12px;
    padding: 8px 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .print-stage {
    padding: 20px 12px 40px;
    display: flex;
    justify-content: center;
  }
  .print-surface {
    background: #ffffff;
    width: ${widthCss};
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
  }
  ${extraCss}
  @media print {
    html, body {
      background: #ffffff !important;
      width: ${widthCss} !important;
      margin: 0 !important;
      padding: 0 !important;
    }
    .no-print { display: none !important; }
    .print-stage { padding: 0 !important; display: block !important; }
    .print-surface {
      box-shadow: none !important;
      width: ${widthCss} !important;
      margin: 0 !important;
    }
  }
</style>
</head>
<body>
  <div class="print-toolbar no-print">
    <div class="print-toolbar-title">${escapePrintTitleHtml(title)}</div>
    <div class="print-toolbar-actions">
      <button type="button" id="btn-print-now" class="print-toolbar-btn">Cetak Sekarang (Ctrl+P)</button>
      <button type="button" id="btn-close-tab" class="print-toolbar-close">Tutup Tab</button>
    </div>
  </div>
  <div class="print-stage">
    <div class="print-surface">${bodyHtml}</div>
  </div>
  <script nonce="${nonce}">
    (function () {
      var printBtn = document.getElementById('btn-print-now');
      var closeBtn = document.getElementById('btn-close-tab');
      if (printBtn) {
        printBtn.addEventListener('click', function () { window.print(); });
      }
      if (closeBtn) {
        closeBtn.addEventListener('click', function () { window.close(); });
      }
      function triggerAutoPrint() {
        var imgs = Array.prototype.slice.call(document.querySelectorAll('img'));
        var pending = imgs.map(function (img) {
          if (img.complete) return Promise.resolve();
          return new Promise(function (resolve) {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
            setTimeout(resolve, 1500);
          });
        });
        Promise.all(pending).then(function () {
          setTimeout(function () {
            try { window.print(); } catch (e) {}
          }, 180);
        });
      }
      if (document.readyState === 'complete') {
        triggerAutoPrint();
      } else {
        window.addEventListener('load', triggerAutoPrint, { once: true });
      }
    })();
  </script>
</body>
</html>`;

  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none';`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

app.post('/api/print/pdf', printFormParser, async (req, res) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const user = await verifyPrintSessionToken(b.token);
  if (!user) {
    res
      .status(401)
      .setHeader('Content-Type', 'text/plain; charset=utf-8')
      .send('Sesi login tidak valid. Silakan masuk kembali ke KasirNusa.');
    return;
  }

  const rawB64 = typeof b.pdfBase64 === 'string' ? b.pdfBase64.trim() : '';
  if (!rawB64) {
    res.status(400).send('Data PDF tidak ditemukan.');
    return;
  }

  const pdfBuffer = Buffer.from(rawB64, 'base64');
  if (pdfBuffer.length < 8 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    res.status(400).send('Format dokumen PDF tidak valid.');
    return;
  }

  const safeName = (cleanStr(b.filename, 120) || 'dokumen-kasirnusa.pdf')
    .replace(/[^a-zA-Z0-9._-]/g, '_');

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdfBuffer);
});

// =========================================================================
// Vite Dev Middleware / Production Static Serving
// =========================================================================
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.resolve(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(200).send('KasirNusa server is running.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KasirNusa server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal KasirNusa server startup error:', err);
  process.exit(1);
});
