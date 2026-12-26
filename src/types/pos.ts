export type UserRole = 'owner' | 'manager' | 'cashier' | 'warehouse';
export type MemberTier = 'regular' | 'silver' | 'gold' | 'platinum';
export type TransactionMemberTier = 'walkin' | MemberTier;
export type PriceMode = 'auto' | 'retail' | 'member' | 'gold' | 'wholesale';
export type AppliedPriceTier = 'retail' | 'member' | 'gold' | 'wholesale';
export type PaymentMethod = 'cash' | 'qris' | 'transfer' | 'card' | 'credit';
export type TransactionStatus = 'completed' | 'voided';
export type TransactionPaymentStatus = 'paid' | 'partial' | 'unpaid';
export type StockLogType =
  | 'sale'
  | 'restock'
  | 'adjustment'
  | 'void_return'
  | 'sales_return'
  | 'distributor_return'
  | 'import'
  | 'transfer_out'
  | 'transfer_in'
  | 'consignment_out'
  | 'consignment_return';
export type ProductType = 'book' | 'atk';

export interface BranchRecord {
  id: string;
  code: string;
  name: string;
  address: string;
  phone: string;
  notes: string;
  isMain: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export function getProductBranchStock(product: Product, branchId?: string): number {
  if (!branchId || branchId === 'all') {
    if (product.branchStocks && Object.keys(product.branchStocks).length > 0) {
      return Object.values(product.branchStocks).reduce((sum, v) => sum + (Number(v) || 0), 0);
    }
    return product.stock;
  }
  if (product.branchStocks && Object.prototype.hasOwnProperty.call(product.branchStocks, branchId)) {
    return Number(product.branchStocks[branchId]) || 0;
  }
  // Fallback for legacy records before branchStocks existed
  return product.branchStocks && Object.keys(product.branchStocks).length > 0 ? 0 : product.stock;
}

export function isBookCategoryName(categoryName: string): boolean {
  const c = (categoryName || '').toLowerCase();
  if (!c) return false;
  // Exclude stationery notebooks & drawing books which belong to ATK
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

export function resolveProductType(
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

export type PermissionKey =
  | 'pos_checkout'
  | 'pos_discount'
  | 'inventory_view'
  | 'inventory_manage'
  | 'inventory_cost'
  | 'stock_adjust'
  | 'members_manage'
  | 'distributors_manage'
  | 'reports_view'
  | 'reports_profit'
  | 'transactions_edit'
  | 'transactions_void'
  | 'receivables_manage'
  | 'returns_manage'
  | 'bundles_manage'
  | 'receipt_settings'
  | 'branches_manage'
  | 'users_manage'
  | 'audit_backup';

export type RolePermissionsMap = Record<UserRole, Record<PermissionKey, boolean>>;

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  branchId?: string; // Empty string / undefined = Akses Semua Cabang (Pusat)
  branchName?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReceiptSettings {
  paperWidth: '58mm' | '80mm';
  headerSubtitle: string;
  footerMessage: string;
  promoMessage: string;
  showCashier: boolean;
  showMember: boolean;
  showSku: boolean;
  showPriceTier: boolean;
  showSavings: boolean;
  showTax: boolean;
  autoCut: boolean;
  copies: number;
}

export type LabelPaperMode = 'thermal' | 'a4';

export type LabelElementType =
  | 'store_name'
  | 'branch_name'
  | 'product_name'
  | 'price_retail'
  | 'price_member'
  | 'price_gold'
  | 'price_wholesale'
  | 'barcode'
  | 'sku'
  | 'shelf_location'
  | 'publisher_brand'
  | 'author_variant'
  | 'category'
  | 'custom_text'
  | 'divider';

export type BarcodeFormat = 'CODE128' | 'EAN13' | 'CODE39';

export interface LabelElement {
  id: string;
  type: LabelElementType;
  visible: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  align: 'left' | 'center' | 'right';
  color: string;
  bgColor?: string;
  prefix?: string;
  suffix?: string;
  customText?: string;
  barcodeFormat?: BarcodeFormat;
  barcodeSource?: 'barcode' | 'sku';
  showBarcodeText?: boolean;
  maxLines?: number;
}

export interface LabelTemplate {
  id: string;
  name: string;
  description?: string;
  paperMode: LabelPaperMode;
  labelWidthMm: number;
  labelHeightMm: number;
  columns: number;
  rowsPerPage?: number;
  gapXMm: number;
  gapYMm: number;
  marginTopMm: number;
  marginLeftMm: number;
  showBorder: boolean;
  borderRadiusMm: number;
  showCutMarks: boolean;
  elements: LabelElement[];
  isPreset?: boolean;
  updatedAt?: string;
}

export interface SkuSettings {
  autoGenerate: boolean;
  atkPrefix: string;
  bookPrefix: string;
  useCategoryCode: boolean;
  separator: '-' | '' | '/';
  digits: 3 | 4 | 5 | 6;
  atkNextNumber: number;
  bookNextNumber: number;
}

export interface StoreConfig {
  name: string;
  tagline?: string;
  address: string;
  phone: string;
  taxRate: number;
  silverThreshold: number;
  goldThreshold: number;
  platinumThreshold: number;
  pointsPerAmount: number;
  seededDemo: boolean;
  receipt: ReceiptSettings;
  skuSettings?: SkuSettings;
  labelTemplates?: LabelTemplate[];
  activeLabelTemplateId?: string;
  permissions: RolePermissionsMap;
  updatedAt: string;
}

export interface CategoryRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UnitRecord {
  id: string;
  code: string;
  name: string;
  conversionNote: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Distributor {
  id: string;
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
  createdAt: string;
  updatedAt: string;
}

export type PurchasePaymentMethod = 'cash' | 'transfer' | 'credit';
export type PurchasePaymentStatus = 'paid' | 'unpaid';

export interface DistributorPurchaseItem {
  productId: string;
  sku: string;
  productName: string;
  unit?: string;
  qty: number;
  unitCost: number;
  lineTotal: number;
}

export interface DistributorPurchase {
  id: string;
  invoiceNumber: string;
  branchId?: string;
  branchName?: string;
  distributorId: string;
  distributorName: string;
  items: DistributorPurchaseItem[];
  subtotal?: number;
  discountAmount?: number;
  totalAmount: number;
  paymentMethod?: PurchasePaymentMethod;
  paymentStatus?: PurchasePaymentStatus;
  dueDate?: string;
  paidAt?: string;
  notes: string;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export interface StockOpnameItem {
  productId: string;
  sku: string;
  productName: string;
  category: string;
  unit: string;
  systemStock: number;
  physicalStock: number;
  diffQty: number;
  costPrice: number;
  diffValue: number;
  note: string;
}

export interface StockOpnameRecord {
  id: string;
  opnameNumber: string;
  branchId?: string;
  branchName?: string;
  location: string;
  categoryFilter: string;
  notes: string;
  items: StockOpnameItem[];
  totalChecked: number;
  matchedCount: number;
  surplusCount: number;
  shortageCount: number;
  totalDiffQty: number;
  totalDiffValue: number;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string; // Barcode / ISBN-13
  name: string;
  productType?: ProductType; // 'book' (Khusus Buku) atau 'atk' (ATK & Kategori Lain)
  category: string;
  publisherBrand?: string; // Penerbit buku atau merek ATK (Gramedia, SiDU, Joyko, Faber-Castell)
  authorVariant?: string; // Pengarang buku atau varian ukuran/warna (Tere Liye, 0.5mm Hitam, 75gsm A4)
  shelfLocation?: string; // Lokasi rak / etalase (Rak F1, Rak B2, Etalase A1)
  unit: string;
  packUnit?: string; // Satuan grosir / pak (pak, lusin, box, dus)
  packConversion?: number; // Jumlah satuan dasar per 1 satuan pak (mis. 12 pcs / lusin)
  distributorId: string;
  distributorName: string;
  costPrice: number;
  priceRetail: number;
  priceMember: number;
  priceGold: number;
  priceWholesale: number;
  wholesaleMinQty: number;
  stock: number; // Total stok gabungan seluruh cabang
  branchStocks?: Record<string, number>; // Stok riil per cabang (key = branchId)
  minStock: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Member {
  id: string;
  memberCode: string;
  name: string;
  tier: MemberTier;
  phone: string;
  email: string;
  address: string;
  notes: string;
  points: number;
  totalSpent: number;
  transactionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionItemRecord {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  category?: string;
  productType?: ProductType;
  unit: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  appliedTier: AppliedPriceTier;
  lineTotal: number;
}

export interface ReceivablePaymentRecord {
  id: string;
  receiptNumber: string;
  amount: number;
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  paidAt: string;
  actorId: string;
  actorName: string;
  note: string;
}

export interface TransactionRecord {
  id: string;
  invoiceNumber: string;
  branchId?: string;
  branchName?: string;
  branchAddress?: string;
  branchPhone?: string;
  cashierId: string;
  cashierName: string;
  memberId: string;
  memberName: string;
  memberTier: TransactionMemberTier;
  priceMode: PriceMode;
  itemCount: number;
  itemsSummary: string;
  items: TransactionItemRecord[];
  subtotal: number;
  discountAmount: number;
  bundleDiscount?: number;
  bundleNames?: string[];
  isPpn?: boolean;
  taxRate: number;
  taxAmount: number;
  grandTotal: number;
  totalCost: number;
  grossProfit: number;
  paymentMethod: PaymentMethod;
  paymentStatus?: TransactionPaymentStatus;
  dueDate?: string;
  remainingBalance?: number;
  receivablePayments?: ReceivablePaymentRecord[];
  amountPaid: number;
  changeAmount: number;
  status: TransactionStatus;
  notes: string;
  editedAt?: string;
  editedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export type CashMovementType = 'expense' | 'cash_in';
export type CashMovementSource = 'drawer' | 'bank_transfer' | 'petty_cash';
export type CashMovementCategory =
  | 'operasional'
  | 'konsumsi'
  | 'transport'
  | 'belanja_kecil'
  | 'setor_pusat'
  | 'tambah_modal'
  | 'lainnya';

export interface CashMovementRecord {
  id: string;
  shiftId?: string;
  shiftNumber?: string;
  branchId: string;
  branchName: string;
  type: CashMovementType;
  source: CashMovementSource;
  category: CashMovementCategory;
  amount: number;
  description: string;
  recipient?: string;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export const CASH_MOVEMENT_SOURCE_LABELS: Record<CashMovementSource, string> = {
  drawer: 'Kas Laci Kasir',
  bank_transfer: 'Rekening Bank / Transfer',
  petty_cash: 'Kas Kecil / Brankas Toko',
};

export const CASH_MOVEMENT_CATEGORY_LABELS: Record<CashMovementCategory, string> = {
  operasional: 'Operasional Toko (Plastik, Kertas Struk, Listrik)',
  konsumsi: 'Konsumsi / Uang Makan Staf',
  transport: 'Ongkir / Kurir / Bensin / Parkir',
  belanja_kecil: 'Belanja Stok Darurat / ATK Kecil',
  setor_pusat: 'Setoran Kas ke Brankas / Pusat',
  tambah_modal: 'Tambah Modal / Pecahan Kembalian',
  lainnya: 'Pengeluaran / Mutasi Lainnya',
};

export interface CashierShiftRecord {
  id: string;
  shiftNumber: string;
  branchId: string;
  branchName: string;
  cashierId: string;
  cashierName: string;
  status: 'open' | 'closed';
  openingCash: number;
  expectedCash: number;
  actualCash: number | null;
  variance: number | null;
  cashSalesTotal: number;
  nonCashSalesTotal: number;
  receivableCashTotal: number;
  cashRefundTotal: number;
  drawerCashInTotal?: number;
  drawerExpenseTotal?: number;
  nonDrawerExpenseTotal?: number;
  qrisSalesTotal?: number;
  transferSalesTotal?: number;
  cardSalesTotal?: number;
  creditSalesTotal?: number;
  grossSalesTotal?: number;
  discountTotal?: number;
  taxTotal?: number;
  transactionCount: number;
  openingNotes: string;
  closingNotes: string;
  openedAt: string;
  closedAt?: string;
}

export type SalesReturnCondition = 'good' | 'damaged';
export type SalesReturnType = 'refund' | 'exchange';
export type SalesRefundMethod = 'cash' | 'qris' | 'transfer' | 'store_credit';

export interface SalesReturnItem {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  condition: SalesReturnCondition;
}

export interface SalesExchangeItem {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

export interface SalesReturnRecord {
  id: string;
  returnNumber: string;
  branchId: string;
  branchName: string;
  transactionId: string;
  invoiceNumber: string;
  memberName: string;
  returnType: SalesReturnType;
  refundMethod: SalesRefundMethod;
  items: SalesReturnItem[];
  exchangeItems: SalesExchangeItem[];
  returnTotal: number;
  exchangeTotal: number;
  netRefund: number;
  reason: string;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export type DistributorReturnCondition = 'damaged' | 'expired' | 'wrong_item' | 'overstock';
export type DistributorReturnSettlement = 'credit_note' | 'cash_refund' | 'replacement';

export interface DistributorReturnItem {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  qty: number;
  unitCost: number;
  lineTotal: number;
  condition: DistributorReturnCondition;
}

export interface DistributorReturnRecord {
  id: string;
  returnNumber: string;
  branchId: string;
  branchName: string;
  distributorId: string;
  distributorName: string;
  purchaseInvoice: string;
  items: DistributorReturnItem[];
  totalAmount: number;
  settlement: DistributorReturnSettlement;
  notes: string;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export type BundleCategory = 'sekolah' | 'atk' | 'buku' | 'musiman';

export interface BundleItemRecord {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  qty: number;
}

export interface BundlePromoRecord {
  id: string;
  code: string;
  barcode: string;
  name: string;
  description: string;
  category: BundleCategory;
  items: BundleItemRecord[];
  normalTotal: number;
  bundlePrice: number;
  startDate?: string;
  endDate?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AuditModule =
  | 'pos'
  | 'sales'
  | 'shift'
  | 'receivable'
  | 'return'
  | 'bundle'
  | 'inventory'
  | 'users'
  | 'system';

export interface AuditLogRecord {
  id: string;
  module: AuditModule;
  action: string;
  summary: string;
  targetId?: string;
  branchId?: string;
  branchName?: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  createdAt: string;
}

export interface StockLogRecord {
  id: string;
  branchId?: string;
  branchName?: string;
  productId: string;
  productName: string;
  type: StockLogType;
  quantityChange: number;
  stockBefore: number;
  stockAfter: number;
  reason: string;
  referenceId: string;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export type SiplahOrderStatus = 'draft' | 'sent' | 'paid' | 'completed' | 'voided';

export type SiplahMarketplace =
  | 'SIPLah Blibli'
  | 'SIPLah TokoLadang'
  | 'SIPLah PesonaEdu'
  | 'SIPLah Eureka'
  | 'SIPLah Inti'
  | 'SIPLah Telkom'
  | 'Lainnya';

export interface SiplahPoEntry {
  id: string;
  keterangan: string;
  serviceFeePercent: number;
  invoiceAmount: number;
  receivedAmount: number;
  serviceFeeAmount: number;
  picName: string;
}

export interface SiplahGoodsItem {
  id: string;
  productId?: string;
  sku?: string;
  name: string;
  qty: number;
  unit: string;
  baseQtyMultiplier: number;
  unitPrice: number;
  subtotal: number;
  deductStock: boolean;
}

export interface SiplahOrderRecord {
  id: string;
  branchId: string;
  branchName: string;
  invoiceNumber: string;
  invoiceDate: string;
  marketplace: SiplahMarketplace;
  schoolName: string;
  schoolMemberId?: string;
  poEntries: SiplahPoEntry[];
  totalSiplahInvoice: number;
  totalReceivedAmount: number;
  totalServiceFee: number;
  servicePpn: number;
  serviceGrandTotal: number;
  goodsItems: SiplahGoodsItem[];
  goodsSubtotal: number;
  goodsPpn: number;
  goodsGrandTotal: number;
  refundAmount: number;
  marketingName: string;
  accountingName: string;
  notes: string;
  status: SiplahOrderStatus;
  stockDeducted: boolean;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export const SIPLAH_STATUS_LABELS: Record<SiplahOrderStatus, string> = {
  draft: 'Draft',
  sent: 'Proses / Dikirim',
  paid: 'Dana Cair',
  completed: 'Selesai',
  voided: 'Dibatalkan',
};

export type ConsignmentStatus = 'active' | 'partial' | 'settled' | 'voided';

export interface ConsignmentItem {
  id: string;
  productId: string;
  sku: string;
  name: string;
  unit: string;
  baseQtyMultiplier: number;
  qtyConsigned: number;
  qtySold: number;
  qtyReturned: number;
  qtyRemaining: number;
  unitPrice: number;
  costPrice: number;
  soldAmount: number;
}

export interface ConsignmentVisitLog {
  id: string;
  visitedAt: string;
  salesName: string;
  totalSoldQty: number;
  totalReturnedQty: number;
  soldAmount: number;
  paymentReceived: number;
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  note: string;
  actorName: string;
}

export interface ConsignmentRecord {
  id: string;
  consignmentNumber: string;
  consignmentDate: string;
  dueDate?: string;
  branchId: string;
  branchName: string;
  partnerStoreName: string;
  partnerPhone: string;
  partnerAddress: string;
  partnerMemberId?: string;
  salesName: string;
  commissionPercent: number;
  items: ConsignmentItem[];
  totalConsignedQty: number;
  totalSoldQty: number;
  totalReturnedQty: number;
  totalRemainingQty: number;
  totalConsignedValue: number;
  grossSoldAmount: number;
  commissionAmount: number;
  netReceivableAmount: number;
  amountPaid: number;
  remainingPayment: number;
  status: ConsignmentStatus;
  visitLogs: ConsignmentVisitLog[];
  notes: string;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export const CONSIGNMENT_STATUS_LABELS: Record<ConsignmentStatus, string> = {
  active: 'Dititipkan',
  partial: 'Sebagian Laku/Retur',
  settled: 'Selesai / Lunas',
  voided: 'Dibatalkan',
};

export interface CartItem {
  product: Product;
  qty: number;
}

export interface BootstrapPayload {
  user: AuthUser;
  store: StoreConfig;
  branches: BranchRecord[];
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
  auditLogs: AuditLogRecord[];
  users: AuthUser[];
}

export const MEMBER_TIER_LABELS: Record<TransactionMemberTier, string> = {
  walkin: 'Pembeli Umum',
  regular: 'Reguler (Eceran)',
  silver: 'Reguler (Eceran)',
  gold: 'Reseller',
  platinum: 'Grosir',
};

export const ACTIVE_MEMBER_TIERS: MemberTier[] = ['regular', 'gold', 'platinum'];

export const APPLIED_TIER_LABELS: Record<AppliedPriceTier, string> = {
  retail: 'Eceran',
  member: 'Member',
  gold: 'Reseller',
  wholesale: 'Grosir',
};

export const PRICE_MODE_LABELS: Record<PriceMode, string> = {
  auto: 'Otomatis',
  retail: 'Eceran',
  member: 'Member',
  gold: 'Reseller',
  wholesale: 'Grosir',
};

export const ACTIVE_PRICE_MODES: PriceMode[] = ['auto', 'retail', 'gold', 'wholesale'];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Tunai',
  qris: 'QRIS',
  transfer: 'Transfer Bank',
  card: 'Kartu Debit / Kredit',
  credit: 'Tempo / Piutang B2B',
};

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Pemilik (Owner)',
  manager: 'Manajer',
  cashier: 'Kasir',
  warehouse: 'Admin Gudang',
};

export const STOCK_LOG_LABELS: Record<StockLogType, string> = {
  sale: 'Penjualan',
  restock: 'Stok Masuk',
  adjustment: 'Penyesuaian / Opname',
  void_return: 'Void Nota',
  sales_return: 'Retur Penjualan',
  distributor_return: 'Retur Distributor',
  import: 'Import Excel',
  transfer_out: 'Transfer Keluar',
  transfer_in: 'Transfer Masuk',
  consignment_out: 'Titip Konsinyasi Keluar',
  consignment_return: 'Retur Konsinyasi Masuk',
};

export const BUNDLE_CATEGORY_LABELS: Record<BundleCategory, string> = {
  sekolah: 'Paket Sekolah',
  atk: 'Paket ATK',
  buku: 'Paket Buku',
  musiman: 'Promo Musiman',
};

export const AUDIT_MODULE_LABELS: Record<AuditModule, string> = {
  pos: 'Kasir POS',
  sales: 'Data Penjualan',
  shift: 'Shift Kasir',
  receivable: 'Piutang B2B',
  return: 'Retur & Tukar',
  bundle: 'Paket Bundling',
  inventory: 'Stok & Produk',
  users: 'User & Akses',
  system: 'Sistem & Backup',
};

export const PERMISSION_DEFINITIONS: Array<{
  key: PermissionKey;
  label: string;
  description: string;
}> = [
  { key: 'pos_checkout', label: 'Terminal Kasir & Shift', description: 'Membuka kasir, buka/tutup shift & memproses penjualan' },
  { key: 'pos_discount', label: 'Diskon & Override Harga', description: 'Memberi diskon manual & mengubah skema harga di kasir' },
  { key: 'inventory_view', label: 'Lihat Katalog Stok', description: 'Melihat daftar barang & stok real-time' },
  { key: 'inventory_manage', label: 'Kelola Produk & Excel', description: 'Tambah/edit produk, multi-harga & import Excel' },
  { key: 'inventory_cost', label: 'Akses Harga Modal (HPP)', description: 'Melihat dan mengubah harga beli/HPP barang' },
  { key: 'stock_adjust', label: 'Stok Masuk, Transfer & Opname', description: 'Mencatat restok, pembelian distributor, transfer cabang & opname' },
  { key: 'members_manage', label: 'Kelola Member', description: 'Daftar, ubah level, dan kelola data member' },
  { key: 'distributors_manage', label: 'Kelola Distributor', description: 'Tambah/ubah data supplier & faktur pembelian' },
  { key: 'reports_view', label: 'Laporan & Ekspor PDF', description: 'Melihat riwayat transaksi & cetak laporan PDF' },
  { key: 'reports_profit', label: 'Analisis Laba Kotor', description: 'Melihat grafik dan nominal laba kotor & margin' },
  { key: 'transactions_edit', label: 'Edit Transaksi Penjualan', description: 'Mengubah item, pelanggan, metode bayar, diskon & PPN di menu Penjualan' },
  { key: 'transactions_void', label: 'Batalkan Transaksi (Void)', description: 'Membatalkan struk dan mengembalikan stok' },
  { key: 'receivables_manage', label: 'Kelola Piutang & Cicilan B2B', description: 'Mencatat pembayaran cicilan/pelunasan nota tempo instansi & sekolah' },
  { key: 'returns_manage', label: 'Retur & Tukar Barang', description: 'Memproses retur penjualan, tukar barang & retur ke distributor' },
  { key: 'bundles_manage', label: 'Kelola Paket Bundling & Promo', description: 'Membuat dan mengatur paket bundling sekolah/ATK & harga promo' },
  { key: 'receipt_settings', label: 'Pengaturan Nota & Printer', description: 'Mengatur desain struk & printer Bluetooth' },
  { key: 'branches_manage', label: 'Kelola Cabang Toko', description: 'Menambah, mengubah, dan menonaktifkan cabang penjualan' },
  { key: 'users_manage', label: 'Kelola User & Hak Akses', description: 'Mendaftarkan/edit akun pengguna, penempatan cabang & hak akses peran' },
  { key: 'audit_backup', label: 'Log Audit & Backup/Restore', description: 'Melihat riwayat audit sensitif serta mengunduh/memulihkan backup database' },
];
