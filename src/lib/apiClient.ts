import {
  AppliedPriceTier,
  AuthUser,
  BootstrapPayload,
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
  ConsignmentItem,
  ConsignmentRecord,
  ConsignmentStatus,
  ConsignmentVisitLog,
  Distributor,
  DistributorPurchase,
  DistributorPurchaseItem,
  DistributorReturnCondition,
  DistributorReturnItem,
  DistributorReturnRecord,
  DistributorReturnSettlement,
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
  SiplahGoodsItem,
  SiplahMarketplace,
  SiplahOrderRecord,
  SiplahOrderStatus,
  SiplahPoEntry,
  SkuSettings,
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
  resolveProductType,
} from '../types/pos';
import { generateNextSku, normalizeSkuSettings, resolveSkuSettings } from './skuGenerator';
import { ExcelProductRow } from './excelImport';
import { saveSafetySnapshot } from './autoBackupStore';
import { getSupabaseClientSync, isSupabaseClientConfigured } from './supabase';
import {
  CloudStorageFileItem,
  downloadJsonDirectFromSupabaseStorage,
  fetchStoreStatusFromSupabase,
  listFilesDirectFromSupabaseStorage,
  loadStoreStateClient,
  registerOwnerViaRpc,
  saveStoreStateClient,
  setUserPasswordViaRpc,
  staffLoginViaRpc,
  staffLogoutViaRpc,
  uploadFileDirectToSupabaseStorage,
} from './supabaseClientRepo';

export type { CloudStorageFileItem };

interface StoredUser extends AuthUser {
  supabaseAuthId?: string;
  email?: string;
  localPasswordHash?: string; // Used ONLY in local-offline fallback when Supabase env vars are unset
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
  siplahOrders: SiplahOrderRecord[];
  consignments: ConsignmentRecord[];
  auditLogs: import('../types/pos').AuditLogRecord[];
}

// =========================================================================
// Client Session State & Persistence Across Page Refresh
// =========================================================================
const PERSISTED_SESSION_KEY = 'pos_active_session_v1';
const STORE_NAME_CACHE_KEY = 'pos_store_name_cache';
const STORE_TITLE_CACHE_KEY = 'pos_store_title_cache';

interface PersistedClientSession {
  mode: 'staff_rpc' | 'local';
  token: string;
  userId: string;
  username?: string;
  displayName?: string;
  role?: UserRole;
  branchId?: string;
  branchName?: string;
}

let sessionToken: string | null = null;
let tokenProvider: (() => Promise<string | null>) | null = null;
let activeAuthMode: 'supabase' | 'staff_rpc' | 'local' | null = null;
let activeStaffToken: string | null = null;
let activeUserId: string | null = null;
let activeSupabaseAuthUid: string | null = null;
let cachedDb: PosDatabase | null = null;

function savePersistedSession(session: PersistedClientSession): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PERSISTED_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readPersistedSession(): PersistedClientSession | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(PERSISTED_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedClientSession> | null;
    if (
      !parsed ||
      (parsed.mode !== 'staff_rpc' && parsed.mode !== 'local') ||
      typeof parsed.token !== 'string' ||
      !parsed.token ||
      typeof parsed.userId !== 'string' ||
      !parsed.userId
    ) {
      return null;
    }
    return parsed as PersistedClientSession;
  } catch {
    return null;
  }
}

function clearPersistedSession(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(PERSISTED_SESSION_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getCachedStoreName(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(STORE_NAME_CACHE_KEY)?.trim();
      if (saved) return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return '';
}

export function syncBrowserStoreTitle(storeName?: string | null, tagline?: string | null): void {
  const cleanName = (storeName || '').trim();
  const cleanTagline = (tagline || '').trim();
  if (!cleanName) return;
  const fullTitle = cleanTagline ? `${cleanName} — ${cleanTagline}` : cleanName;
  if (typeof document !== 'undefined') {
    document.title = fullTitle;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORE_NAME_CACHE_KEY, cleanName);
      window.localStorage.setItem(STORE_TITLE_CACHE_KEY, fullTitle);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getActiveAuthMode(): 'supabase' | 'staff_rpc' | 'local' | null {
  return activeAuthMode;
}

export function setSessionToken(token: string | null): void {
  sessionToken = token;
  if (!token) {
    if (activeStaffToken) {
      const oldToken = activeStaffToken;
      staffLogoutViaRpc(oldToken).catch(() => {});
    }
    clearPersistedSession();
    tokenProvider = null;
    activeAuthMode = null;
    activeStaffToken = null;
    activeUserId = null;
    activeSupabaseAuthUid = null;
    cachedDb = null;
  }
}

export function setSessionTokenProvider(provider: (() => Promise<string | null>) | null): void {
  tokenProvider = provider;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

// =========================================================================
// Pure Utility & Domain Helpers (Browser-Native Web Crypto)
// =========================================================================
function randomHex(byteLen: number): string {
  const arr = new Uint8Array(byteLen);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < byteLen; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomInt(min: number, max: number): number {
  const arr = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
    return min + (arr[0] % (max - min + 1));
  }
  return min + Math.floor(Math.random() * (max - min + 1));
}

function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomHex(4)}`;
}

function genInvoiceNumber(prefix = 'INV'): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${prefix}-${y}${m}${d}-${randomInt(1000, 9999)}`;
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

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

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
    footerMessage:
      'Terima kasih telah berbelanja. Buku & ATK yang sudah dibeli dapat ditukar maks. 3 hari dengan nota.',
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
    siplahOrders: [],
    consignments: [],
    auditLogs: [],
  };
}

function hydratePosDatabase(parsed?: Partial<PosDatabase> | null): PosDatabase {
  const base = createEmptyDb();
  if (!parsed || typeof parsed !== 'object') return base;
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
    return { ...p, branchStocks, stock: totalStock };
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

  return {
    store: mergedStore,
    branches,
    users: Array.isArray(parsed.users) ? parsed.users : [],
    categories:
      Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories
        : base.categories,
    units:
      Array.isArray(parsed.units) && parsed.units.length > 0 ? parsed.units : base.units,
    products,
    members: Array.isArray(parsed.members) ? parsed.members : [],
    distributors: Array.isArray(parsed.distributors) ? parsed.distributors : [],
    purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
    stockOpnames: Array.isArray(parsed.stockOpnames) ? parsed.stockOpnames : [],
    transactions,
    stockLogs: Array.isArray(parsed.stockLogs) ? parsed.stockLogs : [],
    shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
    cashMovements: Array.isArray(parsed.cashMovements) ? parsed.cashMovements : [],
    salesReturns: Array.isArray(parsed.salesReturns) ? parsed.salesReturns : [],
    distributorReturns: Array.isArray(parsed.distributorReturns) ? parsed.distributorReturns : [],
    bundles: Array.isArray(parsed.bundles) ? parsed.bundles : [],
    siplahOrders: Array.isArray(parsed.siplahOrders) ? parsed.siplahOrders : [],
    consignments: Array.isArray(parsed.consignments) ? parsed.consignments : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
  };
}

function getMainBranch(db: PosDatabase): BranchRecord {
  const main = db.branches.find((b) => b.isMain) || db.branches[0];
  if (main) return main;
  const now = new Date().toISOString();
  const created = createDefaultBranches(now, db.store.address, db.store.phone)[0];
  db.branches.push(created);
  return created;
}

function getBranchStock(db: PosDatabase, product: Product, branchId: string): number {
  if (!product.branchStocks) {
    const main = getMainBranch(db);
    product.branchStocks = { [main.id]: Math.max(0, Math.round(Number(product.stock) || 0)) };
  }
  return Math.max(0, Math.round(Number(product.branchStocks[branchId]) || 0));
}

function setBranchStock(db: PosDatabase, product: Product, branchId: string, nextQty: number): void {
  if (!product.branchStocks) {
    const main = getMainBranch(db);
    product.branchStocks = { [main.id]: Math.max(0, Math.round(Number(product.stock) || 0)) };
  }
  product.branchStocks[branchId] = Math.max(0, Math.round(nextQty));
  product.stock = Object.values(product.branchStocks).reduce(
    (sum, v) => sum + Math.max(0, Math.round(Number(v) || 0)),
    0
  );
}

function hasPermission(db: PosDatabase, user: StoredUser, perm: PermissionKey): boolean {
  if (user.role === 'owner') return true;
  return Boolean(db.store.permissions[user.role]?.[perm]);
}

function assertPerm(db: PosDatabase, user: StoredUser, perm: PermissionKey): void {
  if (!hasPermission(db, user, perm)) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk tindakan ini.');
  }
}

function isUserBranchLocked(user: StoredUser): boolean {
  return user.role !== 'owner' && Boolean(user.branchId && user.branchId.trim());
}

function resolveAuthorizedBranch(
  db: PosDatabase,
  user: StoredUser,
  requestedBranchId?: string,
  requireActive = true
): BranchRecord {
  const reqId = typeof requestedBranchId === 'string' ? requestedBranchId.trim() : '';
  if (isUserBranchLocked(user)) {
    if (reqId && reqId !== user.branchId) {
      throw new Error('Akun Anda hanya diizinkan mengelola cabang penugasan Anda.');
    }
    const assigned = db.branches.find((b) => b.id === user.branchId);
    if (!assigned) {
      throw new Error('Cabang penugasan akun Anda tidak ditemukan. Hubungi Pemilik Toko.');
    }
    if (requireActive && !assigned.active) {
      throw new Error(`Cabang "${assigned.name}" sedang dinonaktifkan.`);
    }
    return assigned;
  }

  const target = reqId
    ? db.branches.find((b) => b.id === reqId)
    : db.branches.find((b) => b.isMain && b.active) ||
      db.branches.find((b) => b.active) ||
      getMainBranch(db);

  if (!target) {
    throw new Error('Cabang yang dipilih tidak ditemukan.');
  }
  if (requireActive && !target.active) {
    throw new Error(`Cabang "${target.name}" sedang dinonaktifkan.`);
  }
  return target;
}

