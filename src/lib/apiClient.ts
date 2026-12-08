import {
  AuthUser,
  BootstrapPayload,
  BranchRecord,
  BundleCategory,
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
  DistributorReturnRecord,
  DistributorReturnSettlement,
  LabelTemplate,
  Member,
  MemberTier,
  PaymentMethod,
  PriceMode,
  Product,
  ProductType,
  PurchasePaymentMethod,
  ReceiptSettings,
  ReceivablePaymentRecord,
  RolePermissionsMap,
  SalesRefundMethod,
  SalesReturnCondition,
  SalesReturnRecord,
  SalesReturnType,
  StockOpnameRecord,
  StoreConfig,
  TransactionRecord,
  UnitRecord,
  UserRole,
} from '../types/pos';
import { ExcelProductRow } from './excelImport';

// Session token is held strictly in JS memory (never localStorage or sessionStorage)
let sessionToken: string | null = null;
let tokenProvider: (() => Promise<string | null>) | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
  if (!token) {
    tokenProvider = null;
  }
}

export function setSessionTokenProvider(provider: (() => Promise<string | null>) | null): void {
  tokenProvider = provider;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (tokenProvider) {
    try {
      const fresh = await tokenProvider();
      if (fresh) sessionToken = fresh;
    } catch {
      // Fall back to current in-memory token if provider fails transiently
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Permintaan gagal (${res.status}).`);
  }
  return data as T;
}

export async function fetchAuthStatus(): Promise<{
  needsSetup: boolean;
  storeName: string;
  supabaseEnabled?: boolean;
}> {
  return apiRequest('/api/auth/status');
}

export async function loginWithSupabaseToken(
  accessToken: string,
  options?: {
    storeName?: string;
    displayName?: string;
    restoreBackup?: Record<string, unknown>;
  }
): Promise<{ token: string; data: BootstrapPayload }> {
  setSessionToken(accessToken);
  const res = await apiRequest<{ token: string; data: BootstrapPayload }>(
    '/api/auth/supabase/session',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        storeName: options?.storeName,
        displayName: options?.displayName,
        restoreBackup: options?.restoreBackup,
      }),
    }
  );
  setSessionToken(res.token);
  return res;
}

export async function setupOwnerAccount(payload: {
  username: string;
  displayName: string;
  storeName: string;
  password: string;
  restoreBackup?: Record<string, unknown>;
}): Promise<{ token: string; data: BootstrapPayload }> {
  setSessionTokenProvider(null);
  const res = await apiRequest<{ token: string; data: BootstrapPayload }>('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setSessionToken(res.token);
  return res;
}

export async function loginWithCredentials(payload: {
  username: string;
  password: string;
}): Promise<{ token: string; data: BootstrapPayload }> {
  setSessionTokenProvider(null);
  const res = await apiRequest<{ token: string; data: BootstrapPayload }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setSessionToken(res.token);
  return res;
}

export async function fetchWorkspaceState(): Promise<BootstrapPayload> {
  return apiRequest('/api/state');
}

export async function seedDemoStore(): Promise<BootstrapPayload> {
  return apiRequest('/api/store/seed-demo', { method: 'POST' });
}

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

export async function saveProductApi(payload: ProductPayload, id?: string): Promise<{ product: Product }> {
  return apiRequest(id ? `/api/products/${id}` : '/api/products', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteProductApi(id: string): Promise<void> {
  await apiRequest(`/api/products/${id}`, { method: 'DELETE' });
}

export async function importExcelProductsApi(
  rows: ExcelProductRow[],
  branchId?: string
): Promise<{ createdCount: number; updatedCount: number }> {
  return apiRequest('/api/products/import', {
    method: 'POST',
    body: JSON.stringify({ rows, branchId }),
  });
}

export async function adjustProductStockApi(
  productId: string,
  payload: { type: 'restock' | 'adjustment'; quantityChange: number; reason: string; branchId?: string }
): Promise<{ product: Product }> {
  return apiRequest(`/api/products/${productId}/adjust-stock`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function transferBranchStockApi(payload: {
  productId: string;
  fromBranchId: string;
  toBranchId: string;
  qty: number;
  notes?: string;
}): Promise<{ product: Product; referenceId: string }> {
  return apiRequest('/api/stock/transfer', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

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
  return apiRequest(id ? `/api/branches/${id}` : '/api/branches', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteBranchApi(id: string): Promise<void> {
  await apiRequest(`/api/branches/${id}`, { method: 'DELETE' });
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
  return apiRequest(id ? `/api/distributors/${id}` : '/api/distributors', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteDistributorApi(id: string): Promise<void> {
  await apiRequest(`/api/distributors/${id}`, { method: 'DELETE' });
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
  return apiRequest(id ? `/api/categories/${id}` : '/api/categories', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteCategoryApi(id: string): Promise<void> {
  await apiRequest(`/api/categories/${id}`, { method: 'DELETE' });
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
  return apiRequest(id ? `/api/units/${id}` : '/api/units', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteUnitApi(id: string): Promise<void> {
  await apiRequest(`/api/units/${id}`, { method: 'DELETE' });
}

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
  return apiRequest('/api/distributors/purchases', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function markPurchasePaidApi(
  purchaseId: string
): Promise<{ purchase: DistributorPurchase }> {
  return apiRequest(`/api/distributors/purchases/${purchaseId}/pay`, {
    method: 'POST',
  });
}

export async function createStockOpnameApi(payload: {
  branchId?: string;
  opnameNumber?: string;
  location: string;
  categoryFilter: string;
  notes: string;
  items: Array<{ productId: string; physicalStock: number; note?: string }>;
}): Promise<{ opname: StockOpnameRecord }> {
  return apiRequest('/api/stock-opname', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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

export async function saveMemberApi(payload: MemberPayload, id?: string): Promise<{ member: Member }> {
  return apiRequest(id ? `/api/members/${id}` : '/api/members', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteMemberApi(id: string): Promise<void> {
  await apiRequest(`/api/members/${id}`, { method: 'DELETE' });
}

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
  return apiRequest('/api/transactions/checkout', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function voidTransactionApi(
  transactionId: string,
  reason: string
): Promise<{ transaction: TransactionRecord }> {
  return apiRequest(`/api/transactions/${transactionId}/void`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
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
  return apiRequest(`/api/transactions/${transactionId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function updateStoreSettingsApi(payload: {
  name: string;
  address: string;
  phone: string;
  taxRate: number;
  silverThreshold: number;
  goldThreshold: number;
  platinumThreshold: number;
  pointsPerAmount: number;
}): Promise<{ store: StoreConfig }> {
  return apiRequest('/api/store/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function updateReceiptSettingsApi(
  payload: ReceiptSettings & { storeName?: string; storeAddress?: string; storePhone?: string }
): Promise<{ store: StoreConfig }> {
  return apiRequest('/api/store/receipt', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function updateLabelTemplatesApi(payload: {
  labelTemplates: LabelTemplate[];
  activeLabelTemplateId: string;
}): Promise<{ store: StoreConfig }> {
  return apiRequest('/api/store/label-templates', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function updateRolePermissionsApi(
  permissions: RolePermissionsMap
): Promise<{ store: StoreConfig }> {
  return apiRequest('/api/store/permissions', {
    method: 'PUT',
    body: JSON.stringify({ permissions }),
  });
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
  return apiRequest(id ? `/api/users/${id}` : '/api/users', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteUserAccountApi(id: string): Promise<void> {
  await apiRequest(`/api/users/${id}`, { method: 'DELETE' });
}

// Shifts
export async function openShiftApi(payload: {
  branchId?: string;
  openingCash: number;
  openingNotes: string;
}): Promise<{ shift: CashierShiftRecord }> {
  return apiRequest('/api/shifts/open', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function closeShiftApi(
  shiftId: string,
  payload: { actualCash: number; closingNotes: string }
): Promise<{ shift: CashierShiftRecord }> {
  return apiRequest(`/api/shifts/${shiftId}/close`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// Cash Movements (Pengeluaran / Saldo Keluar & Kas Masuk)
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
  return apiRequest('/api/cash-movements', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteCashMovementApi(id: string): Promise<void> {
  await apiRequest(`/api/cash-movements/${id}`, { method: 'DELETE' });
}

// B2B Receivables
export async function payReceivableApi(
  transactionId: string,
  payload: {
    amount: number;
    paymentMethod: Exclude<PaymentMethod, 'credit'>;
    note: string;
  }
): Promise<{ transaction: TransactionRecord; payment: ReceivablePaymentRecord }> {
  return apiRequest(`/api/transactions/${transactionId}/pay-receivable`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// Returns
export async function createSalesReturnApi(payload: {
  transactionId: string;
  returnType: SalesReturnType;
  refundMethod: SalesRefundMethod;
  items: Array<{ productId: string; qty: number; condition: SalesReturnCondition }>;
  exchangeItems?: Array<{ productId: string; qty: number }>;
  reason: string;
}): Promise<{ salesReturn: SalesReturnRecord }> {
  return apiRequest('/api/returns/sales', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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
  return apiRequest('/api/returns/distributor', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// Bundles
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
  return apiRequest(id ? `/api/bundles/${id}` : '/api/bundles', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteBundleApi(id: string): Promise<void> {
  await apiRequest(`/api/bundles/${id}`, { method: 'DELETE' });
}

// System Backup & Restore
export async function downloadBackupApi(): Promise<Record<string, unknown>> {
  return apiRequest('/api/system/backup', { method: 'GET' });
}

export async function restoreBackupApi(
  backupJson: Record<string, unknown>
): Promise<{
  ok: boolean;
  restoredCounts: { products: number; transactions: number; members: number; branches: number };
}> {
  return apiRequest('/api/system/restore', {
    method: 'POST',
    body: JSON.stringify(backupJson),
  });
}

// Supabase Storage (Cloud Backup & File Upload)
export interface CloudStorageFileItem {
  name: string;
  path: string;
  folder: string;
  size: number;
  contentType: string;
  createdAt: string;
}

export async function uploadStorageFileApi(payload: {
  folder: 'backups' | 'imports' | 'attachments';
  fileName: string;
  contentBase64: string;
  contentType: string;
}): Promise<{ file: CloudStorageFileItem }> {
  return apiRequest('/api/storage/upload', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listStorageFilesApi(
  folder: 'backups' | 'imports' | 'attachments' = 'backups'
): Promise<{ enabled: boolean; files: CloudStorageFileItem[] }> {
  return apiRequest(`/api/storage/files?folder=${encodeURIComponent(folder)}`, {
    method: 'GET',
  });
}

export async function restoreCloudBackupApi(path: string): Promise<{
  ok: boolean;
  restoredCounts: { products: number; transactions: number; members: number; branches: number };
}> {
  return apiRequest('/api/storage/restore', {
    method: 'POST',
    body: JSON.stringify({ path }),
  });
}