function sanitizeUser(db: PosDatabase, u: StoredUser): AuthUser {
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

function resolveItemPrice(
  product: Product,
  qty: number,
  memberTier: TransactionMemberTier,
  priceMode: PriceMode
): { unitPrice: number; appliedTier: AppliedPriceTier; retailPrice: number } {
  const retail = Math.max(0, product.priceRetail);
  const member = Math.max(0, product.priceMember || retail);
  const gold = Math.max(0, product.priceGold || member);
  const wholesale = Math.max(0, product.priceWholesale || gold);
  const minQty = Math.max(1, product.wholesaleMinQty || 5);

  if (priceMode !== 'auto') {
    const map: Record<AppliedPriceTier, number> = { retail, member, gold, wholesale };
    return { unitPrice: map[priceMode], appliedTier: priceMode, retailPrice: retail };
  }

  const candidates: Array<{ tier: AppliedPriceTier; price: number }> = [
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
  db: PosDatabase,
  actor: StoredUser,
  module: import('../types/pos').AuditModule,
  action: string,
  summary: string,
  opts?: { targetId?: string; branch?: BranchRecord | { id?: string; name?: string } | null }
): void {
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

function computeShiftTotals(db: PosDatabase, shift: CashierShiftRecord, endIsoOverride?: string) {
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
      if (cm.source === 'drawer') drawerCashInTotal += cm.amount;
    } else {
      if (cm.source === 'drawer') drawerExpenseTotal += cm.amount;
      else nonDrawerExpenseTotal += cm.amount;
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

function buildBootstrapForUser(db: PosDatabase, user: StoredUser): BootstrapPayload {
  const canCost = hasPermission(db, user, 'inventory_cost');
  const canProfit = hasPermission(db, user, 'reports_profit');
  const canUsers = hasPermission(db, user, 'users_manage');
  const canAudit = hasPermission(db, user, 'audit_backup') || canUsers;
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

  const scopedShifts = (
    lockedBranchId ? db.shifts.filter((s) => s.branchId === lockedBranchId) : db.shifts
  ).map((s) => (s.status === 'open' ? { ...s, ...computeShiftTotals(db, s) } : s));

  return {
    user: sanitizeUser(db, user),
    store: db.store,
    branches: db.branches,
    categories: db.categories,
    units: db.units,
    products: safeProducts,
    members: db.members,
    distributors: db.distributors,
    purchases: lockedBranchId
      ? db.purchases.filter((po) => po.branchId === lockedBranchId)
      : db.purchases,
    stockOpnames: safeOpnames,
    transactions: safeTransactions,
    stockLogs: lockedBranchId
      ? db.stockLogs.filter((l) => l.branchId === lockedBranchId)
      : db.stockLogs,
    shifts: scopedShifts,
    cashMovements: lockedBranchId
      ? db.cashMovements.filter((cm) => cm.branchId === lockedBranchId)
      : db.cashMovements,
    salesReturns: lockedBranchId
      ? db.salesReturns.filter((r) => r.branchId === lockedBranchId)
      : db.salesReturns,
    distributorReturns:
      hasPermission(db, user, 'returns_manage') || hasPermission(db, user, 'stock_adjust')
        ? lockedBranchId
          ? db.distributorReturns.filter((r) => r.branchId === lockedBranchId)
          : db.distributorReturns
        : [],
    bundles: db.bundles,
    siplahOrders: lockedBranchId
      ? db.siplahOrders.filter((s) => s.branchId === lockedBranchId)
      : db.siplahOrders,
    consignments: lockedBranchId
      ? db.consignments.filter((c) => c.branchId === lockedBranchId)
      : db.consignments,
    auditLogs: canAudit
      ? lockedBranchId
        ? db.auditLogs.filter((a) => !a.branchId || a.branchId === lockedBranchId)
        : db.auditLogs
      : [],
    users: canUsers ? db.users.map((u) => sanitizeUser(db, u)) : [sanitizeUser(db, user)],
  };
}

function applyBackupPayloadToDb(
  db: PosDatabase,
  raw: unknown
): { ok: true } | { ok: false; error: string } {
  const obj = raw as Record<string, unknown> | null | undefined;
  const payload = (
    obj?.data && typeof obj.data === 'object' ? obj.data : obj
  ) as Record<string, unknown> | null | undefined;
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
  db.store = {
    ...base.store,
    ...payloadStore,
    receipt: { ...base.store.receipt, ...(payloadStore.receipt || {}) },
    permissions: {
      owner: base.store.permissions.owner,
      manager: { ...base.store.permissions.manager, ...(payloadStore.permissions?.manager || {}) },
      cashier: { ...base.store.permissions.cashier, ...(payloadStore.permissions?.cashier || {}) },
      warehouse: {
        ...base.store.permissions.warehouse,
        ...(payloadStore.permissions?.warehouse || {}),
      },
    },
    updatedAt: new Date().toISOString(),
  };
  db.branches =
    Array.isArray(payload.branches) && payload.branches.length > 0
      ? (payload.branches as BranchRecord[])
      : db.branches.length > 0
        ? db.branches
        : base.branches;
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
  db.distributors = Array.isArray(payload.distributors)
    ? (payload.distributors as Distributor[])
    : [];
  db.purchases = Array.isArray(payload.purchases)
    ? (payload.purchases as DistributorPurchase[])
    : [];
  db.stockOpnames = Array.isArray(payload.stockOpnames)
    ? (payload.stockOpnames as StockOpnameRecord[])
    : [];
  db.transactions = payload.transactions as TransactionRecord[];
  db.stockLogs = Array.isArray(payload.stockLogs) ? (payload.stockLogs as StockLogRecord[]) : [];
  db.shifts = Array.isArray(payload.shifts) ? (payload.shifts as CashierShiftRecord[]) : [];
  db.cashMovements = Array.isArray(payload.cashMovements)
    ? (payload.cashMovements as CashMovementRecord[])
    : [];
  db.salesReturns = Array.isArray(payload.salesReturns)
    ? (payload.salesReturns as SalesReturnRecord[])
    : [];
  db.distributorReturns = Array.isArray(payload.distributorReturns)
    ? (payload.distributorReturns as DistributorReturnRecord[])
    : [];
  db.bundles = Array.isArray(payload.bundles) ? (payload.bundles as BundlePromoRecord[]) : [];
  db.siplahOrders = Array.isArray(payload.siplahOrders)
    ? (payload.siplahOrders as SiplahOrderRecord[])
    : [];
  db.consignments = Array.isArray(payload.consignments)
    ? (payload.consignments as ConsignmentRecord[])
    : [];
  db.auditLogs = Array.isArray(payload.auditLogs)
    ? (payload.auditLogs as import('../types/pos').AuditLogRecord[])
    : [];

  return { ok: true };
}

// =========================================================================
// Persistence Helpers (Reads & Writes directly through Supabase JS Client)
// =========================================================================
async function requireActiveContext(
  refreshFromRemote = false
): Promise<{ db: PosDatabase; user: StoredUser }> {
  if (tokenProvider) {
    try {
      const fresh = await tokenProvider();
      if (fresh) sessionToken = fresh;
    } catch {
      // Keep current session token
    }
  }

  if (!activeUserId) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali.');
  }

  if (!cachedDb || refreshFromRemote) {
    const raw = await loadStoreStateClient(activeStaffToken);
    cachedDb = hydratePosDatabase(raw as Partial<PosDatabase> | null);
  }

  const user = cachedDb.users.find((u) => u.id === activeUserId && u.active);
  if (!user) {
    throw new Error('Akun Anda tidak aktif atau tidak ditemukan.');
  }

  return { db: cachedDb, user };
}

async function persistDb(db: PosDatabase): Promise<void> {
  cachedDb = db;
  const ownerAuth =
    activeSupabaseAuthUid || db.users.find((u) => u.supabaseAuthId)?.supabaseAuthId || null;
  await saveStoreStateClient(
    db as unknown as Record<string, unknown>,
    ownerAuth,
    activeStaffToken
  );
}

// =========================================================================
// 1. AUTHENTICATION (Supabase Auth + PostgreSQL RPC Staff Login)
// =========================================================================
export async function fetchAuthStatus(): Promise<{
  needsSetup: boolean;
  storeName: string;
  supabaseEnabled?: boolean;
}> {
  return fetchStoreStatusFromSupabase();
}

export async function loginWithSupabaseToken(
  accessToken: string,
  options?: {
    storeName?: string;
    displayName?: string;
    restoreBackup?: Record<string, unknown>;
  }
): Promise<{ token: string; data: BootstrapPayload }> {
  const client = getSupabaseClientSync();
  if (!client) {
    throw new Error('SUPABASE_URL dan SUPABASE_ANON_KEY belum dikonfigurasi.');
  }

  const { data: userRes, error: userErr } = await client.auth.getUser(accessToken);
  if (userErr || !userRes?.user) {
    throw new Error('Sesi login Supabase tidak valid atau telah berakhir.');
  }

  const sbUser = userRes.user;
  const email = (sbUser.email || '').trim().toLowerCase();
  const metaName =
    typeof sbUser.user_metadata?.display_name === 'string'
      ? sbUser.user_metadata.display_name
      : typeof sbUser.user_metadata?.full_name === 'string'
        ? sbUser.user_metadata.full_name
        : '';
  const displayName = (
    options?.displayName ||
    metaName ||
    email.split('@')[0] ||
    'Pemilik Toko'
  )
    .trim()
    .slice(0, 100);

  activeAuthMode = 'supabase';
  activeStaffToken = null;
  activeSupabaseAuthUid = sbUser.id;
  sessionToken = accessToken;

  const raw = await loadStoreStateClient(null);
  const db = hydratePosDatabase(raw as Partial<PosDatabase> | null);
  const wasEmpty = db.users.length === 0;

  let user = db.users.find(
    (u) =>
      u.supabaseAuthId === sbUser.id ||
      (email && u.email && u.email.toLowerCase() === email)
  );

  let needsSave = false;
  if (!user) {
    if (!wasEmpty) {
      throw new Error(
        'Akun email ini belum terdaftar sebagai pengelola toko. Hubungi Pemilik Toko.'
      );
    }
    const now = new Date().toISOString();
    const baseUsername =
      (email.split('@')[0] || 'owner')
        .toLowerCase()
        .replace(/[^a-z0-9_.-]/g, '')
        .slice(0, 32) || 'owner';
    user = {
      id: genId('usr'),
      username: baseUsername,
      displayName,
      role: 'owner',
      active: true,
      supabaseAuthId: sbUser.id,
      email: email || undefined,
      createdAt: now,
      updatedAt: now,
    };
    db.users.push(user);
    needsSave = true;
  } else if (!user.supabaseAuthId) {
    user.supabaseAuthId = sbUser.id;
    if (email && !user.email) user.email = email;
    user.updatedAt = new Date().toISOString();
    needsSave = true;
  }

  if (!user.active) {
    throw new Error('Akun Anda sedang dinonaktifkan oleh Pemilik Toko.');
  }

  if (wasEmpty && options?.restoreBackup && typeof options.restoreBackup === 'object') {
    const applied = applyBackupPayloadToDb(db, options.restoreBackup);
    if (!applied.ok) throw new Error(applied.error);
    recordAuditLog(
      db,
      user,
      'system',
      'Restore Saat Login Pertama',
      `Memulihkan backup (${db.products.length} barang, ${db.transactions.length} transaksi)`
    );
    needsSave = true;
  }

  if (wasEmpty && options?.storeName && options.storeName.trim()) {
    db.store.name = cleanStr(options.storeName, 100);
    db.store.updatedAt = new Date().toISOString();
    needsSave = true;
  }

  activeUserId = user.id;
  cachedDb = db;

  if (needsSave || !raw) {
    await persistDb(db);
  }

  return {
    token: accessToken,
    data: buildBootstrapForUser(db, user),
  };
}

export async function setupOwnerAccount(payload: {
  username: string;
  displayName: string;
  storeName: string;
  password: string;
  restoreBackup?: Record<string, unknown>;
}): Promise<{ token: string; data: BootstrapPayload }> {
  setSessionTokenProvider(null);

  const username = cleanStr(payload.username, 40)
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '');
  const displayName = cleanStr(payload.displayName, 100);
  const storeName = cleanStr(payload.storeName, 100);
  if (storeName.length < 2) throw new Error('Nama toko minimal 2 karakter.');
  if (displayName.length < 2) throw new Error('Nama lengkap pemilik wajib diisi.');
  if (username.length < 3) throw new Error('Username minimal 3 karakter.');
  if (!payload.password || payload.password.length < 6) {
    throw new Error('Kata sandi minimal 6 karakter.');
  }

  if (isSupabaseClientConfigured()) {
    const registered = await registerOwnerViaRpc({
      storeName,
      displayName,
      username,
      password: payload.password,
    });

    activeAuthMode = 'staff_rpc';
    activeStaffToken = registered.token;
    activeUserId = registered.userId;
    activeSupabaseAuthUid = null;
    sessionToken = registered.token;
    savePersistedSession({
      mode: 'staff_rpc',
      token: registered.token,
      userId: registered.userId,
      username: registered.username,
      displayName: registered.displayName,
      role: 'owner',
      branchId: registered.branchId || undefined,
      branchName: registered.branchName || 'Semua Cabang',
    });

    const raw = await loadStoreStateClient(registered.token);
    const db = hydratePosDatabase(raw as Partial<PosDatabase> | null);

    if (payload.restoreBackup && typeof payload.restoreBackup === 'object') {
      const applied = applyBackupPayloadToDb(db, payload.restoreBackup);
      if (!applied.ok) throw new Error(applied.error);
    }

    const now = new Date().toISOString();
    const owner: StoredUser = {
      id: registered.userId,
      username: registered.username,
      displayName: registered.displayName,
      role: 'owner',
      branchId: registered.branchId || undefined,
      branchName: registered.branchName || 'Semua Cabang',
      active: true,
      createdAt: now,
      updatedAt: now,
    };

    const existingIdx = db.users.findIndex((u) => u.id === owner.id);
    if (existingIdx >= 0) {
      db.users[existingIdx] = owner;
    } else {
      db.users.push(owner);
    }

    db.store.name = storeName;
    db.store.updatedAt = now;

    if (payload.restoreBackup) {
      recordAuditLog(
        db,
        owner,
        'system',
        'Restore Saat Pendaftaran Pemilik',
        `Memulihkan backup (${db.products.length} barang, ${db.transactions.length} transaksi)`
      );
    }

    await persistDb(db);
    return { token: registered.token, data: buildBootstrapForUser(db, owner) };
  }

  // Fallback lokal ketika environment variable Supabase belum dipasang
  const raw = await loadStoreStateClient(null);
  const db = hydratePosDatabase(raw as Partial<PosDatabase> | null);
  if (db.users.length > 0) {
    throw new Error('Setup awal sudah selesai. Silakan login dengan akun terdaftar.');
  }

  if (payload.restoreBackup) {
    const applied = applyBackupPayloadToDb(db, payload.restoreBackup);
    if (!applied.ok) throw new Error(applied.error);
  }

  const now = new Date().toISOString();
  const owner: StoredUser = {
    id: genId('usr'),
    username,
    displayName,
    role: 'owner',
    active: true,
    localPasswordHash: await sha256Hex(`${username}:${payload.password}`),
    createdAt: now,
    updatedAt: now,
  };
  db.users.push(owner);
  db.store.name = storeName;
  db.store.updatedAt = now;

  const localToken = `local_${randomHex(16)}`;
  activeAuthMode = 'local';
  activeStaffToken = null;
  activeUserId = owner.id;
  sessionToken = localToken;
  savePersistedSession({
    mode: 'local',
    token: localToken,
    userId: owner.id,
    username: owner.username,
    displayName: owner.displayName,
    role: 'owner',
  });
  await persistDb(db);

  return { token: localToken, data: buildBootstrapForUser(db, owner) };
}

export async function loginWithCredentials(payload: {
  username: string;
  password: string;
}): Promise<{ token: string; data: BootstrapPayload }> {
  setSessionTokenProvider(null);
  const username = cleanStr(payload.username, 40).toLowerCase();
  if (!username || !payload.password) {
    throw new Error('Username dan kata sandi wajib diisi.');
  }

  if (isSupabaseClientConfigured()) {
    const staffAuth = await staffLoginViaRpc(username, payload.password);
    activeAuthMode = 'staff_rpc';
    activeStaffToken = staffAuth.token;
    activeUserId = staffAuth.userId;
    activeSupabaseAuthUid = null;
    sessionToken = staffAuth.token;
    savePersistedSession({
      mode: 'staff_rpc',
      token: staffAuth.token,
      userId: staffAuth.userId,
      username: staffAuth.username,
      displayName: staffAuth.displayName,
      role: staffAuth.role,
      branchId: staffAuth.branchId || undefined,
      branchName: staffAuth.branchName || undefined,
    });

    const raw = await loadStoreStateClient(staffAuth.token);
    const db = hydratePosDatabase(raw as Partial<PosDatabase> | null);

    let user = db.users.find((u) => u.id === staffAuth.userId);
    if (!user) {
      const now = new Date().toISOString();
      user = {
        id: staffAuth.userId,
        username: staffAuth.username,
        displayName: staffAuth.displayName,
        role: staffAuth.role,
        branchId: staffAuth.branchId || undefined,
        branchName: staffAuth.branchName || undefined,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      db.users.push(user);
    }
    cachedDb = db;
    return { token: staffAuth.token, data: buildBootstrapForUser(db, user) };
  }

  // Offline local fallback when Supabase env vars are not yet configured
  const raw = await loadStoreStateClient(null);
  const db = hydratePosDatabase(raw as Partial<PosDatabase> | null);
  const user = db.users.find((u) => u.username.toLowerCase() === username);
  const expectedHash = await sha256Hex(`${username}:${payload.password}`);
  if (!user || !user.localPasswordHash || user.localPasswordHash !== expectedHash) {
    throw new Error('Username atau kata sandi tidak valid.');
  }
  if (!user.active) {
    throw new Error('Akun Anda sedang dinonaktifkan oleh Pemilik Toko.');
  }
  const localToken = `local_${randomHex(16)}`;
  activeAuthMode = 'local';
  activeStaffToken = null;
  activeUserId = user.id;
  sessionToken = localToken;
  savePersistedSession({
    mode: 'local',
    token: localToken,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
  });
  cachedDb = db;
  return { token: localToken, data: buildBootstrapForUser(db, user) };
}

export async function restoreSavedSession(): Promise<BootstrapPayload | null> {
  const saved = readPersistedSession();
  if (!saved) return null;

  try {
    if (saved.mode === 'staff_rpc') {
      if (!isSupabaseClientConfigured()) {
        clearPersistedSession();
        return null;
      }
      activeAuthMode = 'staff_rpc';
      activeStaffToken = saved.token;
      activeUserId = saved.userId;
      activeSupabaseAuthUid = null;
      sessionToken = saved.token;

      const raw = await loadStoreStateClient(saved.token);
      const db = hydratePosDatabase(raw as Partial<PosDatabase> | null);

      let user = db.users.find((u) => u.id === saved.userId);
      if (!user && saved.username && saved.displayName && saved.role) {
        const now = new Date().toISOString();
        user = {
          id: saved.userId,
          username: saved.username,
          displayName: saved.displayName,
          role: saved.role,
          branchId: saved.branchId || undefined,
          branchName: saved.branchName || undefined,
          active: true,
          createdAt: now,
          updatedAt: now,
        };
        db.users.push(user);
      }

      if (!user || !user.active) {
        clearPersistedSession();
        activeAuthMode = null;
        activeStaffToken = null;
        activeUserId = null;
        sessionToken = null;
        cachedDb = null;
        return null;
      }

      cachedDb = db;
      return buildBootstrapForUser(db, user);
    }

    if (saved.mode === 'local' && !isSupabaseClientConfigured()) {
      const raw = await loadStoreStateClient(null);
      const db = hydratePosDatabase(raw as Partial<PosDatabase> | null);
      const user = db.users.find((u) => u.id === saved.userId && u.active);
      if (!user) {
        clearPersistedSession();
        return null;
      }
      activeAuthMode = 'local';
      activeStaffToken = null;
      activeUserId = user.id;
      sessionToken = saved.token;
      cachedDb = db;
      return buildBootstrapForUser(db, user);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isAuthInvalid =
      msg.includes('berakhir') ||
      msg.includes('tidak valid') ||
      msg.includes('tidak aktif') ||
      msg.includes('sesi');
    if (isAuthInvalid) {
      clearPersistedSession();
    }
    activeAuthMode = null;
    activeStaffToken = null;
    activeUserId = null;
    sessionToken = null;
    cachedDb = null;
  }

  return null;
}

export async function fetchWorkspaceState(): Promise<BootstrapPayload> {
  const { db, user } = await requireActiveContext(true);
  return buildBootstrapForUser(db, user);
}

export async function seedDemoStore(): Promise<BootstrapPayload> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  const now = new Date().toISOString();
  const mainBranch = getMainBranch(db);

  const demoDistributors: Distributor[] = [
    {
      id: 'dist_gramedia',
      code: 'SUP-001',
      name: 'PT Gramedia Pustaka Utama',
      contactPerson: 'Hendra Wijaya',
      phone: '021-53650110',
      email: 'order@gramedia.example.id',
      address: 'Jl. Palmerah Barat No. 29-37, Jakarta',
      supplyCategory: 'Novel, Buku Pelajaran & Referensi',
      paymentTerms: 'Tempo 30 Hari',
      notes: 'Distributor buku nasional',
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'dist_atk_jaya',
      code: 'SUP-002',
      name: 'CV Sinar ATK Grosir Nusantara',
      contactPerson: 'Rina Kurnia',
      phone: '022-4231890',
      email: 'sales@sinaratk.example.id',
      address: 'Jl. Cibadak No. 88, Bandung',
      supplyCategory: 'Kertas HVS, Buku Tulis & ATK',
      paymentTerms: 'Tempo 14 Hari',
      notes: 'Grosir SiDU, Joyko, Faber-Castell',
      active: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const d of demoDistributors) {
    if (!db.distributors.some((x) => x.id === d.id)) db.distributors.push(d);
  }

  const demoProducts: Product[] = [
    {
      id: 'prd_novel_bumi',
      sku: 'BKU-001',
      barcode: '9786020332956',
      name: 'Novel Bumi — Tere Liye',
      productType: 'book',
      category: 'Novel & Fiksi',
      publisherBrand: 'Gramedia Pustaka Utama',
      authorVariant: 'Tere Liye (Softcover)',
      shelfLocation: 'Rak F1',
      unit: 'eksemplar',
      packUnit: 'pak',
      packConversion: 5,
      distributorId: 'dist_gramedia',
      distributorName: 'PT Gramedia Pustaka Utama',
      costPrice: 68000,
      priceRetail: 99000,
      priceMember: 92000,
      priceGold: 86000,
      priceWholesale: 82000,
      wholesaleMinQty: 5,
      stock: 28,
      branchStocks: { [mainBranch.id]: 28 },
      minStock: 5,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prd_buku_mtk',
      sku: 'BKU-002',
      barcode: '9786231801124',
      name: 'Buku Paket Matematika SMA Kelas X (Kurikulum Merdeka)',
      productType: 'book',
      category: 'Buku Pelajaran & Sekolah',
      publisherBrand: 'Erlangga',
      authorVariant: 'Edisi Revisi',
      shelfLocation: 'Rak P2',
      unit: 'eksemplar',
      packUnit: 'pak',
      packConversion: 10,
      distributorId: 'dist_gramedia',
      distributorName: 'PT Gramedia Pustaka Utama',
      costPrice: 54000,
      priceRetail: 78000,
      priceMember: 73000,
      priceGold: 68000,
      priceWholesale: 64000,
      wholesaleMinQty: 10,
      stock: 45,
      branchStocks: { [mainBranch.id]: 45 },
      minStock: 10,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prd_sidu_38',
      sku: 'ATK-001',
      barcode: '8991389230015',
      name: 'Buku Tulis SiDU 38 Lembar',
      productType: 'atk',
      category: 'Kertas, Buku Tulis & Map',
      publisherBrand: 'Sinar Dunia (SiDU)',
      authorVariant: '38 Lembar',
      shelfLocation: 'Rak A1',
      unit: 'pcs',
      packUnit: 'pak',
      packConversion: 10,
      distributorId: 'dist_atk_jaya',
      distributorName: 'CV Sinar ATK Grosir Nusantara',
      costPrice: 3100,
      priceRetail: 4500,
      priceMember: 4200,
      priceGold: 3900,
      priceWholesale: 3600,
      wholesaleMinQty: 10,
      stock: 200,
      branchStocks: { [mainBranch.id]: 200 },
      minStock: 30,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prd_hvs_a4',
      sku: 'ATK-002',
      barcode: '8991389310755',
      name: 'Kertas HVS A4 75gsm Sinar Dunia',
      productType: 'atk',
      category: 'Kertas, Buku Tulis & Map',
      publisherBrand: 'Sinar Dunia (SiDU)',
      authorVariant: 'A4 75gsm (500 lbr)',
      shelfLocation: 'Gudang K1',
      unit: 'rim',
      packUnit: 'dus',
      packConversion: 5,
      distributorId: 'dist_atk_jaya',
      distributorName: 'CV Sinar ATK Grosir Nusantara',
      costPrice: 44500,
      priceRetail: 54000,
      priceMember: 52000,
      priceGold: 50000,
      priceWholesale: 48500,
      wholesaleMinQty: 5,
      stock: 60,
      branchStocks: { [mainBranch.id]: 60 },
      minStock: 10,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prd_pulpen_joyko',
      sku: 'ATK-003',
      barcode: '8993988282013',
      name: 'Pulpen Gel Joyko GP-265 0.5mm Hitam',
      productType: 'atk',
      category: 'Alat Tulis & Pulpen',
      publisherBrand: 'Joyko',
      authorVariant: '0.5mm Hitam',
      shelfLocation: 'Etalase E1',
      unit: 'pcs',
      packUnit: 'lusin',
      packConversion: 12,
      distributorId: 'dist_atk_jaya',
      distributorName: 'CV Sinar ATK Grosir Nusantara',
      costPrice: 1800,
      priceRetail: 3000,
      priceMember: 2800,
      priceGold: 2500,
      priceWholesale: 2200,
      wholesaleMinQty: 12,
      stock: 240,
      branchStocks: { [mainBranch.id]: 240 },
      minStock: 24,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prd_pensil_2b',
      sku: 'ATK-004',
      barcode: '4005401112020',
      name: 'Pensil 2B Faber-Castell Castell 9000',
      productType: 'atk',
      category: 'Alat Tulis & Pulpen',
      publisherBrand: 'Faber-Castell',
      authorVariant: '2B Ujian',
      shelfLocation: 'Etalase E2',
      unit: 'pcs',
      packUnit: 'lusin',
      packConversion: 12,
      distributorId: 'dist_atk_jaya',
      distributorName: 'CV Sinar ATK Grosir Nusantara',
      costPrice: 3600,
      priceRetail: 5500,
      priceMember: 5000,
      priceGold: 4700,
      priceWholesale: 4400,
      wholesaleMinQty: 12,
      stock: 150,
      branchStocks: { [mainBranch.id]: 150 },
      minStock: 24,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const p of demoProducts) {
    if (!db.products.some((x) => x.sku === p.sku)) db.products.push(p);
  }

  const demoMembers: Member[] = [
    {
      id: 'mbr_sman1',
      memberCode: 'MBR-001',
      name: 'SMAN 1 Harapan Bangsa (Koperasi)',
      tier: 'gold',
      phone: '022-5558812',
      email: 'koperasi@sman1.example.sch.id',
      address: 'Jl. Merdeka No. 10, Bandung',
      notes: 'Pembelian buku paket & ATK semesteran',
      points: 185,
      totalSpent: 1850000,
      transactionCount: 4,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'mbr_pelajar1',
      memberCode: 'MBR-002',
      name: 'Nadia Putri Rahayu',
      tier: 'silver',
      phone: '0812-3456-7890',
      email: 'nadia@example.com',
      address: 'Jl. Cihampelas No. 19, Bandung',
      notes: 'Member pelajar',
      points: 45,
      totalSpent: 450000,
      transactionCount: 3,
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const m of demoMembers) {
    if (!db.members.some((x) => x.memberCode === m.memberCode)) db.members.push(m);
  }

  db.store.seededDemo = true;
  db.store.updatedAt = now;
  recordAuditLog(db, user, 'system', 'Muat Data Contoh', 'Memuat katalog awal buku, ATK, distributor, dan member.');
  await persistDb(db);
  return buildBootstrapForUser(db, user);
}

// =========================================================================
// 2. PRODUCTS, IMPORT & STOCK
// =========================================================================
export interface ProductPayload {
  sku: string;
  barcode: string;
  name: string;
  productType?: ProductType;
  category: string;
  publisherBrand?: string;
  authorVariant?: string;
  shelfLocation?: string;
  unit: string;
  packUnit?: string;
  packConversion?: number;
  distributorId: string;
  distributorName?: string;
  costPrice: number;
  priceRetail: number;
  priceMember: number;
  priceGold: number;
  priceWholesale: number;
  wholesaleMinQty: number;
  stock: number;
  branchId?: string;
  minStock: number;
  active: boolean;
}

export async function saveProductApi(
  payload: ProductPayload,
  id?: string
): Promise<{ product: Product }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');

  const name = cleanStr(payload.name, 140);
  const skuSettings = resolveSkuSettings(db.store);
  let sku = cleanStr(payload.sku, 40).toUpperCase();
  if (!sku && !id && skuSettings.autoGenerate) {
    const resolvedType = resolveProductType({
      productType: payload.productType,
      category: payload.category,
      sku: '',
      unit: payload.unit,
    });
    sku = generateNextSku({
      products: db.products,
      categories: db.categories,
      mode: resolvedType,
      categoryName: payload.category,
      settings: skuSettings,
    }).toUpperCase();
  }
  if (name.length < 2) throw new Error('Nama barang minimal 2 karakter.');
  if (sku.length < 2) throw new Error('SKU barang wajib diisi.');

  const dupSku = db.products.find((p) => p.sku.toLowerCase() === sku.toLowerCase() && p.id !== id);
  if (dupSku) throw new Error(`SKU "${sku}" sudah digunakan oleh barang lain.`);

  const branch = resolveAuthorizedBranch(db, user, payload.branchId, false);
  const dist = payload.distributorId
    ? db.distributors.find((d) => d.id === payload.distributorId)
    : undefined;
  const now = new Date().toISOString();
  const canCost = hasPermission(db, user, 'inventory_cost');

  if (id) {
    const existing = db.products.find((p) => p.id === id);
    if (!existing) throw new Error('Barang tidak ditemukan.');
    const oldBranchStock = getBranchStock(db, existing, branch.id);
    const nextBranchStock = Math.max(0, Math.round(cleanNum(payload.stock, 0, 10_000_000)));

    existing.sku = sku;
    existing.barcode = cleanStr(payload.barcode, 60);
    existing.name = name;
    existing.productType = resolveProductType({
      productType: payload.productType,
      category: payload.category,
      sku,
      unit: payload.unit,
    });
    existing.category = cleanStr(payload.category, 80) || 'Umum';
    existing.publisherBrand = cleanStr(payload.publisherBrand, 100);
    existing.authorVariant = cleanStr(payload.authorVariant, 100);
    existing.shelfLocation = cleanStr(payload.shelfLocation, 60);
    existing.unit = cleanStr(payload.unit, 30) || 'pcs';
    existing.packUnit = cleanStr(payload.packUnit, 30);
    existing.packConversion = Math.max(1, Math.round(cleanNum(payload.packConversion, 1, 10000)));
    existing.distributorId = dist?.id || '';
    existing.distributorName = dist?.name || cleanStr(payload.distributorName, 100);
    if (canCost) existing.costPrice = cleanNum(payload.costPrice);
    existing.priceRetail = cleanNum(payload.priceRetail);
    existing.priceMember = cleanNum(payload.priceMember || payload.priceRetail);
    existing.priceGold = cleanNum(payload.priceGold || payload.priceMember || payload.priceRetail);
    existing.priceWholesale = cleanNum(
      payload.priceWholesale || payload.priceGold || payload.priceRetail
    );
    existing.wholesaleMinQty = Math.max(1, Math.round(cleanNum(payload.wholesaleMinQty, 1, 100000)));
    existing.minStock = Math.max(0, Math.round(cleanNum(payload.minStock, 0, 100000)));
    existing.active = payload.active !== false;
    setBranchStock(db, existing, branch.id, nextBranchStock);
    existing.updatedAt = now;

    if (nextBranchStock !== oldBranchStock) {
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: branch.id,
        branchName: branch.name,
        productId: existing.id,
        productName: existing.name,
        type: 'adjustment',
        quantityChange: nextBranchStock - oldBranchStock,
        stockBefore: oldBranchStock,
        stockAfter: nextBranchStock,
        reason: 'Perubahan stok dari edit master barang',
        referenceId: existing.sku,
        actorId: user.id,
        actorName: user.displayName,
        createdAt: now,
      });
    }

    await persistDb(db);
    return { product: canCost ? existing : { ...existing, costPrice: 0 } };
  }

  const initStock = Math.max(0, Math.round(cleanNum(payload.stock, 0, 10_000_000)));
  const created: Product = {
    id: genId('prd'),
    sku,
    barcode: cleanStr(payload.barcode, 60),
    name,
    productType: resolveProductType({
      productType: payload.productType,
      category: payload.category,
      sku,
      unit: payload.unit,
    }),
    category: cleanStr(payload.category, 80) || 'Umum',
    publisherBrand: cleanStr(payload.publisherBrand, 100),
    authorVariant: cleanStr(payload.authorVariant, 100),
    shelfLocation: cleanStr(payload.shelfLocation, 60),
    unit: cleanStr(payload.unit, 30) || 'pcs',
    packUnit: cleanStr(payload.packUnit, 30),
    packConversion: Math.max(1, Math.round(cleanNum(payload.packConversion, 1, 10000))),
    distributorId: dist?.id || '',
    distributorName: dist?.name || cleanStr(payload.distributorName, 100),
    costPrice: canCost ? cleanNum(payload.costPrice) : 0,
    priceRetail: cleanNum(payload.priceRetail),
    priceMember: cleanNum(payload.priceMember || payload.priceRetail),
    priceGold: cleanNum(payload.priceGold || payload.priceMember || payload.priceRetail),
    priceWholesale: cleanNum(payload.priceWholesale || payload.priceGold || payload.priceRetail),
    wholesaleMinQty: Math.max(1, Math.round(cleanNum(payload.wholesaleMinQty, 1, 100000))),
    stock: initStock,
    branchStocks: { [branch.id]: initStock },
    minStock: Math.max(0, Math.round(cleanNum(payload.minStock, 0, 100000))),
    active: payload.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.products.unshift(created);
  if (initStock > 0) {
    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: created.id,
      productName: created.name,
      type: 'restock',
      quantityChange: initStock,
      stockBefore: 0,
      stockAfter: initStock,
      reason: 'Stok awal produk baru',
      referenceId: created.sku,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }
  await persistDb(db);
  return { product: canCost ? created : { ...created, costPrice: 0 } };
}

export async function deleteProductApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  const idx = db.products.findIndex((p) => p.id === id);
  if (idx === -1) throw new Error('Barang tidak ditemukan.');
  const removed = db.products.splice(idx, 1)[0];
  recordAuditLog(db, user, 'inventory', 'Hapus Barang', `Menghapus produk ${removed.name} (${removed.sku})`, {
    targetId: removed.id,
  });
  await persistDb(db);
}

export async function bulkDeleteProductsApi(ids: string[]): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Barang`);
  const before = db.products.length;
  db.products = db.products.filter((p) => !idSet.has(p.id));
  const deletedCount = before - db.products.length;
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'inventory',
      'Hapus Massal Barang',
      `Menghapus ${deletedCount} barang dari katalog secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

export async function importExcelProductsApi(
  rows: ExcelProductRow[],
  branchId?: string
): Promise<{ createdCount: number; updatedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Tidak ada baris data Excel yang valid untuk diimpor.');
  }

  const branch = resolveAuthorizedBranch(db, user, branchId, true);
  const now = new Date().toISOString();
  const canCost = hasPermission(db, user, 'inventory_cost');
  let createdCount = 0;
  let updatedCount = 0;

  for (const row of rows) {
    const sku = cleanStr(row.sku, 40).toUpperCase();
    const name = cleanStr(row.name, 140);
    if (!sku || !name) continue;

    const existing = db.products.find((p) => p.sku.toLowerCase() === sku.toLowerCase());
    const dist = row.distributorName
      ? db.distributors.find((d) => d.name.toLowerCase() === row.distributorName.toLowerCase())
      : undefined;
    const stockVal = Math.max(0, Math.round(cleanNum(row.stock, 0, 10_000_000)));

    if (existing) {
      const before = getBranchStock(db, existing, branch.id);
      existing.name = name;
      existing.barcode = cleanStr(row.barcode, 60) || existing.barcode;
      existing.category = cleanStr(row.category, 80) || existing.category;
      existing.productType = resolveProductType({
        productType: (row as ExcelProductRow & { productType?: ProductType }).productType,
        category: existing.category,
        sku: existing.sku,
        unit: row.unit || existing.unit,
      });
      existing.publisherBrand = cleanStr(row.publisherBrand, 100) || existing.publisherBrand;
      existing.authorVariant = cleanStr(row.authorVariant, 100) || existing.authorVariant;
      existing.shelfLocation = cleanStr(row.shelfLocation, 60) || existing.shelfLocation;
      existing.unit = cleanStr(row.unit, 30) || existing.unit;
      if (row.packUnit) existing.packUnit = cleanStr(row.packUnit, 30);
      if (row.packConversion && row.packConversion > 1) {
        existing.packConversion = Math.round(row.packConversion);
      }
      if (dist) {
        existing.distributorId = dist.id;
        existing.distributorName = dist.name;
      }
      if (canCost && row.costPrice > 0) existing.costPrice = cleanNum(row.costPrice);
      if (row.priceRetail > 0) existing.priceRetail = cleanNum(row.priceRetail);
      if (row.priceMember > 0) existing.priceMember = cleanNum(row.priceMember);
      if (row.priceGold > 0) existing.priceGold = cleanNum(row.priceGold);
      if (row.priceWholesale > 0) existing.priceWholesale = cleanNum(row.priceWholesale);
      if (row.wholesaleMinQty > 0) existing.wholesaleMinQty = Math.round(row.wholesaleMinQty);
      existing.minStock = Math.max(0, Math.round(cleanNum(row.minStock, 0, 100000)));
      setBranchStock(db, existing, branch.id, stockVal);
      existing.updatedAt = now;
      if (stockVal !== before) {
        db.stockLogs.unshift({
          id: genId('slg'),
          branchId: branch.id,
          branchName: branch.name,
          productId: existing.id,
          productName: existing.name,
          type: 'import',
          quantityChange: stockVal - before,
          stockBefore: before,
          stockAfter: stockVal,
          reason: 'Pembaruan stok via Import Excel',
          referenceId: 'IMPORT',
          actorId: user.id,
          actorName: user.displayName,
          createdAt: now,
        });
      }
      updatedCount++;
    } else {
      const created: Product = {
        id: genId('prd'),
        sku,
        barcode: cleanStr(row.barcode, 60),
        name,
        productType: resolveProductType({
          productType: (row as ExcelProductRow & { productType?: ProductType }).productType,
          category: row.category || 'Umum',
          sku,
          unit: row.unit || 'pcs',
        }),
        category: cleanStr(row.category, 80) || 'Umum',
        publisherBrand: cleanStr(row.publisherBrand, 100),
        authorVariant: cleanStr(row.authorVariant, 100),
        shelfLocation: cleanStr(row.shelfLocation, 60),
        unit: cleanStr(row.unit, 30) || 'pcs',
        packUnit: cleanStr(row.packUnit, 30),
        packConversion: Math.max(1, Math.round(cleanNum(row.packConversion, 1, 10000))),
        distributorId: dist?.id || '',
        distributorName: dist?.name || cleanStr(row.distributorName, 100),
        costPrice: canCost ? cleanNum(row.costPrice) : 0,
        priceRetail: cleanNum(row.priceRetail),
        priceMember: cleanNum(row.priceMember || row.priceRetail),
        priceGold: cleanNum(row.priceGold || row.priceMember || row.priceRetail),
        priceWholesale: cleanNum(row.priceWholesale || row.priceGold || row.priceRetail),
        wholesaleMinQty: Math.max(1, Math.round(cleanNum(row.wholesaleMinQty, 1, 100000))),
        stock: stockVal,
        branchStocks: { [branch.id]: stockVal },
        minStock: Math.max(0, Math.round(cleanNum(row.minStock, 0, 100000))),
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      db.products.unshift(created);
      if (stockVal > 0) {
        db.stockLogs.unshift({
          id: genId('slg'),
          branchId: branch.id,
          branchName: branch.name,
          productId: created.id,
          productName: created.name,
          type: 'import',
          quantityChange: stockVal,
          stockBefore: 0,
          stockAfter: stockVal,
          reason: 'Import Excel barang baru',
          referenceId: 'IMPORT',
          actorId: user.id,
          actorName: user.displayName,
          createdAt: now,
        });
      }
      createdCount++;
    }
  }

  recordAuditLog(
    db,
    user,
    'inventory',
    'Import Excel Barang',
    `Import Excel ke ${branch.name}: ${createdCount} baru, ${updatedCount} diperbarui`,
    { branch }
  );
  await persistDb(db);
  return { createdCount, updatedCount };
}

export async function adjustProductStockApi(
  productId: string,
  payload: { type: 'restock' | 'adjustment'; quantityChange: number; reason: string; branchId?: string }
): Promise<{ product: Product }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  const product = db.products.find((p) => p.id === productId);
  if (!product) throw new Error('Produk tidak ditemukan.');

  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  const delta = Math.round(Number(payload.quantityChange) || 0);
  if (delta === 0) throw new Error('Jumlah perubahan stok tidak boleh 0.');

  const before = getBranchStock(db, product, branch.id);
  const after = Math.max(0, before + delta);
  const now = new Date().toISOString();

  setBranchStock(db, product, branch.id, after);
  product.updatedAt = now;

  db.stockLogs.unshift({
    id: genId('slg'),
    branchId: branch.id,
    branchName: branch.name,
    productId: product.id,
    productName: product.name,
    type: payload.type === 'restock' ? 'restock' : 'adjustment',
    quantityChange: after - before,
    stockBefore: before,
    stockAfter: after,
    reason: cleanStr(payload.reason, 200) || (payload.type === 'restock' ? 'Restok manual' : 'Penyesuaian stok'),
    referenceId: product.sku,
    actorId: user.id,
    actorName: user.displayName,
    createdAt: now,
  });

  await persistDb(db);
  return { product };
}

export async function transferBranchStockApi(payload: {
  productId: string;
  fromBranchId: string;
  toBranchId: string;
  qty: number;
  notes?: string;
}): Promise<{ product: Product; referenceId: string }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  if (payload.fromBranchId === payload.toBranchId) {
    throw new Error('Cabang asal dan tujuan tidak boleh sama.');
  }
  const product = db.products.find((p) => p.id === payload.productId);
  if (!product) throw new Error('Barang tidak ditemukan.');

  const fromBranch = resolveAuthorizedBranch(db, user, payload.fromBranchId, true);
  const toBranch = db.branches.find((b) => b.id === payload.toBranchId && b.active);
  if (!toBranch) throw new Error('Cabang tujuan tidak ditemukan atau tidak aktif.');

  const qty = Math.round(cleanNum(payload.qty, 1, 1_000_000));
  const fromBefore = getBranchStock(db, product, fromBranch.id);
  if (fromBefore < qty) {
    throw new Error(`Stok di ${fromBranch.name} hanya ${fromBefore}, tidak cukup untuk transfer ${qty}.`);
  }
  const toBefore = getBranchStock(db, product, toBranch.id);
  const now = new Date().toISOString();
  const refId = genInvoiceNumber('TRF');

  setBranchStock(db, product, fromBranch.id, fromBefore - qty);
  setBranchStock(db, product, toBranch.id, toBefore + qty);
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
      stockAfter: toBefore + qty,
      reason: `Transfer masuk dari ${fromBranch.name}${payload.notes ? ` (${cleanStr(payload.notes, 100)})` : ''}`,
      referenceId: refId,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    },
    {
      id: genId('slg'),
      branchId: fromBranch.id,
      branchName: fromBranch.name,
      productId: product.id,
      productName: product.name,
      type: 'transfer_out',
      quantityChange: -qty,
      stockBefore: fromBefore,
      stockAfter: fromBefore - qty,
      reason: `Transfer keluar ke ${toBranch.name}${payload.notes ? ` (${cleanStr(payload.notes, 100)})` : ''}`,
      referenceId: refId,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    }
  );

  recordAuditLog(
    db,
    user,
    'inventory',
    'Transfer Stok Cabang',
    `${refId}: ${qty} ${product.unit} ${product.name} (${fromBranch.name} -> ${toBranch.name})`,
    { targetId: product.id, branch: fromBranch }
  );
  await persistDb(db);
  return { product, referenceId: refId };
}

// =========================================================================
// 3. MASTER DATA: BRANCHES, DISTRIBUTORS, CATEGORIES, UNITS, MEMBERS
// =========================================================================
export interface BranchPayload {
  code: string;
  name: string;
  address: string;
  phone: string;
  notes: string;
  active: boolean;
}

export async function saveBranchApi(
  payload: BranchPayload,
  id?: string
): Promise<{ branch: BranchRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'branches_manage');
  const code = cleanStr(payload.code, 20).toUpperCase();
  const name = cleanStr(payload.name, 100);
  if (!code || !name) throw new Error('Kode dan nama cabang wajib diisi.');
  const now = new Date().toISOString();

  if (id) {
    const b = db.branches.find((x) => x.id === id);
    if (!b) throw new Error('Cabang tidak ditemukan.');
    b.code = code;
    b.name = name;
    b.address = cleanStr(payload.address, 250);
    b.phone = cleanStr(payload.phone, 40);
    b.notes = cleanStr(payload.notes, 200);
    if (!b.isMain) b.active = payload.active !== false;
    b.updatedAt = now;
    await persistDb(db);
    return { branch: b };
  }

  const branch: BranchRecord = {
    id: genId('br'),
    code,
    name,
    address: cleanStr(payload.address, 250),
    phone: cleanStr(payload.phone, 40),
    notes: cleanStr(payload.notes, 200),
    isMain: false,
    active: payload.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.branches.push(branch);
  await persistDb(db);
  return { branch };
}

export async function deleteBranchApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'branches_manage');
  const b = db.branches.find((x) => x.id === id);
  if (!b) throw new Error('Cabang tidak ditemukan.');
  if (b.isMain) throw new Error('Cabang utama tidak dapat dihapus.');
  db.branches = db.branches.filter((x) => x.id !== id);
  await persistDb(db);
}

export async function bulkDeleteBranchesApi(ids: string[]): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'branches_manage');
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Cabang`);
  const before = db.branches.length;
  db.branches = db.branches.filter((b) => b.isMain || !idSet.has(b.id));
  const deletedCount = before - db.branches.length;
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'system',
      'Hapus Massal Cabang',
      `Menghapus ${deletedCount} cabang secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

export interface DistributorPayload {
  code: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  supplyCategory: string;
  paymentTerms: string;
  notes: string;
  active: boolean;
}

export async function saveDistributorApi(
  payload: DistributorPayload,
  id?: string
): Promise<{ distributor: Distributor }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'distributors_manage');
  const name = cleanStr(payload.name, 120);
  if (!name) throw new Error('Nama distributor wajib diisi.');
  const now = new Date().toISOString();

  if (id) {
    const d = db.distributors.find((x) => x.id === id);
    if (!d) throw new Error('Distributor tidak ditemukan.');
    d.code = cleanStr(payload.code, 30).toUpperCase() || d.code;
    d.name = name;
    d.contactPerson = cleanStr(payload.contactPerson, 100);
    d.phone = cleanStr(payload.phone, 40);
    d.email = cleanStr(payload.email, 120);
    d.address = cleanStr(payload.address, 250);
    d.supplyCategory = cleanStr(payload.supplyCategory, 100);
    d.paymentTerms = cleanStr(payload.paymentTerms, 80);
    d.notes = cleanStr(payload.notes, 250);
    d.active = payload.active !== false;
    d.updatedAt = now;
    await persistDb(db);
    return { distributor: d };
  }

  const distributor: Distributor = {
    id: genId('dist'),
    code:
      cleanStr(payload.code, 30).toUpperCase() ||
      `SUP-${String(db.distributors.length + 1).padStart(3, '0')}`,
    name,
    contactPerson: cleanStr(payload.contactPerson, 100),
    phone: cleanStr(payload.phone, 40),
    email: cleanStr(payload.email, 120),
    address: cleanStr(payload.address, 250),
    supplyCategory: cleanStr(payload.supplyCategory, 100),
    paymentTerms: cleanStr(payload.paymentTerms, 80),
    notes: cleanStr(payload.notes, 250),
    active: payload.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.distributors.unshift(distributor);
  await persistDb(db);
  return { distributor };
}

export async function deleteDistributorApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'distributors_manage');
  db.distributors = db.distributors.filter((d) => d.id !== id);
  await persistDb(db);
}

export async function bulkDeleteDistributorsApi(ids: string[]): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'distributors_manage');
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Distributor`);
  const before = db.distributors.length;
  db.distributors = db.distributors.filter((d) => !idSet.has(d.id));
  const deletedCount = before - db.distributors.length;
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'inventory',
      'Hapus Massal Distributor',
      `Menghapus ${deletedCount} distributor secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

export interface CategoryPayload {
  code: string;
  name: string;
  description: string;
  active: boolean;
}

export async function saveCategoryApi(
  payload: CategoryPayload,
  id?: string
): Promise<{ category: CategoryRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  const name = cleanStr(payload.name, 80);
  if (!name) throw new Error('Nama kategori wajib diisi.');
  const now = new Date().toISOString();

  if (id) {
    const c = db.categories.find((x) => x.id === id);
    if (!c) throw new Error('Kategori tidak ditemukan.');
    const oldName = c.name;
    c.code = cleanStr(payload.code, 30).toUpperCase() || c.code;
    c.name = name;
    c.description = cleanStr(payload.description, 200);
    c.active = payload.active !== false;
    c.updatedAt = now;
    if (oldName !== name) {
      db.products.forEach((p) => {
        if (p.category === oldName) p.category = name;
      });
    }
    await persistDb(db);
    return { category: c };
  }

  const category: CategoryRecord = {
    id: genId('cat'),
    code:
      cleanStr(payload.code, 30).toUpperCase() ||
      `KAT-${String(db.categories.length + 1).padStart(3, '0')}`,
    name,
    description: cleanStr(payload.description, 200),
    active: payload.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.categories.push(category);
  await persistDb(db);
  return { category };
}

export async function deleteCategoryApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  db.categories = db.categories.filter((c) => c.id !== id);
  await persistDb(db);
}

export async function bulkDeleteCategoriesApi(ids: string[]): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Kategori`);
  const before = db.categories.length;
  db.categories = db.categories.filter((c) => !idSet.has(c.id));
  const deletedCount = before - db.categories.length;
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'inventory',
      'Hapus Massal Kategori',
      `Menghapus ${deletedCount} kategori barang secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

export interface UnitPayload {
  code: string;
  name: string;
  conversionNote: string;
  active: boolean;
}

export async function saveUnitApi(
  payload: UnitPayload,
  id?: string
): Promise<{ unit: UnitRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  const name = cleanStr(payload.name, 40);
  if (!name) throw new Error('Nama satuan wajib diisi.');
  const now = new Date().toISOString();

  if (id) {
    const u = db.units.find((x) => x.id === id);
    if (!u) throw new Error('Satuan tidak ditemukan.');
    u.code = cleanStr(payload.code, 20).toUpperCase() || u.code;
    u.name = name;
    u.conversionNote = cleanStr(payload.conversionNote, 160);
    u.active = payload.active !== false;
    u.updatedAt = now;
    await persistDb(db);
    return { unit: u };
  }

  const unit: UnitRecord = {
    id: genId('unt'),
    code: cleanStr(payload.code, 20).toUpperCase() || name.slice(0, 4).toUpperCase(),
    name,
    conversionNote: cleanStr(payload.conversionNote, 160),
    active: payload.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.units.push(unit);
  await persistDb(db);
  return { unit };
}

export async function deleteUnitApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  db.units = db.units.filter((u) => u.id !== id);
  await persistDb(db);
}

export async function bulkDeleteUnitsApi(ids: string[]): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_manage');
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Satuan`);
  const before = db.units.length;
  db.units = db.units.filter((u) => !idSet.has(u.id));
  const deletedCount = before - db.units.length;
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'inventory',
      'Hapus Massal Satuan',
      `Menghapus ${deletedCount} satuan barang secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

export interface MemberPayload {
  memberCode: string;
  name: string;
  tier: MemberTier;
  points?: number;
  phone: string;
  email: string;
  address: string;
  notes: string;
}

export async function saveMemberApi(
  payload: MemberPayload,
  id?: string
): Promise<{ member: Member }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'members_manage');
  const name = cleanStr(payload.name, 120);
  if (!name) throw new Error('Nama pelanggan/member wajib diisi.');
  const now = new Date().toISOString();

  if (id) {
    const m = db.members.find((x) => x.id === id);
    if (!m) throw new Error('Member tidak ditemukan.');
    m.memberCode = cleanStr(payload.memberCode, 30).toUpperCase() || m.memberCode;
    m.name = name;
    m.tier = payload.tier;
    if (typeof payload.points === 'number') m.points = Math.max(0, Math.round(payload.points));
    m.phone = cleanStr(payload.phone, 40);
    m.email = cleanStr(payload.email, 120);
    m.address = cleanStr(payload.address, 250);
    m.notes = cleanStr(payload.notes, 250);
    m.updatedAt = now;
    await persistDb(db);
    return { member: m };
  }

  const member: Member = {
    id: genId('mbr'),
    memberCode:
      cleanStr(payload.memberCode, 30).toUpperCase() ||
      `MBR-${String(db.members.length + 1).padStart(3, '0')}`,
    name,
    tier: payload.tier || 'regular',
    phone: cleanStr(payload.phone, 40),
    email: cleanStr(payload.email, 120),
    address: cleanStr(payload.address, 250),
    notes: cleanStr(payload.notes, 250),
    points: Math.max(0, Math.round(cleanNum(payload.points, 0, 10_000_000))),
    totalSpent: 0,
    transactionCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  db.members.unshift(member);
  await persistDb(db);
  return { member };
}

export async function deleteMemberApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'members_manage');
  db.members = db.members.filter((m) => m.id !== id);
  await persistDb(db);
}

export async function bulkDeleteMembersApi(ids: string[]): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'members_manage');
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Pelanggan`);
  const before = db.members.length;
  db.members = db.members.filter((m) => !idSet.has(m.id));
  const deletedCount = before - db.members.length;
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'users',
      'Hapus Massal Member',
      `Menghapus ${deletedCount} member secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

// =========================================================================
// 4. PURCHASES & STOCK OPNAME
// =========================================================================
export async function createDistributorPurchaseApi(payload: {
  branchId?: string;
  distributorId: string;
  invoiceNumber: string;
  updateCostPrice: boolean;
  paymentMethod?: PurchasePaymentMethod;
  dueDate?: string;
  discountAmount?: number;
  notes: string;
  items: Array<{ productId: string; qty: number; unitCost: number }>;
}): Promise<{ purchase: DistributorPurchase }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  const distributor = db.distributors.find((d) => d.id === payload.distributorId);
  if (!distributor) throw new Error('Distributor tidak ditemukan.');
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('Tambahkan minimal 1 item barang pembelian.');
  }

  const now = new Date().toISOString();
  const invoiceNumber = cleanStr(payload.invoiceNumber, 60) || genInvoiceNumber('PO');
  const items: DistributorPurchaseItem[] = [];

  for (const row of payload.items) {
    const prod = db.products.find((p) => p.id === row.productId);
    if (!prod) continue;
    const qty = Math.max(1, Math.round(cleanNum(row.qty, 1, 1_000_000)));
    const unitCost = cleanNum(row.unitCost);
    const before = getBranchStock(db, prod, branch.id);
    const after = before + qty;
    setBranchStock(db, prod, branch.id, after);
    if (payload.updateCostPrice && unitCost > 0) prod.costPrice = unitCost;
    prod.updatedAt = now;

    items.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      unit: prod.unit,
      qty,
      unitCost,
      lineTotal: Math.round(qty * unitCost),
    });

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'restock',
      quantityChange: qty,
      stockBefore: before,
      stockAfter: after,
      reason: `Pembelian dari ${distributor.name} (${invoiceNumber})`,
      referenceId: invoiceNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }

  if (items.length === 0) throw new Error('Tidak ada item valid pada faktur pembelian.');
  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const discountAmount = Math.min(subtotal, cleanNum(payload.discountAmount));
  const totalAmount = Math.max(0, subtotal - discountAmount);
  const paymentMethod: PurchasePaymentMethod = payload.paymentMethod || 'cash';
  const paymentStatus = paymentMethod === 'credit' ? 'unpaid' : 'paid';

  const purchase: DistributorPurchase = {
    id: genId('po'),
    invoiceNumber,
    branchId: branch.id,
    branchName: branch.name,
    distributorId: distributor.id,
    distributorName: distributor.name,
    items,
    subtotal,
    discountAmount,
    totalAmount,
    paymentMethod,
    paymentStatus,
    dueDate: cleanStr(payload.dueDate, 30) || undefined,
    paidAt: paymentStatus === 'paid' ? now : undefined,
    notes: cleanStr(payload.notes, 240),
    actorId: user.id,
    actorName: user.displayName,
    createdAt: now,
  };

  db.purchases.unshift(purchase);
  recordAuditLog(
    db,
    user,
    'inventory',
    'Pembelian Distributor',
    `${invoiceNumber} dari ${distributor.name} (Rp ${totalAmount.toLocaleString('id-ID')})`,
    { targetId: purchase.id, branch }
  );
  await persistDb(db);
  return { purchase };
}

export async function markPurchasePaidApi(
  purchaseId: string
): Promise<{ purchase: DistributorPurchase }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  const po = db.purchases.find((p) => p.id === purchaseId);
  if (!po) throw new Error('Faktur pembelian tidak ditemukan.');
  po.paymentStatus = 'paid';
  po.paidAt = new Date().toISOString();
  await persistDb(db);
  return { purchase: po };
}

export async function updateDistributorPurchaseApi(
  purchaseId: string,
  payload: {
    branchId?: string;
    distributorId: string;
    invoiceNumber: string;
    updateCostPrice: boolean;
    paymentMethod?: PurchasePaymentMethod;
    dueDate?: string;
    discountAmount?: number;
    notes: string;
    items: Array<{ productId: string; qty: number; unitCost: number }>;
  }
): Promise<{ purchase: DistributorPurchase }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  const existing = db.purchases.find((p) => p.id === purchaseId);
  if (!existing) throw new Error('Faktur pembelian tidak ditemukan.');

  const prevBranch = db.branches.find((b) => b.id === existing.branchId) || getMainBranch(db);
  const nextBranch = resolveAuthorizedBranch(db, user, payload.branchId || existing.branchId, true);
  const distributor = db.distributors.find((d) => d.id === payload.distributorId);
  if (!distributor) throw new Error('Distributor tidak ditemukan.');
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('Tambahkan minimal 1 item barang pembelian.');
  }

  const now = new Date().toISOString();
  const invoiceNumber = cleanStr(payload.invoiceNumber, 60) || existing.invoiceNumber;

  const newItems: DistributorPurchaseItem[] = [];
  for (const row of payload.items) {
    const prod = db.products.find((p) => p.id === row.productId);
    if (!prod) continue;
    const qty = Math.max(1, Math.round(cleanNum(row.qty, 1, 1_000_000)));
    const unitCost = cleanNum(row.unitCost);
    newItems.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      unit: prod.unit,
      qty,
      unitCost,
      lineTotal: Math.round(qty * unitCost),
    });
  }

  if (newItems.length === 0) throw new Error('Tidak ada item valid pada faktur pembelian.');

  // Compute exact stock delta per (branchId, productId)
  const makeKey = (branchId: string, productId: string) => `${branchId}::${productId}`;
  const oldQtyMap = new Map<string, { branchId: string; productId: string; qty: number }>();
  for (const it of existing.items) {
    const k = makeKey(prevBranch.id, it.productId);
    const cur = oldQtyMap.get(k);
    if (cur) cur.qty += it.qty;
    else oldQtyMap.set(k, { branchId: prevBranch.id, productId: it.productId, qty: it.qty });
  }

  const newQtyMap = new Map<string, { branchId: string; productId: string; qty: number }>();
  for (const it of newItems) {
    const k = makeKey(nextBranch.id, it.productId);
    const cur = newQtyMap.get(k);
    if (cur) cur.qty += it.qty;
    else newQtyMap.set(k, { branchId: nextBranch.id, productId: it.productId, qty: it.qty });
  }

  const allKeys = new Set<string>([...oldQtyMap.keys(), ...newQtyMap.keys()]);
  for (const key of allKeys) {
    const oldEntry = oldQtyMap.get(key);
    const newEntry = newQtyMap.get(key);
    const branchId = newEntry?.branchId || oldEntry?.branchId || nextBranch.id;
    const productId = newEntry?.productId || oldEntry?.productId || '';
    const delta = (newEntry?.qty || 0) - (oldEntry?.qty || 0);
    if (delta === 0) continue;

    const prod = db.products.find((p) => p.id === productId);
    if (!prod) continue;
    const targetBranch = db.branches.find((b) => b.id === branchId) || nextBranch;
    const before = getBranchStock(db, prod, targetBranch.id);
    const after = Math.max(0, before + delta);
    setBranchStock(db, prod, targetBranch.id, after);
    prod.updatedAt = now;

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: targetBranch.id,
      branchName: targetBranch.name,
      productId: prod.id,
      productName: prod.name,
      type: delta > 0 ? 'restock' : 'adjustment',
      quantityChange: after - before,
      stockBefore: before,
      stockAfter: after,
      reason:
        delta > 0
          ? `Edit pembelian (tambah stok) — ${distributor.name} (${invoiceNumber})`
          : `Edit pembelian (kurangi/ganti item) — ${distributor.name} (${invoiceNumber})`,
      referenceId: invoiceNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }

  // Optionally update HPP for items in the edited purchase
  if (payload.updateCostPrice) {
    for (const item of newItems) {
      if (item.unitCost > 0) {
        const prod = db.products.find((p) => p.id === item.productId);
        if (prod) {
          prod.costPrice = item.unitCost;
          prod.updatedAt = now;
        }
      }
    }
  }

  const subtotal = newItems.reduce((s, i) => s + i.lineTotal, 0);
  const discountAmount = Math.min(subtotal, cleanNum(payload.discountAmount));
  const totalAmount = Math.max(0, subtotal - discountAmount);
  const paymentMethod: PurchasePaymentMethod = payload.paymentMethod || existing.paymentMethod || 'cash';
  let paymentStatus: 'paid' | 'unpaid' = existing.paymentStatus || 'paid';
  if (paymentMethod !== 'credit') {
    paymentStatus = 'paid';
  } else if (existing.paymentMethod !== 'credit') {
    paymentStatus = 'unpaid';
  }

  existing.invoiceNumber = invoiceNumber;
  existing.branchId = nextBranch.id;
  existing.branchName = nextBranch.name;
  existing.distributorId = distributor.id;
  existing.distributorName = distributor.name;
  existing.items = newItems;
  existing.subtotal = subtotal;
  existing.discountAmount = discountAmount;
  existing.totalAmount = totalAmount;
  existing.paymentMethod = paymentMethod;
  existing.paymentStatus = paymentStatus;
  existing.dueDate = paymentMethod === 'credit' ? cleanStr(payload.dueDate, 30) || undefined : undefined;
  existing.paidAt = paymentStatus === 'paid' ? existing.paidAt || now : undefined;
  existing.notes = cleanStr(payload.notes, 240);

  recordAuditLog(
    db,
    user,
    'inventory',
    'Edit Pembelian Distributor',
    `Mengubah faktur ${invoiceNumber} dari ${distributor.name} (Rp ${totalAmount.toLocaleString('id-ID')})`,
    { targetId: existing.id, branch: nextBranch }
  );
  await persistDb(db);
  return { purchase: existing };
}

function reversePurchaseStock(
  db: PosDatabase,
  user: StoredUser,
  po: DistributorPurchase,
  reasonPrefix: string
): void {
  const branch = db.branches.find((b) => b.id === po.branchId) || getMainBranch(db);
  const now = new Date().toISOString();
  for (const item of po.items) {
    const prod = db.products.find((p) => p.id === item.productId);
    if (!prod || item.qty <= 0) continue;
    const before = getBranchStock(db, prod, branch.id);
    const after = Math.max(0, before - item.qty);
    setBranchStock(db, prod, branch.id, after);
    prod.updatedAt = now;

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'adjustment',
      quantityChange: after - before,
      stockBefore: before,
      stockAfter: after,
      reason: `${reasonPrefix} ${po.invoiceNumber} (${po.distributorName})`,
      referenceId: po.invoiceNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }
}

export async function deleteDistributorPurchaseApi(purchaseId: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  const po = db.purchases.find((p) => p.id === purchaseId);
  if (!po) throw new Error('Faktur pembelian tidak ditemukan.');

  reversePurchaseStock(db, user, po, 'Hapus faktur pembelian');
  db.purchases = db.purchases.filter((p) => p.id !== purchaseId);

  const branch = db.branches.find((b) => b.id === po.branchId) || getMainBranch(db);
  recordAuditLog(
    db,
    user,
    'inventory',
    'Hapus Pembelian Distributor',
    `Menghapus faktur ${po.invoiceNumber} (${po.distributorName}) & mengurangi stok masuk terkait`,
    { targetId: po.id, branch }
  );
  await persistDb(db);
}

export async function bulkDeleteDistributorPurchasesApi(
  purchaseIds: string[]
): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  const idSet = new Set(purchaseIds);
  if (idSet.size === 0) return { deletedCount: 0 };

  const targets = db.purchases.filter((p) => idSet.has(p.id));
  for (const po of targets) {
    reversePurchaseStock(db, user, po, 'Hapus massal pembelian');
  }

  db.purchases = db.purchases.filter((p) => !idSet.has(p.id));

  if (targets.length > 0) {
    recordAuditLog(
      db,
      user,
      'inventory',
      'Hapus Massal Pembelian',
      `Menghapus ${targets.length} faktur pembelian & mengoreksi stok cabang`,
      { branch: getMainBranch(db) }
    );
    await persistDb(db);
  }
  return { deletedCount: targets.length };
}

export interface BulkImportPurchaseInvoiceInput {
  branchId?: string;
  distributorId?: string;
  distributorName?: string;
  invoiceNumber?: string;
  purchaseDate?: string;
  paymentMethod?: PurchasePaymentMethod;
  dueDate?: string;
  discountAmount?: number;
  notes?: string;
  updateCostPrice?: boolean;
  items: Array<{ productId: string; qty: number; unitCost: number }>;
}

export async function bulkImportDistributorPurchasesApi(
  invoices: BulkImportPurchaseInvoiceInput[]
): Promise<{
  createdCount: number;
  totalItemsCount: number;
  totalBaseUnits: number;
  createdDistributors: number;
}> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  if (!Array.isArray(invoices) || invoices.length === 0) {
    throw new Error('Tidak ada faktur pembelian yang dipilih untuk diimpor.');
  }

  let createdCount = 0;
  let totalItemsCount = 0;
  let totalBaseUnits = 0;
  let createdDistributors = 0;
  const now = new Date().toISOString();

  for (let idx = 0; idx < invoices.length; idx += 1) {
    const rawInv = invoices[idx];
    const branch = resolveAuthorizedBranch(db, user, rawInv.branchId, true);

    let distributor = rawInv.distributorId
      ? db.distributors.find((d) => d.id === rawInv.distributorId)
      : undefined;

    if (!distributor && rawInv.distributorName?.trim()) {
      const targetNorm = rawInv.distributorName.trim().toLowerCase();
      distributor = db.distributors.find(
        (d) => d.name.toLowerCase() === targetNorm || d.code.toLowerCase() === targetNorm
      );
      if (!distributor) {
        const cleanName = cleanStr(rawInv.distributorName, 120);
        const autoCode = `DIST-${String(db.distributors.length + 1).padStart(3, '0')}`;
        const newDist: Distributor = {
          id: genId('dist'),
          code: autoCode,
          name: cleanName,
          contactPerson: '-',
          phone: '-',
          email: '',
          address: '-',
          supplyCategory: 'ATK & Umum',
          paymentTerms: 'Tunai / COD',
          notes: 'Dibuat otomatis saat impor pembelian Excel',
          active: true,
          createdAt: now,
          updatedAt: now,
        };
        db.distributors.unshift(newDist);
        distributor = newDist;
        createdDistributors += 1;
      }
    }

    if (!distributor) {
      throw new Error(`Faktur baris #${idx + 1} belum memiliki Distributor yang valid.`);
    }

    const items: DistributorPurchaseItem[] = [];
    const invoiceNumber =
      cleanStr(rawInv.invoiceNumber || '', 60) || `${genInvoiceNumber('PO')}-${idx + 1}`;
    const createdAtIso =
      rawInv.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(rawInv.purchaseDate)
        ? `${rawInv.purchaseDate}T09:00:00.000Z`
        : now;

    for (const row of rawInv.items || []) {
      const prod = db.products.find((p) => p.id === row.productId);
      if (!prod) continue;
      const qty = Math.max(1, Math.round(cleanNum(row.qty, 1, 1_000_000)));
      const unitCost = cleanNum(row.unitCost);
      const before = getBranchStock(db, prod, branch.id);
      const after = before + qty;
      setBranchStock(db, prod, branch.id, after);
      if (rawInv.updateCostPrice && unitCost > 0) prod.costPrice = unitCost;
      prod.updatedAt = now;

      items.push({
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        unit: prod.unit,
        qty,
        unitCost,
        lineTotal: Math.round(qty * unitCost),
      });

      totalItemsCount += 1;
      totalBaseUnits += qty;

      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: branch.id,
        branchName: branch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'restock',
        quantityChange: qty,
        stockBefore: before,
        stockAfter: after,
        reason: `Impor Excel pembelian dari ${distributor.name} (${invoiceNumber})`,
        referenceId: invoiceNumber,
        actorId: user.id,
        actorName: user.displayName,
        createdAt: now,
      });
    }

    if (items.length === 0) continue;

    const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
    const discountAmount = Math.min(subtotal, cleanNum(rawInv.discountAmount));
    const totalAmount = Math.max(0, subtotal - discountAmount);
    const paymentMethod: PurchasePaymentMethod = rawInv.paymentMethod || 'cash';
    const paymentStatus = paymentMethod === 'credit' ? 'unpaid' : 'paid';

    const purchase: DistributorPurchase = {
      id: genId('po'),
      invoiceNumber,
      branchId: branch.id,
      branchName: branch.name,
      distributorId: distributor.id,
      distributorName: distributor.name,
      items,
      subtotal,
      discountAmount,
      totalAmount,
      paymentMethod,
      paymentStatus,
      dueDate: paymentMethod === 'credit' ? cleanStr(rawInv.dueDate || '', 30) || undefined : undefined,
      paidAt: paymentStatus === 'paid' ? createdAtIso : undefined,
      notes: cleanStr(rawInv.notes || '', 240),
      actorId: user.id,
      actorName: user.displayName,
      createdAt: createdAtIso,
    };

    db.purchases.unshift(purchase);
    createdCount += 1;
  }

  if (createdCount === 0) {
    throw new Error('Tidak ada baris barang yang cocok dengan Master Data untuk diimpor.');
  }

  recordAuditLog(
    db,
    user,
    'inventory',
    'Impor Excel Pembelian',
    `Mengimpor ${createdCount} faktur pembelian (${totalItemsCount} item, +${totalBaseUnits} unit masuk stok)`,
    { branch: getMainBranch(db) }
  );
  await persistDb(db);
  return { createdCount, totalItemsCount, totalBaseUnits, createdDistributors };
}

export async function createStockOpnameApi(payload: {
  branchId?: string;
  opnameNumber?: string;
  location: string;
  categoryFilter: string;
  notes: string;
  items: Array<{ productId: string; physicalStock: number; note?: string }>;
}): Promise<{ opname: StockOpnameRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'stock_adjust');
  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('Pilih minimal 1 produk untuk stok opname.');
  }

  const now = new Date().toISOString();
  const opnameNumber = cleanStr(payload.opnameNumber, 60) || genInvoiceNumber('OPN');
  const items: StockOpnameItem[] = [];
  let matchedCount = 0;
  let surplusCount = 0;
  let shortageCount = 0;
  let totalDiffQty = 0;
  let totalDiffValue = 0;

  for (const row of payload.items) {
    const prod = db.products.find((p) => p.id === row.productId);
    if (!prod) continue;
    const systemStock = getBranchStock(db, prod, branch.id);
    const physicalStock = Math.max(0, Math.round(cleanNum(row.physicalStock, 0, 10_000_000)));
    const diffQty = physicalStock - systemStock;
    const diffValue = Math.round(diffQty * prod.costPrice);

    if (diffQty === 0) matchedCount++;
    else if (diffQty > 0) surplusCount++;
    else shortageCount++;

    totalDiffQty += diffQty;
    totalDiffValue += diffValue;

    if (diffQty !== 0) {
      setBranchStock(db, prod, branch.id, physicalStock);
      prod.updatedAt = now;
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: branch.id,
        branchName: branch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'adjustment',
        quantityChange: diffQty,
        stockBefore: systemStock,
        stockAfter: physicalStock,
        reason: `Stok Opname ${opnameNumber}${row.note ? ` — ${cleanStr(row.note, 80)}` : ''}`,
        referenceId: opnameNumber,
        actorId: user.id,
        actorName: user.displayName,
        createdAt: now,
      });
    }

    items.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      category: prod.category,
      unit: prod.unit,
      systemStock,
      physicalStock,
      diffQty,
      costPrice: prod.costPrice,
      diffValue,
      note: cleanStr(row.note, 140),
    });
  }

  const opname: StockOpnameRecord = {
    id: genId('opn'),
    opnameNumber,
    branchId: branch.id,
    branchName: branch.name,
    location: cleanStr(payload.location, 100) || 'Semua Rak',
    categoryFilter: cleanStr(payload.categoryFilter, 80) || 'Semua Kategori',
    notes: cleanStr(payload.notes, 240),
    items,
    totalChecked: items.length,
    matchedCount,
    surplusCount,
    shortageCount,
    totalDiffQty,
    totalDiffValue,
    actorId: user.id,
    actorName: user.displayName,
    createdAt: now,
  };

  db.stockOpnames.unshift(opname);
  recordAuditLog(
    db,
    user,
    'inventory',
    'Stok Opname',
    `${opnameNumber} (${items.length} SKU diperiksa, selisih ${totalDiffQty} unit)`,
    { targetId: opname.id, branch }
  );
  await persistDb(db);
  return { opname };
}

// =========================================================================
// 5. POS CHECKOUT, VOID & EDIT TRANSACTION
// =========================================================================
export async function checkoutTransactionApi(payload: {
  branchId?: string;
  items: Array<{ productId: string; qty: number }>;
  memberId: string;
  priceMode: PriceMode;
  extraDiscount: number;
  applyPpn: boolean;
  paymentMethod: PaymentMethod;
  amountPaid: number;
  dueDate?: string;
  dpPaymentMethod?: Exclude<PaymentMethod, 'credit'>;
  bundleIds?: string[];
  notes: string;
}): Promise<{
  transaction: TransactionRecord;
  upgradedTier: MemberTier | null;
  pointsEarned: number;
}> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'pos_checkout');
  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('Keranjang belanja masih kosong.');
  }

  const member = payload.memberId
    ? db.members.find((m) => m.id === payload.memberId)
    : undefined;
  const memberTier: TransactionMemberTier = member ? member.tier : 'walkin';
  const canDiscount = hasPermission(db, user, 'pos_discount');
  const priceMode: PriceMode = canDiscount ? payload.priceMode || 'auto' : 'auto';

  const now = new Date().toISOString();
  const invoiceNumber = genInvoiceNumber('INV');
  const txItems: TransactionItemRecord[] = [];
  let retailSum = 0;
  let subtotal = 0;
  let totalCost = 0;

  // Validate stock first
  for (const row of payload.items) {
    const prod = db.products.find((p) => p.id === row.productId);
    if (!prod || !prod.active) throw new Error('Salah satu produk tidak ditemukan atau nonaktif.');
    const qty = Math.max(1, Math.round(cleanNum(row.qty, 1, 100000)));
    const avail = getBranchStock(db, prod, branch.id);
    if (avail < qty) {
      throw new Error(`Stok "${prod.name}" di ${branch.name} tersisa ${avail} ${prod.unit}.`);
    }
  }

  for (const row of payload.items) {
    const prod = db.products.find((p) => p.id === row.productId)!;
    const qty = Math.max(1, Math.round(cleanNum(row.qty, 1, 100000)));
    const { unitPrice, appliedTier, retailPrice } = resolveItemPrice(prod, qty, memberTier, priceMode);
    const lineTotal = Math.round(unitPrice * qty);
    retailSum += Math.round(retailPrice * qty);
    subtotal += lineTotal;
    totalCost += Math.round(prod.costPrice * qty);

    const before = getBranchStock(db, prod, branch.id);
    const after = Math.max(0, before - qty);
    setBranchStock(db, prod, branch.id, after);
    prod.updatedAt = now;

    txItems.push({
      id: genId('txi'),
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      category: prod.category,
      productType: resolveProductType(prod),
      unit: prod.unit,
      qty,
      unitPrice,
      costPrice: prod.costPrice,
      appliedTier,
      lineTotal,
    });

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'sale',
      quantityChange: -qty,
      stockBefore: before,
      stockAfter: after,
      reason: `Penjualan ${invoiceNumber}`,
      referenceId: invoiceNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }

  // Bundle savings calculation
  let bundleDiscount = 0;
  const bundleNames: string[] = [];
  if (Array.isArray(payload.bundleIds) && payload.bundleIds.length > 0) {
    for (const bid of payload.bundleIds) {
      const b = db.bundles.find((x) => x.id === bid && x.active);
      if (b && b.normalTotal > b.bundlePrice) {
        bundleDiscount += Math.round(b.normalTotal - b.bundlePrice);
        bundleNames.push(b.name);
      }
    }
  }

  const tierSavings = Math.max(0, retailSum - subtotal);
  const extraDiscount = canDiscount ? Math.min(subtotal, cleanNum(payload.extraDiscount)) : 0;
  const totalDiscount = tierSavings + extraDiscount;
  const taxableBase = Math.max(0, subtotal - extraDiscount - bundleDiscount);
  const taxRate = payload.applyPpn ? db.store.taxRate : 0;
  const taxAmount = payload.applyPpn ? Math.round((taxableBase * taxRate) / 100) : 0;
  const grandTotal = Math.max(0, taxableBase + taxAmount);
  const grossProfit = grandTotal - taxAmount - totalCost;

  const paymentMethod: PaymentMethod = payload.paymentMethod || 'cash';
  const amountPaid = cleanNum(payload.amountPaid);

  let paymentStatus: TransactionPaymentStatus = 'paid';
  let remainingBalance = 0;
  let changeAmount = 0;
  const receivablePayments: ReceivablePaymentRecord[] = [];

  if (paymentMethod === 'credit') {
    const dp = Math.min(grandTotal, amountPaid);
    remainingBalance = Math.max(0, grandTotal - dp);
    paymentStatus = remainingBalance === 0 ? 'paid' : dp > 0 ? 'partial' : 'unpaid';
    if (dp > 0) {
      receivablePayments.push({
        id: genId('rcp'),
        receiptNumber: genInvoiceNumber('DP'),
        amount: dp,
        paymentMethod: payload.dpPaymentMethod || 'cash',
        paidAt: now,
        actorId: user.id,
        actorName: user.displayName,
        note: 'Uang Muka / DP saat checkout',
      });
    }
  } else {
    if (paymentMethod === 'cash' && amountPaid < grandTotal) {
      throw new Error('Nominal uang diterima kurang dari total tagihan.');
    }
    changeAmount = Math.max(0, amountPaid - grandTotal);
  }

  const transaction: TransactionRecord = {
    id: genId('trx'),
    invoiceNumber,
    branchId: branch.id,
    branchName: branch.name,
    branchAddress: branch.address || db.store.address,
    branchPhone: branch.phone || db.store.phone,
    cashierId: user.id,
    cashierName: user.displayName,
    memberId: member?.id || '',
    memberName: member?.name || 'Pembeli Umum',
    memberTier,
    priceMode,
    itemCount: txItems.reduce((s, i) => s + i.qty, 0),
    itemsSummary: txItems.map((i) => `${i.productName} x${i.qty}`).join(', ').slice(0, 240),
    items: txItems,
    subtotal,
    discountAmount: totalDiscount,
    bundleDiscount,
    bundleNames,
    isPpn: Boolean(payload.applyPpn),
    taxRate,
    taxAmount,
    grandTotal,
    totalCost,
    grossProfit,
    paymentMethod,
    paymentStatus,
    dueDate: cleanStr(payload.dueDate, 30) || undefined,
    remainingBalance,
    receivablePayments,
    amountPaid: paymentMethod === 'credit' ? Math.min(grandTotal, amountPaid) : Math.max(grandTotal, amountPaid),
    changeAmount,
    status: 'completed',
    notes: cleanStr(payload.notes, 240),
    createdAt: now,
    updatedAt: now,
  };

  db.transactions.unshift(transaction);

  let upgradedTier: MemberTier | null = null;
  let pointsEarned = 0;
  if (member) {
    const oldTier = member.tier;
    member.totalSpent += grandTotal;
    member.transactionCount += 1;
    pointsEarned =
      db.store.pointsPerAmount > 0 ? Math.floor(grandTotal / db.store.pointsPerAmount) : 0;
    member.points += pointsEarned;
    const computed = computeTier(member.totalSpent, db.store);
    const rank: Record<MemberTier, number> = { regular: 0, silver: 1, gold: 2, platinum: 3 };
    if (rank[computed] > rank[oldTier]) {
      member.tier = computed;
      upgradedTier = computed;
    }
    member.updatedAt = now;
  }

  recordAuditLog(
    db,
    user,
    'pos',
    'Checkout Penjualan',
    `${invoiceNumber} — Rp ${grandTotal.toLocaleString('id-ID')} (${paymentMethod.toUpperCase()})`,
    { targetId: transaction.id, branch }
  );
  await persistDb(db);
  return { transaction, upgradedTier, pointsEarned };
}

export async function voidTransactionApi(
  transactionId: string,
  reason: string
): Promise<{ transaction: TransactionRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'transactions_void');
  const tx = db.transactions.find((t) => t.id === transactionId);
  if (!tx) throw new Error('Transaksi tidak ditemukan.');
  if (tx.status === 'voided') throw new Error('Transaksi ini sudah dibatalkan sebelumnya.');

  const now = new Date().toISOString();
  const branchId = tx.branchId || getMainBranch(db).id;
  for (const item of tx.items) {
    const prod = db.products.find((p) => p.id === item.productId);
    if (!prod) continue;
    const before = getBranchStock(db, prod, branchId);
    const after = before + item.qty;
    setBranchStock(db, prod, branchId, after);
    prod.updatedAt = now;
    db.stockLogs.unshift({
      id: genId('slg'),
      branchId,
      branchName: tx.branchName || getMainBranch(db).name,
      productId: prod.id,
      productName: prod.name,
      type: 'void_return',
      quantityChange: item.qty,
      stockBefore: before,
      stockAfter: after,
      reason: `Void nota ${tx.invoiceNumber}: ${cleanStr(reason, 120) || 'Dibatalkan'}`,
      referenceId: tx.invoiceNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }

  tx.status = 'voided';
  tx.notes = `${tx.notes ? `${tx.notes} | ` : ''}VOID: ${cleanStr(reason, 140) || 'Dibatalkan'}`;
  tx.updatedAt = now;

  recordAuditLog(db, user, 'sales', 'Void Transaksi', `Membatalkan ${tx.invoiceNumber}: ${reason}`, {
    targetId: tx.id,
    branch: { id: tx.branchId, name: tx.branchName },
  });
  await persistDb(db);
  return { transaction: tx };
}

export async function updateTransactionApi(
  transactionId: string,
  payload: {
    items: Array<{ productId: string; qty: number; unitPrice?: number }>;
    memberId: string;
    priceMode: PriceMode;
    extraDiscount: number;
    applyPpn: boolean;
    paymentMethod: PaymentMethod;
    amountPaid: number;
    notes: string;
    editReason: string;
  }
): Promise<{ transaction: TransactionRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'transactions_edit');
  const tx = db.transactions.find((t) => t.id === transactionId);
  if (!tx) throw new Error('Transaksi tidak ditemukan.');
  if (tx.status === 'voided') throw new Error('Transaksi yang sudah di-void tidak dapat diubah.');

  const now = new Date().toISOString();
  const branchId = tx.branchId || getMainBranch(db).id;

  // Return previous stock first
  for (const oldItem of tx.items) {
    const prod = db.products.find((p) => p.id === oldItem.productId);
    if (prod) {
      setBranchStock(db, prod, branchId, getBranchStock(db, prod, branchId) + oldItem.qty);
    }
  }

  const member = payload.memberId ? db.members.find((m) => m.id === payload.memberId) : undefined;
  const memberTier: TransactionMemberTier = member ? member.tier : 'walkin';

  const nextItems: TransactionItemRecord[] = [];
  let subtotal = 0;
  let totalCost = 0;

  for (const row of payload.items) {
    const prod = db.products.find((p) => p.id === row.productId);
    if (!prod) continue;
    const qty = Math.max(1, Math.round(cleanNum(row.qty, 1, 100000)));
    const resolved = resolveItemPrice(prod, qty, memberTier, payload.priceMode || 'auto');
    const unitPrice =
      typeof row.unitPrice === 'number' && row.unitPrice >= 0 ? row.unitPrice : resolved.unitPrice;
    const lineTotal = Math.round(unitPrice * qty);
    subtotal += lineTotal;
    totalCost += Math.round(prod.costPrice * qty);
    setBranchStock(db, prod, branchId, Math.max(0, getBranchStock(db, prod, branchId) - qty));
    prod.updatedAt = now;

    nextItems.push({
      id: genId('txi'),
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      category: prod.category,
      productType: resolveProductType(prod),
      unit: prod.unit,
      qty,
      unitPrice,
      costPrice: prod.costPrice,
      appliedTier: resolved.appliedTier,
      lineTotal,
    });
  }

  const extraDiscount = Math.min(subtotal, cleanNum(payload.extraDiscount));
  const taxableBase = Math.max(0, subtotal - extraDiscount);
  const taxRate = payload.applyPpn ? db.store.taxRate : 0;
  const taxAmount = payload.applyPpn ? Math.round((taxableBase * taxRate) / 100) : 0;
  const grandTotal = Math.max(0, taxableBase + taxAmount);

  tx.memberId = member?.id || '';
  tx.memberName = member?.name || 'Pembeli Umum';
  tx.memberTier = memberTier;
  tx.priceMode = payload.priceMode || 'auto';
  tx.items = nextItems;
  tx.itemCount = nextItems.reduce((s, i) => s + i.qty, 0);
  tx.itemsSummary = nextItems.map((i) => `${i.productName} x${i.qty}`).join(', ').slice(0, 240);
  tx.subtotal = subtotal;
  tx.discountAmount = extraDiscount;
  tx.isPpn = Boolean(payload.applyPpn);
  tx.taxRate = taxRate;
  tx.taxAmount = taxAmount;
  tx.grandTotal = grandTotal;
  tx.totalCost = totalCost;
  tx.grossProfit = grandTotal - taxAmount - totalCost;
  tx.paymentMethod = payload.paymentMethod;
  tx.amountPaid = cleanNum(payload.amountPaid);
  tx.changeAmount =
    payload.paymentMethod === 'credit' ? 0 : Math.max(0, tx.amountPaid - grandTotal);
  tx.notes = cleanStr(payload.notes, 240);
  tx.editedAt = now;
  tx.editedBy = user.displayName;
  tx.updatedAt = now;

  recordAuditLog(
    db,
    user,
    'sales',
    'Edit Transaksi',
    `Mengubah ${tx.invoiceNumber}: ${cleanStr(payload.editReason, 120) || 'Revisi nota'}`,
    { targetId: tx.id, branch: { id: tx.branchId, name: tx.branchName } }
  );
  await persistDb(db);
  return { transaction: tx };
}

// =========================================================================
// 6. STORE SETTINGS, RECEIPT, LABEL TEMPLATES, PERMISSIONS & USERS
// =========================================================================
export async function updateStoreSettingsApi(payload: {
  name: string;
  tagline?: string;
  address: string;
  phone: string;
  taxRate: number;
  silverThreshold: number;
  goldThreshold: number;
  platinumThreshold: number;
  pointsPerAmount: number;
}): Promise<{ store: StoreConfig }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'users_manage');
  db.store = {
    ...db.store,
    name: cleanStr(payload.name, 120) || db.store.name,
    tagline: payload.tagline !== undefined ? cleanStr(payload.tagline, 80) : db.store.tagline,
    address: cleanStr(payload.address, 250),
    phone: cleanStr(payload.phone, 40),
    taxRate: cleanNum(payload.taxRate, 0, 50),
    silverThreshold: cleanNum(payload.silverThreshold),
    goldThreshold: cleanNum(payload.goldThreshold),
    platinumThreshold: cleanNum(payload.platinumThreshold),
    pointsPerAmount: cleanNum(payload.pointsPerAmount, 100, 10_000_000),
    updatedAt: new Date().toISOString(),
  };
  await persistDb(db);
  return { store: db.store };
}

export async function updateReceiptSettingsApi(
  payload: ReceiptSettings & { storeName?: string; storeAddress?: string; storePhone?: string }
): Promise<{ store: StoreConfig }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'receipt_settings');
  if (payload.storeName) db.store.name = cleanStr(payload.storeName, 120);
  if (payload.storeAddress !== undefined) db.store.address = cleanStr(payload.storeAddress, 250);
  if (payload.storePhone !== undefined) db.store.phone = cleanStr(payload.storePhone, 40);
  db.store.receipt = {
    paperWidth: payload.paperWidth === '80mm' ? '80mm' : '58mm',
    headerSubtitle: cleanStr(payload.headerSubtitle, 160),
    footerMessage: cleanStr(payload.footerMessage, 240),
    promoMessage: cleanStr(payload.promoMessage, 240),
    showCashier: Boolean(payload.showCashier),
    showMember: Boolean(payload.showMember),
    showSku: Boolean(payload.showSku),
    showPriceTier: Boolean(payload.showPriceTier),
    showSavings: Boolean(payload.showSavings),
    showTax: Boolean(payload.showTax),
    autoCut: Boolean(payload.autoCut),
    copies: Math.max(1, Math.min(3, Math.round(Number(payload.copies) || 1))),
  };
  db.store.updatedAt = new Date().toISOString();
  await persistDb(db);
  return { store: db.store };
}

export async function updateLabelTemplatesApi(payload: {
  labelTemplates: LabelTemplate[];
  activeLabelTemplateId: string;
}): Promise<{ store: StoreConfig }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'inventory_view');
  db.store.labelTemplates = Array.isArray(payload.labelTemplates) ? payload.labelTemplates : [];
  db.store.activeLabelTemplateId = cleanStr(payload.activeLabelTemplateId, 80);
  db.store.updatedAt = new Date().toISOString();
  await persistDb(db);
  return { store: db.store };
}

export async function updateSkuSettingsApi(payload: SkuSettings): Promise<{ store: StoreConfig }> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'inventory_manage') && !hasPermission(db, user, 'users_manage')) {
    throw new Error('Anda tidak memiliki izin untuk mengubah pengaturan kode SKU.');
  }
  db.store.skuSettings = normalizeSkuSettings(payload);
  db.store.updatedAt = new Date().toISOString();
  await persistDb(db);
  return { store: db.store };
}

export async function updateRolePermissionsApi(
  permissions: RolePermissionsMap
): Promise<{ store: StoreConfig }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'users_manage');
  db.store.permissions = {
    owner: createDefaultPermissions().owner,
    manager: { ...db.store.permissions.manager, ...(permissions.manager || {}) },
    cashier: { ...db.store.permissions.cashier, ...(permissions.cashier || {}) },
    warehouse: { ...db.store.permissions.warehouse, ...(permissions.warehouse || {}) },
  };
  db.store.updatedAt = new Date().toISOString();
  await persistDb(db);
  return { store: db.store };
}

export async function saveUserAccountApi(
  payload: {
    username: string;
    displayName: string;
    role: UserRole;
    branchId?: string;
    active: boolean;
    password?: string;
  },
  id?: string
): Promise<{ user: AuthUser }> {
  const { db, user: actor } = await requireActiveContext(false);
  assertPerm(db, actor, 'users_manage');

  const username = cleanStr(payload.username, 40)
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '');
  const displayName = cleanStr(payload.displayName, 100);
  if (username.length < 3) throw new Error('Username minimal 3 karakter.');
  if (displayName.length < 2) throw new Error('Nama lengkap wajib diisi.');

  const dup = db.users.find((u) => u.username.toLowerCase() === username && u.id !== id);
  if (dup) throw new Error(`Username "${username}" sudah terdaftar.`);

  const branch =
    payload.role !== 'owner' && payload.branchId
      ? db.branches.find((b) => b.id === payload.branchId)
      : undefined;
  const now = new Date().toISOString();
  let targetUser: StoredUser;

  if (id) {
    const existing = db.users.find((u) => u.id === id);
    if (!existing) throw new Error('Akun pengguna tidak ditemukan.');
    existing.username = username;
    existing.displayName = displayName;
    existing.role = payload.role;
    existing.branchId = branch?.id || '';
    existing.branchName = branch?.name || 'Semua Cabang';
    existing.active = payload.active !== false;
    existing.updatedAt = now;
    if (!isSupabaseClientConfigured() && payload.password && payload.password.length >= 6) {
      existing.localPasswordHash = await sha256Hex(`${username}:${payload.password}`);
    }
    targetUser = existing;
  } else {
    if (!payload.password || payload.password.length < 6) {
      throw new Error('Kata sandi akun baru minimal 6 karakter.');
    }
    targetUser = {
      id: genId('usr'),
      username,
      displayName,
      role: payload.role,
      branchId: branch?.id || '',
      branchName: branch?.name || 'Semua Cabang',
      active: payload.active !== false,
      localPasswordHash: !isSupabaseClientConfigured()
        ? await sha256Hex(`${username}:${payload.password}`)
        : undefined,
      createdAt: now,
      updatedAt: now,
    };
    db.users.push(targetUser);
  }

  recordAuditLog(
    db,
    actor,
    'users',
    id ? 'Ubah Akun Pengguna' : 'Tambah Akun Pengguna',
    `${displayName} (@${username}, peran: ${payload.role})`,
    { targetId: targetUser.id }
  );
  await persistDb(db);

  // Hash & store staff password securely inside PostgreSQL via bcrypt RPC
  if (isSupabaseClientConfigured() && payload.password && payload.password.trim().length > 0) {
    await setUserPasswordViaRpc(targetUser.id, payload.password, activeStaffToken);
  }

  return { user: sanitizeUser(db, targetUser) };
}

export async function deleteUserAccountApi(id: string): Promise<void> {
  const { db, user: actor } = await requireActiveContext(false);
  assertPerm(db, actor, 'users_manage');
  if (id === actor.id) throw new Error('Anda tidak dapat menghapus akun Anda sendiri.');
  const target = db.users.find((u) => u.id === id);
  if (!target) throw new Error('Pengguna tidak ditemukan.');
  db.users = db.users.filter((u) => u.id !== id);
  recordAuditLog(db, actor, 'users', 'Hapus Akun Pengguna', `Menghapus akun @${target.username}`);
  await persistDb(db);
}

// =========================================================================
// 7. SHIFTS & CASH MOVEMENTS
// =========================================================================
export async function openShiftApi(payload: {
  branchId?: string;
  openingCash: number;
  openingNotes: string;
}): Promise<{ shift: CashierShiftRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'pos_checkout');
  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);

  const alreadyOpen = db.shifts.find(
    (s) => s.status === 'open' && s.cashierId === user.id && s.branchId === branch.id
  );
  if (alreadyOpen) {
    throw new Error(`Anda masih memiliki shift terbuka (${alreadyOpen.shiftNumber}).`);
  }

  const now = new Date().toISOString();
  const openingCash = cleanNum(payload.openingCash);
  const shift: CashierShiftRecord = {
    id: genId('shf'),
    shiftNumber: genInvoiceNumber('SHF'),
    branchId: branch.id,
    branchName: branch.name,
    cashierId: user.id,
    cashierName: user.displayName,
    status: 'open',
    openingCash,
    expectedCash: openingCash,
    actualCash: null,
    variance: null,
    cashSalesTotal: 0,
    nonCashSalesTotal: 0,
    receivableCashTotal: 0,
    cashRefundTotal: 0,
    drawerCashInTotal: 0,
    drawerExpenseTotal: 0,
    nonDrawerExpenseTotal: 0,
    qrisSalesTotal: 0,
    transferSalesTotal: 0,
    cardSalesTotal: 0,
    creditSalesTotal: 0,
    grossSalesTotal: 0,
    discountTotal: 0,
    taxTotal: 0,
    transactionCount: 0,
    openingNotes: cleanStr(payload.openingNotes, 200),
    closingNotes: '',
    openedAt: now,
  };

  db.shifts.unshift(shift);
  recordAuditLog(db, user, 'shift', 'Buka Shift Kasir', `${shift.shiftNumber} — Modal awal Rp ${openingCash.toLocaleString('id-ID')}`, {
    targetId: shift.id,
    branch,
  });
  await persistDb(db);
  return { shift };
}

export async function closeShiftApi(
  shiftId: string,
  payload: { actualCash: number; closingNotes: string }
): Promise<{ shift: CashierShiftRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'pos_checkout');
  const shift = db.shifts.find((s) => s.id === shiftId);
  if (!shift) throw new Error('Data shift tidak ditemukan.');
  if (shift.status === 'closed') throw new Error('Shift ini sudah ditutup.');

  const now = new Date().toISOString();
  const totals = computeShiftTotals(db, shift, now);
  const actualCash = cleanNum(payload.actualCash);
  Object.assign(shift, totals, {
    status: 'closed' as const,
    actualCash,
    variance: Math.round(actualCash - totals.expectedCash),
    closingNotes: cleanStr(payload.closingNotes, 240),
    closedAt: now,
  });

  recordAuditLog(
    db,
    user,
    'shift',
    'Tutup Shift Kasir',
    `${shift.shiftNumber} — Aktual Rp ${actualCash.toLocaleString('id-ID')} (Selisih Rp ${(shift.variance || 0).toLocaleString('id-ID')})`,
    { targetId: shift.id, branch: { id: shift.branchId, name: shift.branchName } }
  );
  await persistDb(db);
  return { shift };
}

export async function createCashMovementApi(payload: {
  branchId?: string;
  shiftId?: string;
  type: CashMovementType;
  source: CashMovementSource;
  category: CashMovementCategory;
  amount: number;
  description: string;
  recipient?: string;
}): Promise<{ movement: CashMovementRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'pos_checkout');
  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  const amount = cleanNum(payload.amount, 1, 1_000_000_000);
  const description = cleanStr(payload.description, 200);
  if (amount <= 0) throw new Error('Nominal mutasi kas harus lebih dari Rp 0.');
  if (description.length < 2) throw new Error('Keterangan mutasi/pengeluaran wajib diisi.');

  const shift = payload.shiftId
    ? db.shifts.find((s) => s.id === payload.shiftId)
    : db.shifts.find((s) => s.status === 'open' && s.cashierId === user.id && s.branchId === branch.id);

  const movement: CashMovementRecord = {
    id: genId('cmv'),
    shiftId: shift?.id,
    shiftNumber: shift?.shiftNumber,
    branchId: branch.id,
    branchName: branch.name,
    type: payload.type === 'cash_in' ? 'cash_in' : 'expense',
    source: payload.source || 'drawer',
    category: payload.category || 'operasional',
    amount,
    description,
    recipient: cleanStr(payload.recipient, 100) || undefined,
    actorId: user.id,
    actorName: user.displayName,
    createdAt: new Date().toISOString(),
  };

  db.cashMovements.unshift(movement);
  recordAuditLog(
    db,
    user,
    'shift',
    movement.type === 'cash_in' ? 'Catat Kas Masuk' : 'Catat Pengeluaran Kas',
    `${description} — Rp ${amount.toLocaleString('id-ID')} (${movement.source})`,
    { targetId: movement.id, branch }
  );
  await persistDb(db);
  return { movement };
}

export async function deleteCashMovementApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'pos_checkout');
  db.cashMovements = db.cashMovements.filter((cm) => cm.id !== id);
  await persistDb(db);
}

// =========================================================================
// 8. B2B RECEIVABLES, RETURNS & BUNDLES
// =========================================================================
export async function payReceivableApi(
  transactionId: string,
  payload: {
    amount: number;
    paymentMethod: Exclude<PaymentMethod, 'credit'>;
    note: string;
  }
): Promise<{ transaction: TransactionRecord; payment: ReceivablePaymentRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'receivables_manage');
  const tx = db.transactions.find((t) => t.id === transactionId);
  if (!tx) throw new Error('Transaksi piutang tidak ditemukan.');

  const currentRemaining =
    typeof tx.remainingBalance === 'number'
      ? tx.remainingBalance
      : Math.max(0, tx.grandTotal - tx.amountPaid);
  const amount = Math.min(currentRemaining, cleanNum(payload.amount, 1, 1_000_000_000));
  if (amount <= 0) throw new Error('Nominal cicilan tidak valid atau piutang sudah lunas.');

  const now = new Date().toISOString();
  const payment: ReceivablePaymentRecord = {
    id: genId('rcp'),
    receiptNumber: genInvoiceNumber('BYR'),
    amount,
    paymentMethod: payload.paymentMethod || 'cash',
    paidAt: now,
    actorId: user.id,
    actorName: user.displayName,
    note: cleanStr(payload.note, 200),
  };

  tx.receivablePayments = [...(tx.receivablePayments || []), payment];
  tx.amountPaid += amount;
  tx.remainingBalance = Math.max(0, currentRemaining - amount);
  tx.paymentStatus = tx.remainingBalance === 0 ? 'paid' : 'partial';
  tx.updatedAt = now;

  recordAuditLog(
    db,
    user,
    'receivable',
    'Pembayaran Piutang',
    `${tx.invoiceNumber}: diterima Rp ${amount.toLocaleString('id-ID')} (${payment.paymentMethod})`,
    { targetId: tx.id, branch: { id: tx.branchId, name: tx.branchName } }
  );
  await persistDb(db);
  return { transaction: tx, payment };
}

export async function createSalesReturnApi(payload: {
  transactionId: string;
  returnType: SalesReturnType;
  refundMethod: SalesRefundMethod;
  items: Array<{ productId: string; qty: number; condition: SalesReturnCondition }>;
  exchangeItems?: Array<{ productId: string; qty: number }>;
  reason: string;
}): Promise<{ salesReturn: SalesReturnRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'returns_manage');
  const tx = db.transactions.find((t) => t.id === payload.transactionId);
  if (!tx) throw new Error('Nota transaksi asal tidak ditemukan.');

  const now = new Date().toISOString();
  const branchId = tx.branchId || getMainBranch(db).id;
  const branchName = tx.branchName || getMainBranch(db).name;
  const returnNumber = genInvoiceNumber('RET');

  const returnItems: SalesReturnItem[] = [];
  for (const r of payload.items) {
    const orig = tx.items.find((i) => i.productId === r.productId);
    if (!orig) continue;
    const qty = Math.min(orig.qty, Math.max(1, Math.round(cleanNum(r.qty, 1, 100000))));
    const prod = db.products.find((p) => p.id === orig.productId);
    if (prod && r.condition === 'good') {
      const before = getBranchStock(db, prod, branchId);
      setBranchStock(db, prod, branchId, before + qty);
      prod.updatedAt = now;
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId,
        branchName,
        productId: prod.id,
        productName: prod.name,
        type: 'sales_return',
        quantityChange: qty,
        stockBefore: before,
        stockAfter: before + qty,
        reason: `Retur pelanggan ${returnNumber} (layak jual)`,
        referenceId: returnNumber,
        actorId: user.id,
        actorName: user.displayName,
        createdAt: now,
      });
    }
    returnItems.push({
      productId: orig.productId,
      sku: orig.sku,
      productName: orig.productName,
      unit: orig.unit,
      qty,
      unitPrice: orig.unitPrice,
      lineTotal: Math.round(orig.unitPrice * qty),
      condition: r.condition || 'good',
    });
  }

  const exchangeItems: SalesExchangeItem[] = [];
  if (payload.returnType === 'exchange' && Array.isArray(payload.exchangeItems)) {
    for (const ex of payload.exchangeItems) {
      const prod = db.products.find((p) => p.id === ex.productId);
      if (!prod) continue;
      const qty = Math.max(1, Math.round(cleanNum(ex.qty, 1, 100000)));
      const before = getBranchStock(db, prod, branchId);
      setBranchStock(db, prod, branchId, Math.max(0, before - qty));
      prod.updatedAt = now;
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId,
        branchName,
        productId: prod.id,
        productName: prod.name,
        type: 'sale',
        quantityChange: -qty,
        stockBefore: before,
        stockAfter: Math.max(0, before - qty),
        reason: `Barang pengganti tukar ${returnNumber}`,
        referenceId: returnNumber,
        actorId: user.id,
        actorName: user.displayName,
        createdAt: now,
      });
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
  }

  const returnTotal = returnItems.reduce((s, i) => s + i.lineTotal, 0);
  const exchangeTotal = exchangeItems.reduce((s, i) => s + i.lineTotal, 0);
  const netRefund = returnTotal - exchangeTotal;

  const salesReturn: SalesReturnRecord = {
    id: genId('sret'),
    returnNumber,
    branchId,
    branchName,
    transactionId: tx.id,
    invoiceNumber: tx.invoiceNumber,
    memberName: tx.memberName,
    returnType: payload.returnType,
    refundMethod: payload.refundMethod,
    items: returnItems,
    exchangeItems,
    returnTotal,
    exchangeTotal,
    netRefund,
    reason: cleanStr(payload.reason, 200),
    actorId: user.id,
    actorName: user.displayName,
    createdAt: now,
  };

  db.salesReturns.unshift(salesReturn);
  recordAuditLog(db, user, 'return', 'Retur Penjualan', `${returnNumber} untuk ${tx.invoiceNumber}`, {
    targetId: salesReturn.id,
    branch: { id: branchId, name: branchName },
  });
  await persistDb(db);
  return { salesReturn };
}

export async function createDistributorReturnApi(payload: {
  branchId?: string;
  distributorId: string;
  purchaseInvoice: string;
  settlement: DistributorReturnSettlement;
  notes: string;
  items: Array<{
    productId: string;
    qty: number;
    unitCost?: number;
    condition: DistributorReturnCondition;
  }>;
}): Promise<{ distributorReturn: DistributorReturnRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'returns_manage');
  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  const distributor = db.distributors.find((d) => d.id === payload.distributorId);
  if (!distributor) throw new Error('Distributor tidak ditemukan.');

  const now = new Date().toISOString();
  const returnNumber = genInvoiceNumber('RTD');
  const items: DistributorReturnItem[] = [];

  for (const r of payload.items) {
    const prod = db.products.find((p) => p.id === r.productId);
    if (!prod) continue;
    const qty = Math.max(1, Math.round(cleanNum(r.qty, 1, 100000)));
    const unitCost = typeof r.unitCost === 'number' ? cleanNum(r.unitCost) : prod.costPrice;
    const before = getBranchStock(db, prod, branch.id);
    const after = Math.max(0, before - qty);
    setBranchStock(db, prod, branch.id, after);
    prod.updatedAt = now;

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'distributor_return',
      quantityChange: -qty,
      stockBefore: before,
      stockAfter: after,
      reason: `Retur ke ${distributor.name} (${returnNumber})`,
      referenceId: returnNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });

    items.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      unit: prod.unit,
      qty,
      unitCost,
      lineTotal: Math.round(qty * unitCost),
      condition: r.condition || 'damaged',
    });
  }

  const totalAmount = items.reduce((s, i) => s + i.lineTotal, 0);
  const distributorReturn: DistributorReturnRecord = {
    id: genId('dret'),
    returnNumber,
    branchId: branch.id,
    branchName: branch.name,
    distributorId: distributor.id,
    distributorName: distributor.name,
    purchaseInvoice: cleanStr(payload.purchaseInvoice, 60),
    items,
    totalAmount,
    settlement: payload.settlement,
    notes: cleanStr(payload.notes, 200),
    actorId: user.id,
    actorName: user.displayName,
    createdAt: now,
  };

  db.distributorReturns.unshift(distributorReturn);
  recordAuditLog(db, user, 'return', 'Retur ke Distributor', `${returnNumber} ke ${distributor.name}`, {
    targetId: distributorReturn.id,
    branch,
  });
  await persistDb(db);
  return { distributorReturn };
}

export interface BundlePayload {
  code: string;
  barcode: string;
  name: string;
  description: string;
  category: BundleCategory;
  items: Array<{ productId: string; qty: number }>;
  bundlePrice: number;
  startDate?: string;
  endDate?: string;
  active: boolean;
}

export async function saveBundleApi(
  payload: BundlePayload,
  id?: string
): Promise<{ bundle: BundlePromoRecord }> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'bundles_manage');
  const name = cleanStr(payload.name, 120);
  if (name.length < 2) throw new Error('Nama paket bundling minimal 2 karakter.');

  const resolvedItems: BundleItemRecord[] = [];
  let normalTotal = 0;
  for (const row of payload.items || []) {
    const prod = db.products.find((p) => p.id === row.productId);
    if (!prod) continue;
    const qty = Math.max(1, Math.round(cleanNum(row.qty, 1, 1000)));
    normalTotal += Math.round(prod.priceRetail * qty);
    resolvedItems.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      unit: prod.unit,
      qty,
    });
  }
  if (resolvedItems.length === 0) throw new Error('Pilih minimal 1 item isi paket bundling.');

  const now = new Date().toISOString();
  if (id) {
    const existing = db.bundles.find((b) => b.id === id);
    if (!existing) throw new Error('Paket bundling tidak ditemukan.');
    existing.code = cleanStr(payload.code, 40).toUpperCase() || existing.code;
    existing.barcode = cleanStr(payload.barcode, 60);
    existing.name = name;
    existing.description = cleanStr(payload.description, 240);
    existing.category = payload.category || 'atk';
    existing.items = resolvedItems;
    existing.normalTotal = normalTotal;
    existing.bundlePrice = cleanNum(payload.bundlePrice);
    existing.startDate = cleanStr(payload.startDate, 20) || undefined;
    existing.endDate = cleanStr(payload.endDate, 20) || undefined;
    existing.active = payload.active !== false;
    existing.updatedAt = now;
    await persistDb(db);
    return { bundle: existing };
  }

  const bundle: BundlePromoRecord = {
    id: genId('bnd'),
    code: cleanStr(payload.code, 40).toUpperCase() || `PKT-${randomInt(100, 999)}`,
    barcode: cleanStr(payload.barcode, 60),
    name,
    description: cleanStr(payload.description, 240),
    category: payload.category || 'atk',
    items: resolvedItems,
    normalTotal,
    bundlePrice: cleanNum(payload.bundlePrice),
    startDate: cleanStr(payload.startDate, 20) || undefined,
    endDate: cleanStr(payload.endDate, 20) || undefined,
    active: payload.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  db.bundles.unshift(bundle);
  await persistDb(db);
  return { bundle };
}

export async function deleteBundleApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'bundles_manage');
  db.bundles = db.bundles.filter((b) => b.id !== id);
  await persistDb(db);
}

export interface SiplahOrderPayload {
  branchId?: string;
  invoiceNumber: string;
  invoiceDate: string;
  marketplace: SiplahMarketplace;
  schoolName: string;
  schoolMemberId?: string;
  poEntries: Array<{
    id?: string;
    keterangan: string;
    serviceFeePercent: number;
    invoiceAmount: number;
    receivedAmount: number;
    picName: string;
  }>;
  servicePpn?: number;
  goodsItems: Array<{
    id?: string;
    productId?: string;
    sku?: string;
    name: string;
    qty: number;
    unit: string;
    baseQtyMultiplier?: number;
    unitPrice: number;
    deductStock?: boolean;
  }>;
  goodsPpn?: number;
  marketingName: string;
  accountingName: string;
  notes?: string;
  status?: SiplahOrderStatus;
}

function returnSiplahOrderStock(
  db: PosDatabase,
  user: StoredUser,
  order: SiplahOrderRecord,
  reasonLabel: string
): void {
  if (!order.stockDeducted) return;
  const now = new Date().toISOString();
  for (const item of order.goodsItems) {
    if (!item.productId || !item.deductStock) continue;
    const prod = db.products.find((p) => p.id === item.productId);
    if (!prod) continue;
    const units = Math.max(1, Math.round(item.qty * (item.baseQtyMultiplier || 1)));
    const before = getBranchStock(db, prod, order.branchId);
    const after = before + units;
    setBranchStock(db, prod, order.branchId, after);
    prod.updatedAt = now;
    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: order.branchId,
      branchName: order.branchName,
      productId: prod.id,
      productName: prod.name,
      type: 'void_return',
      quantityChange: units,
      stockBefore: before,
      stockAfter: after,
      reason: `${reasonLabel} — SIPLah ${order.schoolName}`,
      referenceId: order.invoiceNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }
  order.stockDeducted = false;
}

function deductSiplahOrderStock(
  db: PosDatabase,
  user: StoredUser,
  branch: BranchRecord,
  invoiceNumber: string,
  schoolName: string,
  goodsItems: SiplahGoodsItem[]
): void {
  const now = new Date().toISOString();
  // First validate stock availability for all linked items
  const neededByProduct = new Map<string, { prod: Product; units: number }>();
  for (const item of goodsItems) {
    if (!item.productId || !item.deductStock) continue;
    const prod = db.products.find((p) => p.id === item.productId);
    if (!prod) continue;
    const units = Math.max(1, Math.round(item.qty * (item.baseQtyMultiplier || 1)));
    const existing = neededByProduct.get(prod.id);
    if (existing) {
      existing.units += units;
    } else {
      neededByProduct.set(prod.id, { prod, units });
    }
  }

  for (const { prod, units } of neededByProduct.values()) {
    const avail = getBranchStock(db, prod, branch.id);
    if (avail < units) {
      throw new Error(
        `Stok "${prod.name}" di ${branch.name} tidak mencukupi (tersedia ${avail} ${prod.unit}, dibutuhkan ${units} ${prod.unit}).`
      );
    }
  }

  // Deduct stock & record mutation logs
  for (const item of goodsItems) {
    if (!item.productId || !item.deductStock) continue;
    const prod = db.products.find((p) => p.id === item.productId);
    if (!prod) continue;
    const units = Math.max(1, Math.round(item.qty * (item.baseQtyMultiplier || 1)));
    const before = getBranchStock(db, prod, branch.id);
    const after = Math.max(0, before - units);
    setBranchStock(db, prod, branch.id, after);
    prod.updatedAt = now;
    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'sale',
      quantityChange: -units,
      stockBefore: before,
      stockAfter: after,
      reason: `Barang keluar SIPLah — ${schoolName} (${item.qty} ${item.unit})`,
      referenceId: invoiceNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }
}

export async function saveSiplahOrderApi(
  payload: SiplahOrderPayload,
  id?: string
): Promise<{ order: SiplahOrderRecord }> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'pos_checkout') && !hasPermission(db, user, 'receivables_manage')) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk mengelola transaksi SIPLah.');
  }

  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  const schoolName = cleanStr(payload.schoolName, 140);
  if (!schoolName) throw new Error('Nama sekolah / instansi wajib diisi.');

  const now = new Date().toISOString();
  const invoiceDate = cleanStr(payload.invoiceDate, 20) || now.slice(0, 10);
  const invoiceNumber =
    cleanStr(payload.invoiceNumber, 80) || genInvoiceNumber('SIPLAH');

  const poEntries: SiplahPoEntry[] = (payload.poEntries || [])
    .filter((po) => po.keterangan.trim() || po.invoiceAmount > 0 || po.receivedAmount > 0)
    .map((po) => {
      const serviceFeePercent = cleanNum(po.serviceFeePercent, 0, 100);
      const invoiceAmount = Math.round(cleanNum(po.invoiceAmount, 0, 10_000_000_000));
      const receivedAmount = Math.round(cleanNum(po.receivedAmount, 0, 10_000_000_000));
      const serviceFeeAmount = Math.round((receivedAmount * serviceFeePercent) / 100);
      return {
        id: po.id || genId('spo'),
        keterangan: cleanStr(po.keterangan, 120) || '-',
        serviceFeePercent,
        invoiceAmount,
        receivedAmount,
        serviceFeeAmount,
        picName: cleanStr(po.picName, 60),
      };
    });

  const goodsItems: SiplahGoodsItem[] = (payload.goodsItems || [])
    .filter((item) => item.name.trim() && Number(item.qty) > 0)
    .map((item) => {
      const qty = cleanNum(item.qty, 0.01, 1_000_000);
      const unitPrice = Math.round(cleanNum(item.unitPrice, 0, 1_000_000_000));
      const subtotal = Math.round(qty * unitPrice);
      const prod = item.productId ? db.products.find((p) => p.id === item.productId) : undefined;
      return {
        id: item.id || genId('sgi'),
        productId: prod?.id || undefined,
        sku: prod?.sku || cleanStr(item.sku || '', 60) || undefined,
        name: cleanStr(item.name, 140),
        qty,
        unit: cleanStr(item.unit || prod?.unit || 'PCS', 30),
        baseQtyMultiplier: Math.max(1, cleanNum(item.baseQtyMultiplier ?? 1, 1, 100_000)),
        unitPrice,
        subtotal,
        deductStock: Boolean(prod && item.deductStock !== false),
      };
    });

  if (poEntries.length === 0 && goodsItems.length === 0) {
    throw new Error('Tambahkan minimal 1 baris PO SIPLah atau 1 barang orderan.');
  }

  const normalizeSiplahPoKey = (raw: string): string => {
    const upper = String(raw || '').toUpperCase().trim();
    if (!upper || upper === '-' || upper === '—') return '';
    const siplahCode = upper.match(/\bPO[A-Z0-9]{6,}\b/);
    if (siplahCode) return siplahCode[0];
    return upper.replace(/[^A-Z0-9]/g, '').trim();
  };

  const totalSiplahInvoice = poEntries.reduce((sum, p) => sum + p.invoiceAmount, 0);
  const totalReceivedAmount = poEntries.reduce((sum, p) => sum + p.receivedAmount, 0);
  const totalServiceFee = poEntries.reduce((sum, p) => sum + p.serviceFeeAmount, 0);
  const servicePpn = Math.round(cleanNum(payload.servicePpn ?? 0, 0, 10_000_000_000));
  const serviceGrandTotal = totalServiceFee + servicePpn;

  const goodsSubtotal = goodsItems.reduce((sum, g) => sum + g.subtotal, 0);
  const goodsPpn = Math.round(cleanNum(payload.goodsPpn ?? 0, 0, 10_000_000_000));
  const goodsGrandTotal = goodsSubtotal + goodsPpn;

  const refundAmount = totalReceivedAmount - goodsGrandTotal - serviceGrandTotal;
  const status: SiplahOrderStatus = payload.status || 'sent';

  // Prevent duplicate PO numbers across active (non-voided) SIPLah orders and within the same invoice
  if (status !== 'voided' && poEntries.length > 0) {
    const existingPoOwner = new Map<string, { invoiceNumber: string; schoolName: string }>();
    for (const existingOrder of db.siplahOrders) {
      if (existingOrder.status === 'voided') continue;
      if (id && existingOrder.id === id) continue;
      for (const existingPo of existingOrder.poEntries || []) {
        const key = normalizeSiplahPoKey(existingPo.keterangan);
        if (key && !existingPoOwner.has(key)) {
          existingPoOwner.set(key, {
            invoiceNumber: existingOrder.invoiceNumber,
            schoolName: existingOrder.schoolName,
          });
        }
      }
    }

    const seenInPayload = new Set<string>();
    for (const po of poEntries) {
      const key = normalizeSiplahPoKey(po.keterangan);
      if (!key) continue;
      if (seenInPayload.has(key)) {
        throw new Error(
          `Nomor PO "${po.keterangan}" sudah diinput ganda di invoice yang sama. Hapus salah satu baris PO yang sama.`
        );
      }
      seenInPayload.add(key);

      const owner = existingPoOwner.get(key);
      if (owner) {
        throw new Error(
          `Nomor PO "${po.keterangan}" ini sudah diinput sebelumnya (${owner.invoiceNumber} — ${owner.schoolName}). Nomor PO yang sama tidak bisa diinput lagi.`
        );
      }
    }
  }

  if (id) {
    const existing = db.siplahOrders.find((s) => s.id === id);
    if (!existing) throw new Error('Data transaksi SIPLah tidak ditemukan.');

    // Return previous stock temporarily so we can cleanly validate & re-deduct
    const hadDeducted = existing.stockDeducted;
    const prevBranch = existing.branchId;
    const prevGoods = existing.goodsItems.map((g) => ({ ...g }));

    if (hadDeducted) {
      returnSiplahOrderStock(db, user, existing, 'Penyesuaian edit');
    }

    try {
      const shouldDeduct = status !== 'voided' && goodsItems.some((g) => g.productId && g.deductStock);
      if (shouldDeduct) {
        deductSiplahOrderStock(db, user, branch, invoiceNumber, schoolName, goodsItems);
      }

      existing.branchId = branch.id;
      existing.branchName = branch.name;
      existing.invoiceNumber = invoiceNumber;
      existing.invoiceDate = invoiceDate;
      existing.marketplace = payload.marketplace || 'SIPLah Blibli';
      existing.schoolName = schoolName;
      existing.schoolMemberId = cleanStr(payload.schoolMemberId || '', 60) || undefined;
      existing.poEntries = poEntries;
      existing.totalSiplahInvoice = totalSiplahInvoice;
      existing.totalReceivedAmount = totalReceivedAmount;
      existing.totalServiceFee = totalServiceFee;
      existing.servicePpn = servicePpn;
      existing.serviceGrandTotal = serviceGrandTotal;
      existing.goodsItems = goodsItems;
      existing.goodsSubtotal = goodsSubtotal;
      existing.goodsPpn = goodsPpn;
      existing.goodsGrandTotal = goodsGrandTotal;
      existing.refundAmount = refundAmount;
      existing.marketingName = cleanStr(payload.marketingName, 80);
      existing.accountingName = cleanStr(payload.accountingName, 80);
      existing.notes = cleanStr(payload.notes || '', 300);
      existing.status = status;
      existing.stockDeducted = shouldDeduct;
      existing.updatedAt = now;

      recordAuditLog(
        db,
        user,
        'sales',
        'Ubah Transaksi SIPLah',
        `Memperbarui invoice SIPLah ${invoiceNumber} (${schoolName})`,
        { targetId: existing.id, branch }
      );
      await persistDb(db);
      return { order: existing };
    } catch (err) {
      // Roll back stock if validation failed during edit
      if (hadDeducted) {
        const origBranch = db.branches.find((b) => b.id === prevBranch) || branch;
        existing.goodsItems = prevGoods;
        deductSiplahOrderStock(db, user, origBranch, existing.invoiceNumber, existing.schoolName, prevGoods);
        existing.stockDeducted = true;
      }
      throw err;
    }
  }

  const shouldDeduct = status !== 'voided' && goodsItems.some((g) => g.productId && g.deductStock);
  if (shouldDeduct) {
    deductSiplahOrderStock(db, user, branch, invoiceNumber, schoolName, goodsItems);
  }

  const order: SiplahOrderRecord = {
    id: genId('sip'),
    branchId: branch.id,
    branchName: branch.name,
    invoiceNumber,
    invoiceDate,
    marketplace: payload.marketplace || 'SIPLah Blibli',
    schoolName,
    schoolMemberId: cleanStr(payload.schoolMemberId || '', 60) || undefined,
    poEntries,
    totalSiplahInvoice,
    totalReceivedAmount,
    totalServiceFee,
    servicePpn,
    serviceGrandTotal,
    goodsItems,
    goodsSubtotal,
    goodsPpn,
    goodsGrandTotal,
    refundAmount,
    marketingName: cleanStr(payload.marketingName, 80),
    accountingName: cleanStr(payload.accountingName, 80),
    notes: cleanStr(payload.notes || '', 300),
    status,
    stockDeducted: shouldDeduct,
    createdById: user.id,
    createdByName: user.displayName,
    createdAt: now,
    updatedAt: now,
  };

  db.siplahOrders.unshift(order);
  recordAuditLog(
    db,
    user,
    'sales',
    'Buat Invoice SIPLah',
    `Mencatat SIPLah ${invoiceNumber} (${schoolName}) — Orderan Rp ${goodsGrandTotal.toLocaleString('id-ID')}, Jasa Rp ${serviceGrandTotal.toLocaleString('id-ID')}`,
    { targetId: order.id, branch }
  );
  await persistDb(db);
  return { order };
}

export async function updateSiplahOrderStatusApi(
  id: string,
  nextStatus: SiplahOrderStatus
): Promise<{ order: SiplahOrderRecord }> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'pos_checkout') && !hasPermission(db, user, 'receivables_manage')) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk mengubah status SIPLah.');
  }
  const order = db.siplahOrders.find((s) => s.id === id);
  if (!order) throw new Error('Data transaksi SIPLah tidak ditemukan.');

  const branch = db.branches.find((b) => b.id === order.branchId) || getMainBranch(db);

  if (nextStatus === 'voided' && order.stockDeducted) {
    returnSiplahOrderStock(db, user, order, 'Pembatalan invoice');
  } else if (nextStatus !== 'voided' && !order.stockDeducted) {
    const hasLinkedGoods = order.goodsItems.some((g) => g.productId && g.deductStock);
    if (hasLinkedGoods) {
      deductSiplahOrderStock(
        db,
        user,
        branch,
        order.invoiceNumber,
        order.schoolName,
        order.goodsItems
      );
      order.stockDeducted = true;
    }
  }

  order.status = nextStatus;
  order.updatedAt = new Date().toISOString();

  recordAuditLog(
    db,
    user,
    'sales',
    'Ubah Status SIPLah',
    `Status ${order.invoiceNumber} (${order.schoolName}) diubah ke ${nextStatus}`,
    { targetId: order.id, branch }
  );
  await persistDb(db);
  return { order };
}

export async function deleteSiplahOrderApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'transactions_void') && !hasPermission(db, user, 'receivables_manage')) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk menghapus transaksi SIPLah.');
  }
  const order = db.siplahOrders.find((s) => s.id === id);
  if (!order) return;
  if (order.stockDeducted) {
    returnSiplahOrderStock(db, user, order, 'Hapus invoice');
  }
  db.siplahOrders = db.siplahOrders.filter((s) => s.id !== id);
  recordAuditLog(
    db,
    user,
    'sales',
    'Hapus Invoice SIPLah',
    `Menghapus invoice SIPLah ${order.invoiceNumber} (${order.schoolName})`,
    { targetId: order.id }
  );
  await persistDb(db);
}

export async function bulkDeleteSiplahOrdersApi(
  ids: string[]
): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'transactions_void') && !hasPermission(db, user, 'receivables_manage')) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk menghapus transaksi SIPLah.');
  }
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Invoice SIPLah`);
  let deletedCount = 0;
  for (const order of db.siplahOrders) {
    if (idSet.has(order.id)) {
      if (order.stockDeducted) {
        returnSiplahOrderStock(db, user, order, 'Hapus massal');
      }
      deletedCount += 1;
    }
  }
  db.siplahOrders = db.siplahOrders.filter((s) => !idSet.has(s.id));
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'sales',
      'Hapus Massal SIPLah',
      `Menghapus ${deletedCount} invoice SIPLah secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

// =========================================================================
// 8C. KONSINYASI / TITIP JUAL KE TOKO MITRA (SALES DROP & RETUR STOK)
// =========================================================================
export interface ConsignmentCreatePayload {
  branchId?: string;
  consignmentNumber?: string;
  consignmentDate: string;
  dueDate?: string;
  partnerStoreName: string;
  partnerPhone?: string;
  partnerAddress?: string;
  partnerMemberId?: string;
  salesName: string;
  commissionPercent?: number;
  notes?: string;
  items: Array<{
    productId: string;
    qtyConsigned: number;
    unit: string;
    baseQtyMultiplier?: number;
    unitPrice: number;
  }>;
}

export interface ConsignmentUpdatePayload {
  branchId?: string;
  consignmentDate: string;
  dueDate?: string;
  partnerStoreName: string;
  partnerPhone?: string;
  partnerAddress?: string;
  partnerMemberId?: string;
  salesName: string;
  commissionPercent?: number;
  notes?: string;
  items: Array<{
    id?: string;
    productId: string;
    qtyConsigned: number;
    unit: string;
    baseQtyMultiplier?: number;
    unitPrice: number;
  }>;
}

export interface ConsignmentVisitPayload {
  salesName: string;
  visitedAt?: string;
  commissionPercent?: number;
  paymentReceived: number;
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  note?: string;
  itemUpdates: Array<{
    itemId: string;
    soldDelta: number;
    returnedDelta: number;
  }>;
}

function recalcConsignmentTotals(record: ConsignmentRecord): void {
  let totalConsignedQty = 0;
  let totalSoldQty = 0;
  let totalReturnedQty = 0;
  let totalRemainingQty = 0;
  let totalConsignedValue = 0;
  let grossSoldAmount = 0;

  for (const item of record.items) {
    item.qtyRemaining = Math.max(0, item.qtyConsigned - item.qtySold - item.qtyReturned);
    item.soldAmount = Math.round(item.qtySold * item.unitPrice);
    totalConsignedQty += item.qtyConsigned;
    totalSoldQty += item.qtySold;
    totalReturnedQty += item.qtyReturned;
    totalRemainingQty += item.qtyRemaining;
    totalConsignedValue += Math.round(item.qtyConsigned * item.unitPrice);
    grossSoldAmount += item.soldAmount;
  }

  const pct = Math.max(0, Math.min(100, Number(record.commissionPercent) || 0));
  const commissionAmount = Math.round((grossSoldAmount * pct) / 100);
  const netReceivableAmount = Math.max(0, grossSoldAmount - commissionAmount);
  const remainingPayment = Math.max(0, netReceivableAmount - record.amountPaid);

  record.totalConsignedQty = totalConsignedQty;
  record.totalSoldQty = totalSoldQty;
  record.totalReturnedQty = totalReturnedQty;
  record.totalRemainingQty = totalRemainingQty;
  record.totalConsignedValue = totalConsignedValue;
  record.grossSoldAmount = grossSoldAmount;
  record.commissionAmount = commissionAmount;
  record.netReceivableAmount = netReceivableAmount;
  record.remainingPayment = remainingPayment;

  if (record.status !== 'voided') {
    if (totalRemainingQty === 0 && remainingPayment <= 0) {
      record.status = 'settled';
    } else if (totalSoldQty > 0 || totalReturnedQty > 0 || record.amountPaid > 0) {
      record.status = 'partial';
    } else {
      record.status = 'active';
    }
  }
}

function returnConsignmentRemainingStock(
  db: PosDatabase,
  user: StoredUser,
  record: ConsignmentRecord,
  reasonLabel: string
): number {
  const branch = db.branches.find((b) => b.id === record.branchId) || getMainBranch(db);
  const now = new Date().toISOString();
  let restoredBaseTotal = 0;

  for (const item of record.items) {
    if (item.qtyRemaining <= 0) continue;
    const prod = db.products.find((p) => p.id === item.productId);
    if (!prod) continue;
    const baseQty = Math.round(item.qtyRemaining * (item.baseQtyMultiplier || 1));
    if (baseQty <= 0) continue;

    const prevStock = getBranchStock(db, prod, branch.id);
    const nextStock = prevStock + baseQty;
    setBranchStock(db, prod, branch.id, nextStock);
    prod.updatedAt = now;
    restoredBaseTotal += baseQty;

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'consignment_return',
      quantityChange: baseQty,
      stockBefore: prevStock,
      stockAfter: nextStock,
      reason: `${reasonLabel} Konsinyasi — ${record.partnerStoreName} (Sales ${record.salesName})`,
      referenceId: record.consignmentNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }

  return restoredBaseTotal;
}

export async function createConsignmentApi(
  payload: ConsignmentCreatePayload
): Promise<{ consignment: ConsignmentRecord }> {
  const { db, user } = await requireActiveContext(false);
  if (
    !hasPermission(db, user, 'pos_checkout') &&
    !hasPermission(db, user, 'stock_adjust') &&
    !hasPermission(db, user, 'receivables_manage')
  ) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk membuat titipan konsinyasi.');
  }

  const branch = resolveAuthorizedBranch(db, user, payload.branchId, true);
  const partnerStoreName = cleanStr(payload.partnerStoreName, 140);
  const salesName = cleanStr(payload.salesName, 100);
  if (!partnerStoreName) throw new Error('Nama toko mitra / toko kecil wajib diisi.');
  if (!salesName) throw new Error('Nama sales pengantar wajib diisi.');
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('Tambahkan minimal satu barang dari Master Data untuk dititipkan.');
  }

  // Validate stock availability across all items (handling duplicate product rows cleanly)
  const requiredByProduct = new Map<string, { prod: Product; baseQty: number }>();
  const resolvedItems: ConsignmentItem[] = [];

  for (const raw of payload.items) {
    const prod = db.products.find((p) => p.id === raw.productId);
    if (!prod) throw new Error('Salah satu produk tidak ditemukan di Master Data.');
    const qty = Math.max(0, Math.round(Number(raw.qtyConsigned) || 0));
    if (qty <= 0) continue;
    const mult = Math.max(1, Math.round(Number(raw.baseQtyMultiplier) || 1));
    const unitPrice = Math.max(0, Math.round(Number(raw.unitPrice) || 0));
    const baseQty = qty * mult;

    const existingReq = requiredByProduct.get(prod.id);
    if (existingReq) {
      existingReq.baseQty += baseQty;
    } else {
      requiredByProduct.set(prod.id, { prod, baseQty });
    }

    resolvedItems.push({
      id: genId('kni'),
      productId: prod.id,
      sku: prod.sku,
      name: prod.name,
      unit: cleanStr(raw.unit || prod.unit || 'PCS', 24).toUpperCase(),
      baseQtyMultiplier: mult,
      qtyConsigned: qty,
      qtySold: 0,
      qtyReturned: 0,
      qtyRemaining: qty,
      unitPrice,
      costPrice: prod.costPrice || 0,
      soldAmount: 0,
    });
  }

  if (resolvedItems.length === 0) {
    throw new Error('Jumlah barang yang dititipkan harus lebih dari 0.');
  }

  for (const { prod, baseQty } of requiredByProduct.values()) {
    const avail = getBranchStock(db, prod, branch.id);
    if (avail < baseQty) {
      throw new Error(
        `Stok "${prod.name}" di cabang ${branch.name} tidak mencukupi (tersedia ${avail} ${prod.unit}, dibutuhkan ${baseQty} ${prod.unit}).`
      );
    }
  }

  const now = new Date().toISOString();
  const consignmentDate = cleanStr(payload.consignmentDate, 20) || now.slice(0, 10);
  const seq = db.consignments.length + 1;
  const datePart = consignmentDate.replace(/-/g, '');
  const consignmentNumber =
    cleanStr(payload.consignmentNumber || '', 60) ||
    `KNS-${datePart}-${String(seq).padStart(3, '0')}`;

  // Deduct stock immediately for consigned items
  for (const item of resolvedItems) {
    const prod = db.products.find((p) => p.id === item.productId);
    if (!prod) continue;
    const baseQty = item.qtyConsigned * item.baseQtyMultiplier;
    const prevStock = getBranchStock(db, prod, branch.id);
    const nextStock = Math.max(0, prevStock - baseQty);
    setBranchStock(db, prod, branch.id, nextStock);
    prod.updatedAt = now;

    db.stockLogs.unshift({
      id: genId('slg'),
      branchId: branch.id,
      branchName: branch.name,
      productId: prod.id,
      productName: prod.name,
      type: 'consignment_out',
      quantityChange: -baseQty,
      stockBefore: prevStock,
      stockAfter: nextStock,
      reason: `Titip konsinyasi ke ${partnerStoreName} via Sales ${salesName} (${item.qtyConsigned} ${item.unit})`,
      referenceId: consignmentNumber,
      actorId: user.id,
      actorName: user.displayName,
      createdAt: now,
    });
  }

  const record: ConsignmentRecord = {
    id: genId('kns'),
    consignmentNumber,
    consignmentDate,
    dueDate: cleanStr(payload.dueDate || '', 20) || undefined,
    branchId: branch.id,
    branchName: branch.name,
    partnerStoreName,
    partnerPhone: cleanStr(payload.partnerPhone || '', 40),
    partnerAddress: cleanStr(payload.partnerAddress || '', 220),
    partnerMemberId: cleanStr(payload.partnerMemberId || '', 60) || undefined,
    salesName,
    commissionPercent: Math.max(0, Math.min(100, Number(payload.commissionPercent) || 0)),
    items: resolvedItems,
    totalConsignedQty: 0,
    totalSoldQty: 0,
    totalReturnedQty: 0,
    totalRemainingQty: 0,
    totalConsignedValue: 0,
    grossSoldAmount: 0,
    commissionAmount: 0,
    netReceivableAmount: 0,
    amountPaid: 0,
    remainingPayment: 0,
    status: 'active',
    visitLogs: [],
    notes: cleanStr(payload.notes || '', 300),
    createdById: user.id,
    createdByName: user.displayName,
    createdAt: now,
    updatedAt: now,
  };

  recalcConsignmentTotals(record);
  db.consignments.unshift(record);

  recordAuditLog(
    db,
    user,
    'sales',
    'Buat Titipan Konsinyasi',
    `Menitipkan ${record.totalConsignedQty} item (${consignmentNumber}) ke ${partnerStoreName} via Sales ${salesName}`,
    { targetId: record.id, branch }
  );
  await persistDb(db);
  return { consignment: record };
}

export async function updateConsignmentApi(
  id: string,
  payload: ConsignmentUpdatePayload
): Promise<{ consignment: ConsignmentRecord }> {
  const { db, user } = await requireActiveContext(false);
  if (
    !hasPermission(db, user, 'pos_checkout') &&
    !hasPermission(db, user, 'stock_adjust') &&
    !hasPermission(db, user, 'receivables_manage')
  ) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk mengedit nota konsinyasi.');
  }

  const record = db.consignments.find((c) => c.id === id);
  if (!record) throw new Error('Data konsinyasi tidak ditemukan.');
  if (record.status === 'voided') {
    throw new Error('Nota konsinyasi yang sudah dibatalkan tidak bisa diedit.');
  }

  const prevBranch = db.branches.find((b) => b.id === record.branchId) || getMainBranch(db);
  const nextBranch = resolveAuthorizedBranch(db, user, payload.branchId || record.branchId, true);
  const partnerStoreName = cleanStr(payload.partnerStoreName, 140);
  const salesName = cleanStr(payload.salesName, 100);
  if (!partnerStoreName) throw new Error('Nama toko mitra / toko kecil wajib diisi.');
  if (!salesName) throw new Error('Nama sales pengantar wajib diisi.');
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('Minimal harus ada satu barang di nota konsinyasi.');
  }

  const prevItemsById = new Map<string, ConsignmentItem>();
  for (const item of record.items) {
    prevItemsById.set(item.id, item);
  }

  const incomingIds = new Set(
    payload.items.map((it) => it.id).filter((val): val is string => Boolean(val))
  );

  // Guard: items that already have recorded sales or returns cannot be removed outright
  for (const oldItem of record.items) {
    if (!incomingIds.has(oldItem.id) && (oldItem.qtySold > 0 || oldItem.qtyReturned > 0)) {
      throw new Error(
        `Barang "${oldItem.name}" sudah tercatat laku (${oldItem.qtySold}) atau retur (${oldItem.qtyReturned}) sehingga tidak bisa dihapus. Anda tetap bisa mengubah qty minimal ${oldItem.qtySold + oldItem.qtyReturned} ${oldItem.unit} atau menambah barang lain.`
      );
    }
  }

  const resolvedItems: ConsignmentItem[] = [];
  for (const raw of payload.items) {
    const prod = db.products.find((p) => p.id === raw.productId);
    if (!prod) throw new Error('Salah satu produk tidak ditemukan di Master Data.');
    const qty = Math.max(0, Math.round(Number(raw.qtyConsigned) || 0));
    const mult = Math.max(1, Math.round(Number(raw.baseQtyMultiplier) || 1));
    const unitPrice = Math.max(0, Math.round(Number(raw.unitPrice) || 0));

    const oldItem = raw.id ? prevItemsById.get(raw.id) : undefined;
    const hasActivity = Boolean(oldItem && (oldItem.qtySold > 0 || oldItem.qtyReturned > 0));

    if (hasActivity && oldItem) {
      if (oldItem.productId !== prod.id || (oldItem.baseQtyMultiplier || 1) !== mult) {
        throw new Error(
          `Barang "${oldItem.name}" sudah tercatat laku/retur sehingga produk dan satuannya tidak dapat diganti. Tambahkan barang pengganti di baris baru.`
        );
      }
      const minQty = oldItem.qtySold + oldItem.qtyReturned;
      if (qty < minQty) {
        throw new Error(
          `Qty titipan "${oldItem.name}" minimal ${minQty} ${oldItem.unit} (sudah laku ${oldItem.qtySold} & retur ${oldItem.qtyReturned}).`
        );
      }
    }

    if (qty <= 0) continue;

    const preservedSold =
      oldItem && oldItem.productId === prod.id && (oldItem.baseQtyMultiplier || 1) === mult
        ? oldItem.qtySold
        : 0;
    const preservedReturned =
      oldItem && oldItem.productId === prod.id && (oldItem.baseQtyMultiplier || 1) === mult
        ? oldItem.qtyReturned
        : 0;

    resolvedItems.push({
      id: oldItem ? oldItem.id : genId('kni'),
      productId: prod.id,
      sku: prod.sku,
      name: prod.name,
      unit: cleanStr(raw.unit || prod.unit || 'PCS', 24).toUpperCase(),
      baseQtyMultiplier: mult,
      qtyConsigned: qty,
      qtySold: preservedSold,
      qtyReturned: preservedReturned,
      qtyRemaining: Math.max(0, qty - preservedSold - preservedReturned),
      unitPrice,
      costPrice:
        oldItem && oldItem.productId === prod.id
          ? oldItem.costPrice
          : prod.costPrice || 0,
      soldAmount: Math.round(preservedSold * unitPrice),
    });
  }

  if (resolvedItems.length === 0) {
    throw new Error('Jumlah barang yang dititipkan harus lebih dari 0.');
  }

  // Compute exact stock held out per (branchId, productId):
  // heldBase = (qtyConsigned - qtyReturned) * baseQtyMultiplier
  const makeBranchProdKey = (branchId: string, productId: string) => `${branchId}::${productId}`;
  const oldHeldMap = new Map<string, { branchId: string; productId: string; baseQty: number }>();
  for (const oldItem of record.items) {
    const heldBase = Math.max(
      0,
      Math.round((oldItem.qtyConsigned - oldItem.qtyReturned) * (oldItem.baseQtyMultiplier || 1))
    );
    if (heldBase <= 0) continue;
    const k = makeBranchProdKey(prevBranch.id, oldItem.productId);
    const cur = oldHeldMap.get(k);
    if (cur) cur.baseQty += heldBase;
    else oldHeldMap.set(k, { branchId: prevBranch.id, productId: oldItem.productId, baseQty: heldBase });
  }

  const newHeldMap = new Map<string, { branchId: string; productId: string; baseQty: number }>();
  for (const nextItem of resolvedItems) {
    const heldBase = Math.max(
      0,
      Math.round((nextItem.qtyConsigned - nextItem.qtyReturned) * (nextItem.baseQtyMultiplier || 1))
    );
    if (heldBase <= 0) continue;
    const k = makeBranchProdKey(nextBranch.id, nextItem.productId);
    const cur = newHeldMap.get(k);
    if (cur) cur.baseQty += heldBase;
    else newHeldMap.set(k, { branchId: nextBranch.id, productId: nextItem.productId, baseQty: heldBase });
  }

  const allKeys = new Set<string>([...oldHeldMap.keys(), ...newHeldMap.keys()]);
  const deltas: Array<{ branch: BranchRecord; prod: Product; deltaOut: number }> = [];

  for (const key of allKeys) {
    const oldEntry = oldHeldMap.get(key);
    const newEntry = newHeldMap.get(key);
    const branchId = newEntry?.branchId || oldEntry?.branchId || nextBranch.id;
    const productId = newEntry?.productId || oldEntry?.productId || '';
    const deltaOut = (newEntry?.baseQty || 0) - (oldEntry?.baseQty || 0);
    if (deltaOut === 0) continue;

    const prod = db.products.find((p) => p.id === productId);
    if (!prod) continue;
    const targetBranch = db.branches.find((b) => b.id === branchId) || nextBranch;

    if (deltaOut > 0) {
      const avail = getBranchStock(db, prod, targetBranch.id);
      if (avail < deltaOut) {
        throw new Error(
          `Stok "${prod.name}" di cabang ${targetBranch.name} tidak mencukupi untuk penambahan ${deltaOut} ${prod.unit} (tersedia ${avail} ${prod.unit}).`
        );
      }
    }

    deltas.push({ branch: targetBranch, prod, deltaOut });
  }

  const now = new Date().toISOString();

  // Apply stock deltas and record stock mutation logs
  for (const { branch: targetBranch, prod, deltaOut } of deltas) {
    const prevStock = getBranchStock(db, prod, targetBranch.id);
    const nextStock = Math.max(0, prevStock - deltaOut);
    setBranchStock(db, prod, targetBranch.id, nextStock);
    prod.updatedAt = now;

    if (deltaOut > 0) {
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: targetBranch.id,
        branchName: targetBranch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'consignment_out',
        quantityChange: -deltaOut,
        stockBefore: prevStock,
        stockAfter: nextStock,
        reason: `Edit konsinyasi (tambah/ganti barang titipan) — ${partnerStoreName} via Sales ${salesName}`,
        referenceId: record.consignmentNumber,
        actorId: user.id,
        actorName: user.displayName,
        createdAt: now,
      });
    } else {
      const restored = Math.abs(deltaOut);
      db.stockLogs.unshift({
        id: genId('slg'),
        branchId: targetBranch.id,
        branchName: targetBranch.name,
        productId: prod.id,
        productName: prod.name,
        type: 'consignment_return',
        quantityChange: restored,
        stockBefore: prevStock,
        stockAfter: nextStock,
        reason: `Edit konsinyasi (kurangi/ganti barang kembali ke stok) — ${partnerStoreName} via Sales ${salesName}`,
        referenceId: record.consignmentNumber,
        actorId: user.id,
        actorName: user.displayName,
        createdAt: now,
      });
    }
  }

  record.branchId = nextBranch.id;
  record.branchName = nextBranch.name;
  record.consignmentDate = cleanStr(payload.consignmentDate, 20) || record.consignmentDate;
  record.dueDate = cleanStr(payload.dueDate || '', 20) || undefined;
  record.partnerStoreName = partnerStoreName;
  record.partnerPhone = cleanStr(payload.partnerPhone || '', 40);
  record.partnerAddress = cleanStr(payload.partnerAddress || '', 220);
  record.partnerMemberId = cleanStr(payload.partnerMemberId || '', 60) || undefined;
  record.salesName = salesName;
  record.commissionPercent = Math.max(0, Math.min(100, Number(payload.commissionPercent) || 0));
  record.notes = cleanStr(payload.notes || '', 300);
  record.items = resolvedItems;
  record.updatedAt = now;

  recalcConsignmentTotals(record);

  recordAuditLog(
    db,
    user,
    'sales',
    'Edit Titipan Konsinyasi',
    `Mengubah nota konsinyasi ${record.consignmentNumber} (${partnerStoreName}, Sales ${salesName} — total ${record.totalConsignedQty} item)`,
    { targetId: record.id, branch: nextBranch }
  );
  await persistDb(db);
  return { consignment: record };
}

export async function settleConsignmentVisitApi(
  id: string,
  payload: ConsignmentVisitPayload
): Promise<{ consignment: ConsignmentRecord; restoredBaseQty: number }> {
  const { db, user } = await requireActiveContext(false);
  if (
    !hasPermission(db, user, 'pos_checkout') &&
    !hasPermission(db, user, 'stock_adjust') &&
    !hasPermission(db, user, 'receivables_manage')
  ) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk mencatat setoran/retur konsinyasi.');
  }

  const record = db.consignments.find((c) => c.id === id);
  if (!record) throw new Error('Nota konsinyasi tidak ditemukan.');
  if (record.status === 'voided') {
    throw new Error('Nota konsinyasi yang sudah dibatalkan tidak dapat diperbarui.');
  }

  const branch = db.branches.find((b) => b.id === record.branchId) || getMainBranch(db);
  const salesName = cleanStr(payload.salesName || record.salesName, 100) || record.salesName;
  const paymentReceived = Math.max(0, Math.round(Number(payload.paymentReceived) || 0));
  const now = new Date().toISOString();

  // Validate all item deltas before mutating stock
  const updates = Array.isArray(payload.itemUpdates) ? payload.itemUpdates : [];
  let visitSoldQty = 0;
  let visitReturnedQty = 0;
  let visitSoldAmount = 0;

  for (const upd of updates) {
    const item = record.items.find((it) => it.id === upd.itemId);
    if (!item) continue;
    const soldDelta = Math.max(0, Math.round(Number(upd.soldDelta) || 0));
    const retDelta = Math.max(0, Math.round(Number(upd.returnedDelta) || 0));
    if (soldDelta + retDelta > item.qtyRemaining) {
      throw new Error(
        `Jumlah laku + kembali untuk "${item.name}" (${soldDelta + retDelta}) melebihi sisa titipan di toko (${item.qtyRemaining} ${item.unit}).`
      );
    }
    visitSoldQty += soldDelta;
    visitReturnedQty += retDelta;
    visitSoldAmount += Math.round(soldDelta * item.unitPrice);
  }

  if (visitSoldQty === 0 && visitReturnedQty === 0 && paymentReceived === 0) {
    throw new Error('Masukkan minimal jumlah barang laku, barang kembali (retur), atau setoran pembayaran.');
  }

  // Apply item deltas & automatically return stock for returnedDelta > 0
  let restoredBaseQty = 0;
  for (const upd of updates) {
    const item = record.items.find((it) => it.id === upd.itemId);
    if (!item) continue;
    const soldDelta = Math.max(0, Math.round(Number(upd.soldDelta) || 0));
    const retDelta = Math.max(0, Math.round(Number(upd.returnedDelta) || 0));
    if (soldDelta === 0 && retDelta === 0) continue;

    item.qtySold += soldDelta;
    item.qtyReturned += retDelta;

    if (retDelta > 0) {
      const prod = db.products.find((p) => p.id === item.productId);
      if (prod) {
        const baseQty = Math.round(retDelta * (item.baseQtyMultiplier || 1));
        if (baseQty > 0) {
          const prevStock = getBranchStock(db, prod, branch.id);
          const nextStock = prevStock + baseQty;
          setBranchStock(db, prod, branch.id, nextStock);
          prod.updatedAt = now;
          restoredBaseQty += baseQty;

          db.stockLogs.unshift({
            id: genId('slg'),
            branchId: branch.id,
            branchName: branch.name,
            productId: prod.id,
            productName: prod.name,
            type: 'consignment_return',
            quantityChange: baseQty,
            stockBefore: prevStock,
            stockAfter: nextStock,
            reason: `Barang kembali konsinyasi dari ${record.partnerStoreName} via Sales ${salesName} (+${retDelta} ${item.unit})`,
            referenceId: record.consignmentNumber,
            actorId: user.id,
            actorName: user.displayName,
            createdAt: now,
          });
        }
      }
    }
  }

  if (typeof payload.commissionPercent === 'number' && Number.isFinite(payload.commissionPercent)) {
    record.commissionPercent = Math.max(0, Math.min(100, payload.commissionPercent));
  }
  record.amountPaid += paymentReceived;

  const visitLog: ConsignmentVisitLog = {
    id: genId('kvl'),
    visitedAt: cleanStr(payload.visitedAt || '', 30) || now,
    salesName,
    totalSoldQty: visitSoldQty,
    totalReturnedQty: visitReturnedQty,
    soldAmount: visitSoldAmount,
    paymentReceived,
    paymentMethod: payload.paymentMethod || 'cash',
    note: cleanStr(payload.note || '', 260),
    actorName: user.displayName,
  };
  record.visitLogs.unshift(visitLog);

  recalcConsignmentTotals(record);
  record.updatedAt = now;

  recordAuditLog(
    db,
    user,
    'sales',
    'Kunjungan / Setoran Konsinyasi',
    `${record.consignmentNumber} (${record.partnerStoreName}): Laku +${visitSoldQty}, Kembali +${visitReturnedQty} (masuk stok), Setor Rp ${paymentReceived.toLocaleString('id-ID')}`,
    { targetId: record.id, branch }
  );
  await persistDb(db);
  return { consignment: record, restoredBaseQty };
}

export async function voidConsignmentApi(
  id: string
): Promise<{ consignment: ConsignmentRecord; restoredBaseQty: number }> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'transactions_void') && !hasPermission(db, user, 'stock_adjust')) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk membatalkan konsinyasi.');
  }
  const record = db.consignments.find((c) => c.id === id);
  if (!record) throw new Error('Nota konsinyasi tidak ditemukan.');
  if (record.status === 'voided') return { consignment: record, restoredBaseQty: 0 };

  const branch = db.branches.find((b) => b.id === record.branchId) || getMainBranch(db);
  const restoredBaseQty = returnConsignmentRemainingStock(db, user, record, 'Pembatalan');
  for (const item of record.items) {
    item.qtyReturned += item.qtyRemaining;
    item.qtyRemaining = 0;
  }
  record.status = 'voided';
  recalcConsignmentTotals(record);
  record.updatedAt = new Date().toISOString();

  recordAuditLog(
    db,
    user,
    'sales',
    'Batalkan Konsinyasi',
    `Membatalkan ${record.consignmentNumber} (${record.partnerStoreName}) & mengembalikan ${restoredBaseQty} unit sisa ke stok cabang`,
    { targetId: record.id, branch }
  );
  await persistDb(db);
  return { consignment: record, restoredBaseQty };
}

export async function deleteConsignmentApi(id: string): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'transactions_void') && !hasPermission(db, user, 'stock_adjust')) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk menghapus nota konsinyasi.');
  }
  const record = db.consignments.find((c) => c.id === id);
  if (!record) return;
  if (record.status !== 'voided' && record.totalRemainingQty > 0) {
    returnConsignmentRemainingStock(db, user, record, 'Hapus nota');
  }
  db.consignments = db.consignments.filter((c) => c.id !== id);
  recordAuditLog(
    db,
    user,
    'sales',
    'Hapus Nota Konsinyasi',
    `Menghapus nota konsinyasi ${record.consignmentNumber} (${record.partnerStoreName})`,
    { targetId: record.id }
  );
  await persistDb(db);
}

export async function bulkDeleteConsignmentsApi(
  ids: string[]
): Promise<{ deletedCount: number }> {
  const { db, user } = await requireActiveContext(false);
  if (!hasPermission(db, user, 'transactions_void') && !hasPermission(db, user, 'stock_adjust')) {
    throw new Error('Peran Anda tidak memiliki hak akses untuk menghapus nota konsinyasi.');
  }
  const idSet = new Set(ids.filter(Boolean));
  if (idSet.size === 0) return { deletedCount: 0 };
  await captureSafetySnapshot(db, `Sebelum Hapus ${idSet.size} Nota Konsinyasi`);
  let deletedCount = 0;
  for (const rec of db.consignments) {
    if (idSet.has(rec.id)) {
      if (rec.status !== 'voided' && rec.totalRemainingQty > 0) {
        returnConsignmentRemainingStock(db, user, rec, 'Hapus massal');
      }
      deletedCount += 1;
    }
  }
  db.consignments = db.consignments.filter((c) => !idSet.has(c.id));
  if (deletedCount > 0) {
    recordAuditLog(
      db,
      user,
      'sales',
      'Hapus Massal Konsinyasi',
      `Menghapus ${deletedCount} nota konsinyasi secara massal`
    );
    await persistDb(db);
  }
  return { deletedCount };
}

// =========================================================================
// 9. BACKUP, RESTORE & DIRECT SUPABASE STORAGE
// =========================================================================
function buildBackupPayload(db: PosDatabase): Record<string, unknown> {
  return {
    app: db.store.name || 'Aplikasi POS',
    version: 3,
    exportedAt: new Date().toISOString(),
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
      siplahOrders: db.siplahOrders,
      consignments: db.consignments,
      auditLogs: db.auditLogs,
    },
  };
}

async function captureSafetySnapshot(db: PosDatabase, label: string): Promise<void> {
  try {
    const payload = buildBackupPayload(db);
    await saveSafetySnapshot(label, payload);
  } catch {
    // Non-blocking safety snapshot
  }
}

export async function createLocalRecoveryPointApi(
  label = 'Titik Pemulihan Manual'
): Promise<void> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'audit_backup');
  await captureSafetySnapshot(db, label);
}

export interface RestoreSummaryCounts {
  products: number;
  transactions: number;
  members: number;
  branches: number;
  bundles: number;
  siplahOrders: number;
  consignments: number;
  purchases: number;
  distributors: number;
  stockLogs: number;
}

function buildRestoreCounts(db: PosDatabase): RestoreSummaryCounts {
  return {
    products: db.products.length,
    transactions: db.transactions.length,
    members: db.members.length,
    branches: db.branches.length,
    bundles: db.bundles.length,
    siplahOrders: db.siplahOrders.length,
    consignments: db.consignments.length,
    purchases: db.purchases.length,
    distributors: db.distributors.length,
    stockLogs: db.stockLogs.length,
  };
}

export async function downloadBackupApi(): Promise<Record<string, unknown>> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'audit_backup');

  const backupPayload = buildBackupPayload(db);

  recordAuditLog(
    db,
    user,
    'system',
    'Unduh Backup Data',
    `Mengekspor backup database lengkap (${db.products.length} barang, ${db.transactions.length} transaksi, ${db.siplahOrders.length} SIPLah, ${db.consignments.length} konsinyasi)`
  );
  await persistDb(db);
  return backupPayload;
}

export async function restoreBackupApi(
  backupJson: Record<string, unknown>
): Promise<{
  ok: boolean;
  restoredCounts: RestoreSummaryCounts;
}> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'audit_backup');
  if (user.role !== 'owner' && !hasPermission(db, user, 'users_manage')) {
    throw new Error('Pemulihan (Restore) database hanya diizinkan untuk Pemilik (Owner) atau pengelola sistem.');
  }

  // Auto-save current state right before restoring so restore itself is reversible
  await captureSafetySnapshot(db, 'Sebelum Restore Database');

  const applied = applyBackupPayloadToDb(db, backupJson);
  if (!applied.ok) throw new Error(applied.error);

  recordAuditLog(
    db,
    user,
    'system',
    'Restore Database',
    `Memulihkan database dari file backup (${db.products.length} barang, ${db.transactions.length} transaksi, ${db.siplahOrders.length} SIPLah, ${db.consignments.length} konsinyasi)`
  );
  await persistDb(db);
  return {
    ok: true,
    restoredCounts: buildRestoreCounts(db),
  };
}

export async function uploadStorageFileApi(payload: {
  folder: 'backups' | 'imports' | 'attachments';
  fileName: string;
  contentBase64: string;
  contentType: string;
}): Promise<{ file: CloudStorageFileItem }> {
  const { db, user } = await requireActiveContext(false);
  const file = await uploadFileDirectToSupabaseStorage(payload);
  recordAuditLog(
    db,
    user,
    'system',
    'Unggah File Cloud Storage',
    `Mengunggah ${file.name} (${(file.size / 1024).toFixed(1)} KB) ke folder ${file.folder}`
  );
  await persistDb(db);
  return { file };
}

export async function listStorageFilesApi(
  folder: 'backups' | 'imports' | 'attachments' = 'backups'
): Promise<{ enabled: boolean; files: CloudStorageFileItem[] }> {
  await requireActiveContext(false);
  return listFilesDirectFromSupabaseStorage(folder);
}

export async function restoreCloudBackupApi(path: string): Promise<{
  ok: boolean;
  restoredCounts: RestoreSummaryCounts;
}> {
  const { db, user } = await requireActiveContext(false);
  assertPerm(db, user, 'audit_backup');
  if (user.role !== 'owner' && !hasPermission(db, user, 'users_manage')) {
    throw new Error('Pemulihan (Restore) database hanya diizinkan untuk Pemilik (Owner) atau pengelola sistem.');
  }
  const backupJson = await downloadJsonDirectFromSupabaseStorage(path);
  await captureSafetySnapshot(db, 'Sebelum Restore dari Cloud');
  const applied = applyBackupPayloadToDb(db, backupJson);
  if (!applied.ok) throw new Error(applied.error);
  recordAuditLog(
    db,
    user,
    'system',
    'Restore dari Cloud Storage',
    `Memulihkan backup ${path} (${db.products.length} barang, ${db.transactions.length} transaksi, ${db.siplahOrders.length} SIPLah, ${db.consignments.length} konsinyasi)`
  );
  await persistDb(db);
  return {
    ok: true,
    restoredCounts: buildRestoreCounts(db),
  };
}
