import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabaseClientSync,
  isSupabaseClientConfigured,
  SUPABASE_STORAGE_BUCKET,
  SUPABASE_STORE_ID,
} from './supabase';

const LOCAL_FALLBACK_KEY = 'kasirnusa_local_store_v1';

export interface CloudStorageFileItem {
  name: string;
  path: string;
  folder: string;
  size: number;
  contentType: string;
  createdAt: string;
}

export interface StaffLoginRpcResult {
  token: string;
  userId: string;
  username: string;
  displayName: string;
  role: 'owner' | 'manager' | 'cashier' | 'warehouse';
  branchId: string;
  branchName: string;
}

function toNullableDate(val?: string | null): string | null {
  if (!val || typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 10);
}

function toTimestamp(val?: string | null): string {
  if (val && typeof val === 'string' && !Number.isNaN(Date.parse(val))) {
    return val;
  }
  return new Date().toISOString();
}

export function loadLocalFallbackStore(): Record<string, unknown> | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function saveLocalFallbackStore(snapshot: Record<string, unknown>): void {
  try {
    window.localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota errors in private browsing
  }
}

export async function fetchStoreStatusFromSupabase(): Promise<{
  needsSetup: boolean;
  storeName: string;
  supabaseEnabled: boolean;
}> {
  const client = getSupabaseClientSync();
  if (!client) {
    const local = loadLocalFallbackStore();
    const users = Array.isArray(local?.users) ? local.users : [];
    const storeName =
      typeof (local?.store as { name?: unknown } | undefined)?.name === 'string'
        ? (local!.store as { name: string }).name
        : 'Toko Buku & ATK KasirNusa';
    return {
      needsSetup: users.length === 0,
      storeName,
      supabaseEnabled: false,
    };
  }

  try {
    const { data, error } = await client.rpc('kasirnusa_get_store_status');
    if (!error && data && typeof data === 'object') {
      const obj = data as { needsSetup?: boolean; storeName?: string };
      return {
        needsSetup: Boolean(obj.needsSetup),
        storeName: obj.storeName || 'Toko Buku & ATK KasirNusa',
        supabaseEnabled: true,
      };
    }
  } catch {
    // If RPC hasn't been executed in SQL Editor yet, still keep Supabase Auth tabs available
  }

  return {
    needsSetup: false,
    storeName: 'Toko Buku & ATK KasirNusa',
    supabaseEnabled: true,
  };
}

export async function registerOwnerViaRpc(payload: {
  storeName: string;
  displayName: string;
  username: string;
  password: string;
}): Promise<StaffLoginRpcResult> {
  const client = getSupabaseClientSync();
  if (!client) {
    throw new Error('Supabase belum dikonfigurasi.');
  }

  const { data, error } = await client.rpc('kasirnusa_register_owner', {
    p_store_name: payload.storeName.trim(),
    p_display_name: payload.displayName.trim(),
    p_username: payload.username.trim(),
    p_password: payload.password,
  });

  if (error) {
    if (error.message?.includes('kasirnusa_register_owner')) {
      throw new Error(
        'Fungsi pendaftaran pemilik via username belum aktif di Supabase. Jalankan ulang file supabase/schema.sql di Supabase SQL Editor.'
      );
    }
    throw new Error(error.message || 'Gagal mendaftarkan akun pemilik.');
  }

  const res = data as StaffLoginRpcResult | null;
  if (!res?.token || !res?.userId) {
    throw new Error('Gagal membuat sesi akun pemilik.');
  }
  return res;
}

export async function staffLoginViaRpc(
  username: string,
  password: string
): Promise<StaffLoginRpcResult> {
  const client = getSupabaseClientSync();
  if (!client) {
    throw new Error('Supabase belum dikonfigurasi.');
  }
  const { data, error } = await client.rpc('kasirnusa_staff_login', {
    p_username: username.trim(),
    p_password: password,
  });

  if (error) {
    if (error.message?.includes('kasirnusa_staff_login')) {
      throw new Error(
        'Fungsi login belum aktif di Supabase. Jalankan ulang file supabase/schema.sql di Supabase SQL Editor.'
      );
    }
    throw new Error(error.message || 'Username atau kata sandi tidak valid.');
  }

  const res = data as StaffLoginRpcResult | null;
  if (!res?.token || !res?.userId) {
    throw new Error('Username atau kata sandi tidak valid.');
  }
  return res;
}

export async function staffLogoutViaRpc(token: string): Promise<void> {
  const client = getSupabaseClientSync();
  if (!client || !token) return;
  try {
    await client.rpc('kasirnusa_staff_logout', { p_token: token });
  } catch {
    // Ignore logout RPC errors
  }
}

export async function setUserPasswordViaRpc(
  userId: string,
  password: string,
  staffToken?: string | null
): Promise<void> {
  const client = getSupabaseClientSync();
  if (!client) return;
  const { error } = await client.rpc('kasirnusa_set_user_password', {
    p_user_id: userId,
    p_password: password,
    p_staff_token: staffToken || null,
  });
  if (error) {
    throw new Error(
      error.message?.includes('kasirnusa_set_user_password')
        ? 'Jalankan ulang supabase/schema.sql di Supabase SQL Editor untuk mengaktifkan penyimpanan kata sandi staf.'
        : error.message || 'Gagal menyimpan kata sandi pengguna.'
    );
  }
}

async function reconstructFromNormalizedTables(
  client: SupabaseClient
): Promise<Record<string, unknown> | null> {
  const { data: storeRow, error: storeErr } = await client
    .from('stores')
    .select('*')
    .eq('id', SUPABASE_STORE_ID)
    .maybeSingle();

  if (storeErr || !storeRow) return null;

  const [
    branchesRes,
    usersRes,
    categoriesRes,
    unitsRes,
    distributorsRes,
    productsRes,
    branchStocksRes,
    membersRes,
    shiftsRes,
    cashMovementsRes,
    transactionsRes,
    txItemsRes,
    receivablesRes,
    purchasesRes,
    purchaseItemsRes,
    opnamesRes,
    opnameItemsRes,
    stockLogsRes,
    salesReturnsRes,
    salesReturnItemsRes,
    salesExchangeItemsRes,
    distReturnsRes,
    distReturnItemsRes,
    bundlesRes,
    bundleItemsRes,
    auditLogsRes,
  ] = await Promise.all([
    client.from('branches').select('*').eq('store_id', SUPABASE_STORE_ID),
    client
      .from('app_users')
      .select('id, store_id, auth_user_id, username, email, display_name, role, branch_id, branch_name, active, created_at, updated_at')
      .eq('store_id', SUPABASE_STORE_ID),
    client.from('categories').select('*').eq('store_id', SUPABASE_STORE_ID),
    client.from('units').select('*').eq('store_id', SUPABASE_STORE_ID),
    client.from('distributors').select('*').eq('store_id', SUPABASE_STORE_ID),
    client.from('products').select('*').eq('store_id', SUPABASE_STORE_ID),
    client.from('product_branch_stocks').select('*'),
    client.from('members').select('*').eq('store_id', SUPABASE_STORE_ID),
    client.from('cashier_shifts').select('*').eq('store_id', SUPABASE_STORE_ID).order('opened_at', { ascending: false }),
    client.from('cash_movements').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }),
    client.from('transactions').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }),
    client.from('transaction_items').select('*'),
    client.from('receivable_payments').select('*'),
    client.from('purchases').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }),
    client.from('purchase_items').select('*'),
    client.from('stock_opnames').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }),
    client.from('stock_opname_items').select('*'),
    client.from('stock_logs').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }),
    client.from('sales_returns').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }),
    client.from('sales_return_items').select('*'),
    client.from('sales_exchange_items').select('*'),
    client.from('distributor_returns').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }),
    client.from('distributor_return_items').select('*'),
    client.from('bundles').select('*').eq('store_id', SUPABASE_STORE_ID),
    client.from('bundle_items').select('*'),
    client.from('audit_logs').select('*').eq('store_id', SUPABASE_STORE_ID).order('created_at', { ascending: false }).limit(500),
  ]);

  const branchStockMap = new Map<string, Record<string, number>>();
  for (const row of branchStocksRes.data || []) {
    const m = branchStockMap.get(row.product_id) || {};
    m[row.branch_id] = Number(row.stock) || 0;
    branchStockMap.set(row.product_id, m);
  }

  const txItemsMap = new Map<string, unknown[]>();
  for (const item of txItemsRes.data || []) {
    const arr = txItemsMap.get(item.transaction_id) || [];
    arr.push({
      id: item.id,
      productId: item.product_id || '',
      sku: item.sku,
      productName: item.product_name,
      category: item.category || '',
      productType: item.product_type || 'atk',
      unit: item.unit,
      qty: Number(item.qty) || 0,
      unitPrice: Number(item.unit_price) || 0,
      costPrice: Number(item.cost_price) || 0,
      appliedTier: item.applied_tier || 'retail',
      lineTotal: Number(item.line_total) || 0,
    });
    txItemsMap.set(item.transaction_id, arr);
  }

  const recPayMap = new Map<string, unknown[]>();
  for (const pay of receivablesRes.data || []) {
    const arr = recPayMap.get(pay.transaction_id) || [];
    arr.push({
      id: pay.id,
      receiptNumber: pay.receipt_number,
      amount: Number(pay.amount) || 0,
      paymentMethod: pay.payment_method,
      paidAt: pay.paid_at,
      actorId: pay.actor_id || '',
      actorName: pay.actor_name,
      note: pay.note || '',
    });
    recPayMap.set(pay.transaction_id, arr);
  }

  const poItemsMap = new Map<string, unknown[]>();
  for (const item of purchaseItemsRes.data || []) {
    const arr = poItemsMap.get(item.purchase_id) || [];
    arr.push({
      productId: item.product_id || '',
      sku: item.sku,
      productName: item.product_name,
      unit: item.unit || 'pcs',
      qty: Number(item.qty) || 0,
      unitCost: Number(item.unit_cost) || 0,
      lineTotal: Number(item.line_total) || 0,
    });
    poItemsMap.set(item.purchase_id, arr);
  }

  const opItemsMap = new Map<string, unknown[]>();
  for (const item of opnameItemsRes.data || []) {
    const arr = opItemsMap.get(item.opname_id) || [];
    arr.push({
      productId: item.product_id || '',
      sku: item.sku,
      productName: item.product_name,
      category: item.category || '',
      unit: item.unit || 'pcs',
      systemStock: Number(item.system_stock) || 0,
      physicalStock: Number(item.physical_stock) || 0,
      diffQty: Number(item.diff_qty) || 0,
      costPrice: Number(item.cost_price) || 0,
      diffValue: Number(item.diff_value) || 0,
      note: item.note || '',
    });
    opItemsMap.set(item.opname_id, arr);
  }

  const srItemsMap = new Map<string, unknown[]>();
  for (const item of salesReturnItemsRes.data || []) {
    const arr = srItemsMap.get(item.sales_return_id) || [];
    arr.push({
      productId: item.product_id || '',
      sku: item.sku,
      productName: item.product_name,
      unit: item.unit || 'pcs',
      qty: Number(item.qty) || 0,
      unitPrice: Number(item.unit_price) || 0,
      lineTotal: Number(item.line_total) || 0,
      condition: item.condition || 'good',
    });
    srItemsMap.set(item.sales_return_id, arr);
  }

  const sxItemsMap = new Map<string, unknown[]>();
  for (const item of salesExchangeItemsRes.data || []) {
    const arr = sxItemsMap.get(item.sales_return_id) || [];
    arr.push({
      productId: item.product_id || '',
      sku: item.sku,
      productName: item.product_name,
      unit: item.unit || 'pcs',
      qty: Number(item.qty) || 0,
      unitPrice: Number(item.unit_price) || 0,
      lineTotal: Number(item.line_total) || 0,
    });
    sxItemsMap.set(item.sales_return_id, arr);
  }

  const drItemsMap = new Map<string, unknown[]>();
  for (const item of distReturnItemsRes.data || []) {
    const arr = drItemsMap.get(item.distributor_return_id) || [];
    arr.push({
      productId: item.product_id || '',
      sku: item.sku,
      productName: item.product_name,
      unit: item.unit || 'pcs',
      qty: Number(item.qty) || 0,
      unitCost: Number(item.unit_cost) || 0,
      lineTotal: Number(item.line_total) || 0,
      condition: item.condition || 'damaged',
    });
    drItemsMap.set(item.distributor_return_id, arr);
  }

  const bundleItemsMap = new Map<string, unknown[]>();
  for (const item of bundleItemsRes.data || []) {
    const arr = bundleItemsMap.get(item.bundle_id) || [];
    arr.push({
      productId: item.product_id || '',
      sku: item.sku,
      productName: item.product_name,
      unit: item.unit || 'pcs',
      qty: Number(item.qty) || 0,
    });
    bundleItemsMap.set(item.bundle_id, arr);
  }

  return {
    store: {
      name: storeRow.name,
      address: storeRow.address || '',
      phone: storeRow.phone || '',
      taxRate: Number(storeRow.tax_rate) || 0,
      silverThreshold: Number(storeRow.silver_threshold) || 300000,
      goldThreshold: Number(storeRow.gold_threshold) || 1500000,
      platinumThreshold: Number(storeRow.platinum_threshold) || 4000000,
      pointsPerAmount: Number(storeRow.points_per_amount) || 10000,
      seededDemo: Boolean(storeRow.seeded_demo),
      receipt: storeRow.receipt_settings || {},
      labelTemplates: Array.isArray(storeRow.label_templates) ? storeRow.label_templates : undefined,
      activeLabelTemplateId: storeRow.active_label_template_id || undefined,
      permissions: storeRow.role_permissions || {},
      updatedAt: storeRow.updated_at,
    },
    branches: (branchesRes.data || []).map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      address: b.address || '',
      phone: b.phone || '',
      notes: b.notes || '',
      isMain: Boolean(b.is_main),
      active: Boolean(b.active),
      createdAt: b.created_at,
      updatedAt: b.updated_at,
    })),
    users: (usersRes.data || []).map((u) => ({
      id: u.id,
      supabaseAuthId: u.auth_user_id || undefined,
      username: u.username,
      email: u.email || undefined,
      displayName: u.display_name,
      role: u.role,
      branchId: u.branch_id || undefined,
      branchName: u.branch_name || undefined,
      active: Boolean(u.active),
      createdAt: u.created_at,
      updatedAt: u.updated_at,
    })),
    categories: (categoriesRes.data || []).map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      description: c.description || '',
      active: Boolean(c.active),
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    })),
    units: (unitsRes.data || []).map((u) => ({
      id: u.id,
      code: u.code,
      name: u.name,
      conversionNote: u.conversion_note || '',
      active: Boolean(u.active),
      createdAt: u.created_at,
      updatedAt: u.updated_at,
    })),
    distributors: (distributorsRes.data || []).map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      contactPerson: d.contact_person || '',
      phone: d.phone || '',
      email: d.email || '',
      address: d.address || '',
      supplyCategory: d.supply_category || '',
      paymentTerms: d.payment_terms || '',
      notes: d.notes || '',
      active: Boolean(d.active),
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    })),
    products: (productsRes.data || []).map((p) => ({
      id: p.id,
      sku: p.sku,
      barcode: p.barcode || '',
      name: p.name,
      productType: p.product_type || 'atk',
      category: p.category,
      publisherBrand: p.publisher_brand || '',
      authorVariant: p.author_variant || '',
      shelfLocation: p.shelf_location || '',
      unit: p.unit,
      packUnit: p.pack_unit || '',
      packConversion: Number(p.pack_conversion) || 1,
      distributorId: p.distributor_id || '',
      distributorName: p.distributor_name || '',
      costPrice: Number(p.cost_price) || 0,
      priceRetail: Number(p.price_retail) || 0,
      priceMember: Number(p.price_member) || 0,
      priceGold: Number(p.price_gold) || 0,
      priceWholesale: Number(p.price_wholesale) || 0,
      wholesaleMinQty: Number(p.wholesale_min_qty) || 12,
      stock: Number(p.stock) || 0,
      branchStocks: branchStockMap.get(p.id) || {},
      minStock: Number(p.min_stock) || 0,
      active: Boolean(p.active),
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    })),
    members: (membersRes.data || []).map((m) => ({
      id: m.id,
      memberCode: m.member_code,
      name: m.name,
      tier: m.tier,
      phone: m.phone || '',
      email: m.email || '',
      address: m.address || '',
      notes: m.notes || '',
      points: Number(m.points) || 0,
      totalSpent: Number(m.total_spent) || 0,
      transactionCount: Number(m.transaction_count) || 0,
      createdAt: m.created_at,
      updatedAt: m.updated_at,
    })),
    shifts: (shiftsRes.data || []).map((s) => ({
      id: s.id,
      shiftNumber: s.shift_number,
      branchId: s.branch_id || '',
      branchName: s.branch_name || '',
      cashierId: s.cashier_id || '',
      cashierName: s.cashier_name,
      status: s.status,
      openingCash: Number(s.opening_cash) || 0,
      expectedCash: Number(s.expected_cash) || 0,
      actualCash: s.actual_cash === null ? null : Number(s.actual_cash),
      variance: s.variance === null ? null : Number(s.variance),
      cashSalesTotal: Number(s.cash_sales_total) || 0,
      nonCashSalesTotal: Number(s.non_cash_sales_total) || 0,
      receivableCashTotal: Number(s.receivable_cash_total) || 0,
      cashRefundTotal: Number(s.cash_refund_total) || 0,
      drawerCashInTotal: Number(s.drawer_cash_in_total) || 0,
      drawerExpenseTotal: Number(s.drawer_expense_total) || 0,
      nonDrawerExpenseTotal: Number(s.non_drawer_expense_total) || 0,
      qrisSalesTotal: Number(s.qris_sales_total) || 0,
      transferSalesTotal: Number(s.transfer_sales_total) || 0,
      cardSalesTotal: Number(s.card_sales_total) || 0,
      creditSalesTotal: Number(s.credit_sales_total) || 0,
      grossSalesTotal: Number(s.gross_sales_total) || 0,
      discountTotal: Number(s.discount_total) || 0,
      taxTotal: Number(s.tax_total) || 0,
      transactionCount: Number(s.transaction_count) || 0,
      openingNotes: s.opening_notes || '',
      closingNotes: s.closing_notes || '',
      openedAt: s.opened_at,
      closedAt: s.closed_at || undefined,
    })),
    cashMovements: (cashMovementsRes.data || []).map((cm) => ({
      id: cm.id,
      shiftId: cm.shift_id || undefined,
      shiftNumber: cm.shift_number || undefined,
      branchId: cm.branch_id || '',
      branchName: cm.branch_name || '',
      type: cm.type,
      source: cm.source,
      category: cm.category,
      amount: Number(cm.amount) || 0,
      description: cm.description,
      recipient: cm.recipient || undefined,
      actorId: cm.actor_id || '',
      actorName: cm.actor_name,
      createdAt: cm.created_at,
    })),
    transactions: (transactionsRes.data || []).map((t) => ({
      id: t.id,
      invoiceNumber: t.invoice_number,
      branchId: t.branch_id || '',
      branchName: t.branch_name || '',
      branchAddress: t.branch_address || '',
      branchPhone: t.branch_phone || '',
      cashierId: t.cashier_id || '',
      cashierName: t.cashier_name,
      memberId: t.member_id || '',
      memberName: t.member_name || 'Pembeli Umum',
      memberTier: t.member_tier || 'walkin',
      priceMode: t.price_mode || 'auto',
      itemCount: Number(t.item_count) || 0,
      itemsSummary: t.items_summary || '',
      items: txItemsMap.get(t.id) || [],
      subtotal: Number(t.subtotal) || 0,
      discountAmount: Number(t.discount_amount) || 0,
      bundleDiscount: Number(t.bundle_discount) || 0,
      bundleNames: Array.isArray(t.bundle_names) ? t.bundle_names : [],
      isPpn: Boolean(t.is_ppn),
      taxRate: Number(t.tax_rate) || 0,
      taxAmount: Number(t.tax_amount) || 0,
      grandTotal: Number(t.grand_total) || 0,
      totalCost: Number(t.total_cost) || 0,
      grossProfit: Number(t.gross_profit) || 0,
      paymentMethod: t.payment_method,
      paymentStatus: t.payment_status || 'paid',
      dueDate: t.due_date || undefined,
      remainingBalance: Number(t.remaining_balance) || 0,
      receivablePayments: recPayMap.get(t.id) || [],
      amountPaid: Number(t.amount_paid) || 0,
      changeAmount: Number(t.change_amount) || 0,
      status: t.status || 'completed',
      notes: t.notes || '',
      editedAt: t.edited_at || undefined,
      editedBy: t.edited_by || undefined,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    })),
    purchases: (purchasesRes.data || []).map((po) => ({
      id: po.id,
      invoiceNumber: po.invoice_number,
      branchId: po.branch_id || '',
      branchName: po.branch_name || '',
      distributorId: po.distributor_id || '',
      distributorName: po.distributor_name,
      items: poItemsMap.get(po.id) || [],
      subtotal: Number(po.subtotal) || 0,
      discountAmount: Number(po.discount_amount) || 0,
      totalAmount: Number(po.total_amount) || 0,
      paymentMethod: po.payment_method || 'cash',
      paymentStatus: po.payment_status || 'paid',
      dueDate: po.due_date || undefined,
      paidAt: po.paid_at || undefined,
      notes: po.notes || '',
      actorId: po.actor_id || '',
      actorName: po.actor_name,
      createdAt: po.created_at,
    })),
    stockOpnames: (opnamesRes.data || []).map((op) => ({
      id: op.id,
      opnameNumber: op.opname_number,
      branchId: op.branch_id || '',
      branchName: op.branch_name || '',
      location: op.location || '',
      categoryFilter: op.category_filter || '',
      notes: op.notes || '',
      items: opItemsMap.get(op.id) || [],
      totalChecked: Number(op.total_checked) || 0,
      matchedCount: Number(op.matched_count) || 0,
      surplusCount: Number(op.surplus_count) || 0,
      shortageCount: Number(op.shortage_count) || 0,
      totalDiffQty: Number(op.total_diff_qty) || 0,
      totalDiffValue: Number(op.total_diff_value) || 0,
      actorId: op.actor_id || '',
      actorName: op.actor_name,
      createdAt: op.created_at,
    })),
    stockLogs: (stockLogsRes.data || []).map((l) => ({
      id: l.id,
      branchId: l.branch_id || '',
      branchName: l.branch_name || '',
      productId: l.product_id || '',
      productName: l.product_name,
      type: l.type,
      quantityChange: Number(l.quantity_change) || 0,
      stockBefore: Number(l.stock_before) || 0,
      stockAfter: Number(l.stock_after) || 0,
      reason: l.reason || '',
      referenceId: l.reference_id || '',
      actorId: l.actor_id || '',
      actorName: l.actor_name,
      createdAt: l.created_at,
    })),
    salesReturns: (salesReturnsRes.data || []).map((sr) => ({
      id: sr.id,
      returnNumber: sr.return_number,
      branchId: sr.branch_id || '',
      branchName: sr.branch_name || '',
      transactionId: sr.transaction_id || '',
      invoiceNumber: sr.invoice_number,
      memberName: sr.member_name || 'Pembeli Umum',
      returnType: sr.return_type,
      refundMethod: sr.refund_method,
      items: srItemsMap.get(sr.id) || [],
      exchangeItems: sxItemsMap.get(sr.id) || [],
      returnTotal: Number(sr.return_total) || 0,
      exchangeTotal: Number(sr.exchange_total) || 0,
      netRefund: Number(sr.net_refund) || 0,
      reason: sr.reason || '',
      actorId: sr.actor_id || '',
      actorName: sr.actor_name,
      createdAt: sr.created_at,
    })),
    distributorReturns: (distReturnsRes.data || []).map((dr) => ({
      id: dr.id,
      returnNumber: dr.return_number,
      branchId: dr.branch_id || '',
      branchName: dr.branch_name || '',
      distributorId: dr.distributor_id || '',
      distributorName: dr.distributor_name,
      purchaseInvoice: dr.purchase_invoice || '',
      items: drItemsMap.get(dr.id) || [],
      totalAmount: Number(dr.total_amount) || 0,
      settlement: dr.settlement,
      notes: dr.notes || '',
      actorId: dr.actor_id || '',
      actorName: dr.actor_name,
      createdAt: dr.created_at,
    })),
    bundles: (bundlesRes.data || []).map((b) => ({
      id: b.id,
      code: b.code,
      barcode: b.barcode || '',
      name: b.name,
      description: b.description || '',
      category: b.category,
      items: bundleItemsMap.get(b.id) || [],
      normalTotal: Number(b.normal_total) || 0,
      bundlePrice: Number(b.bundle_price) || 0,
      startDate: b.start_date || undefined,
      endDate: b.end_date || undefined,
      active: Boolean(b.active),
      createdAt: b.created_at,
      updatedAt: b.updated_at,
    })),
    auditLogs: (auditLogsRes.data || []).map((a) => ({
      id: a.id,
      module: a.module,
      action: a.action,
      summary: a.summary,
      targetId: a.target_id || undefined,
      branchId: a.branch_id || undefined,
      branchName: a.branch_name || undefined,
      actorId: a.actor_id || '',
      actorName: a.actor_name,
      actorRole: a.actor_role,
      createdAt: a.created_at,
    })),
  };
}

export async function loadStoreStateClient(
  staffToken?: string | null
): Promise<Record<string, unknown> | null> {
  const client = getSupabaseClientSync();
  if (!client) {
    return loadLocalFallbackStore();
  }

  if (staffToken) {
    const { data, error } = await client.rpc('kasirnusa_staff_load_state', {
      p_token: staffToken,
    });
    if (error) {
      throw new Error(error.message || 'Gagal memuat data toko untuk sesi staf.');
    }
    const obj = data as { payload?: Record<string, unknown> | null } | null;
    return obj?.payload && typeof obj.payload === 'object' ? obj.payload : null;
  }

  // Authenticated Supabase Auth user: fast path via store_states JSONB
  const { data: stateRow, error: stateErr } = await client
    .from('store_states')
    .select('payload')
    .eq('id', SUPABASE_STORE_ID)
    .maybeSingle();

  if (!stateErr && stateRow?.payload && typeof stateRow.payload === 'object') {
    const payload = stateRow.payload as Record<string, unknown>;
    if (payload.store && typeof payload.store === 'object') {
      return payload;
    }
  }

  // Fallback: reconstruct from normalized SQL tables
  return reconstructFromNormalizedTables(client);
}

async function safeUpsert(
  client: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  onConflict = 'id'
): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await client.from(table).upsert(rows, { onConflict });
  if (error) {
    console.warn(`Supabase sync warning on ${table}:`, error.message);
  }
}

export async function saveStoreStateClient(
  dbSnapshot: Record<string, unknown>,
  ownerAuthId?: string | null,
  staffToken?: string | null
): Promise<void> {
  const client = getSupabaseClientSync();
  if (!client) {
    saveLocalFallbackStore(dbSnapshot);
    return;
  }

  if (staffToken) {
    const { error } = await client.rpc('kasirnusa_staff_save_state', {
      p_token: staffToken,
      p_payload: dbSnapshot,
    });
    if (error) {
      throw new Error(error.message || 'Gagal menyimpan data ke Supabase.');
    }
    return;
  }

  const store = (dbSnapshot.store || {}) as Record<string, unknown>;
  const now = new Date().toISOString();

  // 1. Upsert store row (claims owner_auth_id on first owner setup)
  const storePayload: Record<string, unknown> = {
    id: SUPABASE_STORE_ID,
    name: String(store.name || 'Toko Buku & ATK KasirNusa').slice(0, 120),
    address: String(store.address || '').slice(0, 250),
    phone: String(store.phone || '').slice(0, 40),
    tax_rate: Number(store.taxRate) || 0,
    silver_threshold: Number(store.silverThreshold) || 300000,
    gold_threshold: Number(store.goldThreshold) || 1500000,
    platinum_threshold: Number(store.platinumThreshold) || 4000000,
    points_per_amount: Number(store.pointsPerAmount) || 10000,
    seeded_demo: Boolean(store.seededDemo),
    receipt_settings: store.receipt || {},
    label_templates: Array.isArray(store.labelTemplates) ? store.labelTemplates : [],
    active_label_template_id: store.activeLabelTemplateId || null,
    role_permissions: store.permissions || {},
    updated_at: now,
  };
  if (ownerAuthId) {
    storePayload.owner_auth_id = ownerAuthId;
  }

  const { error: storeErr } = await client
    .from('stores')
    .upsert(storePayload, { onConflict: 'id' });
  if (storeErr) {
    throw new Error(`Gagal menyimpan data toko ke Supabase: ${storeErr.message}`);
  }

  // 2. Upsert complete JSONB snapshot
  const { error: stateErr } = await client.from('store_states').upsert(
    {
      id: SUPABASE_STORE_ID,
      store_id: SUPABASE_STORE_ID,
      payload: dbSnapshot,
      updated_at: now,
    },
    { onConflict: 'id' }
  );
  if (stateErr) {
    throw new Error(`Gagal menyimpan snapshot toko ke Supabase: ${stateErr.message}`);
  }

  // 3. Sync normalized SQL tables matching supabase/schema.sql
  const branches = (Array.isArray(dbSnapshot.branches) ? dbSnapshot.branches : []) as Record<string, unknown>[];
  await safeUpsert(
    client,
    'branches',
    branches.map((b) => ({
      id: String(b.id),
      store_id: SUPABASE_STORE_ID,
      code: String(b.code || 'PST'),
      name: String(b.name || 'Toko Pusat'),
      address: String(b.address || ''),
      phone: String(b.phone || ''),
      notes: String(b.notes || ''),
      is_main: Boolean(b.isMain),
      active: b.active !== false,
      created_at: toTimestamp(b.createdAt as string),
      updated_at: toTimestamp(b.updatedAt as string),
    }))
  );

  // NOTE: Omit password_hash so PostgreSQL preserves bcrypt hashes managed via kasirnusa_set_user_password RPC
  const users = (Array.isArray(dbSnapshot.users) ? dbSnapshot.users : []) as Record<string, unknown>[];
  await safeUpsert(
    client,
    'app_users',
    users.map((u) => ({
      id: String(u.id),
      store_id: SUPABASE_STORE_ID,
      auth_user_id: u.supabaseAuthId ? String(u.supabaseAuthId) : null,
      username: String(u.username || 'user'),
      email: u.email ? String(u.email) : null,
      display_name: String(u.displayName || u.username || 'Pengguna'),
      role: String(u.role || 'cashier'),
      branch_id: u.branchId ? String(u.branchId) : null,
      branch_name: String(u.branchName || ''),
      active: u.active !== false,
      created_at: toTimestamp(u.createdAt as string),
      updated_at: toTimestamp(u.updatedAt as string),
    }))
  );

  const categories = (Array.isArray(dbSnapshot.categories) ? dbSnapshot.categories : []) as Record<string, unknown>[];
  const units = (Array.isArray(dbSnapshot.units) ? dbSnapshot.units : []) as Record<string, unknown>[];
  const distributors = (Array.isArray(dbSnapshot.distributors) ? dbSnapshot.distributors : []) as Record<string, unknown>[];
  const members = (Array.isArray(dbSnapshot.members) ? dbSnapshot.members : []) as Record<string, unknown>[];

  await Promise.all([
    safeUpsert(
      client,
      'categories',
      categories.map((c) => ({
        id: String(c.id),
        store_id: SUPABASE_STORE_ID,
        code: String(c.code || ''),
        name: String(c.name || ''),
        description: String(c.description || ''),
        active: c.active !== false,
        created_at: toTimestamp(c.createdAt as string),
        updated_at: toTimestamp(c.updatedAt as string),
      }))
    ),
    safeUpsert(
      client,
      'units',
      units.map((u) => ({
        id: String(u.id),
        store_id: SUPABASE_STORE_ID,
        code: String(u.code || ''),
        name: String(u.name || ''),
        conversion_note: String(u.conversionNote || ''),
        active: u.active !== false,
        created_at: toTimestamp(u.createdAt as string),
        updated_at: toTimestamp(u.updatedAt as string),
      }))
    ),
    safeUpsert(
      client,
      'distributors',
      distributors.map((d) => ({
        id: String(d.id),
        store_id: SUPABASE_STORE_ID,
        code: String(d.code || ''),
        name: String(d.name || ''),
        contact_person: String(d.contactPerson || ''),
        phone: String(d.phone || ''),
        email: String(d.email || ''),
        address: String(d.address || ''),
        supply_category: String(d.supplyCategory || ''),
        payment_terms: String(d.paymentTerms || ''),
        notes: String(d.notes || ''),
        active: d.active !== false,
        created_at: toTimestamp(d.createdAt as string),
        updated_at: toTimestamp(d.updatedAt as string),
      }))
    ),
    safeUpsert(
      client,
      'members',
      members.map((m) => ({
        id: String(m.id),
        store_id: SUPABASE_STORE_ID,
        member_code: String(m.memberCode || ''),
        name: String(m.name || ''),
        tier: String(m.tier || 'regular'),
        phone: String(m.phone || ''),
        email: String(m.email || ''),
        address: String(m.address || ''),
        notes: String(m.notes || ''),
        points: Math.max(0, Math.round(Number(m.points) || 0)),
        total_spent: Number(m.totalSpent) || 0,
        transaction_count: Math.max(0, Math.round(Number(m.transactionCount) || 0)),
        created_at: toTimestamp(m.createdAt as string),
        updated_at: toTimestamp(m.updatedAt as string),
      }))
    ),
  ]);

  const products = (Array.isArray(dbSnapshot.products) ? dbSnapshot.products : []) as Record<string, unknown>[];
  await safeUpsert(
    client,
    'products',
    products.map((p) => ({
      id: String(p.id),
      store_id: SUPABASE_STORE_ID,
      sku: String(p.sku || ''),
      barcode: String(p.barcode || ''),
      name: String(p.name || ''),
      product_type: p.productType === 'book' ? 'book' : 'atk',
      category: String(p.category || 'Umum'),
      publisher_brand: String(p.publisherBrand || ''),
      author_variant: String(p.authorVariant || ''),
      shelf_location: String(p.shelfLocation || ''),
      unit: String(p.unit || 'pcs'),
      pack_unit: String(p.packUnit || ''),
      pack_conversion: Math.max(1, Math.round(Number(p.packConversion) || 1)),
      distributor_id: p.distributorId ? String(p.distributorId) : null,
      distributor_name: String(p.distributorName || ''),
      cost_price: Number(p.costPrice) || 0,
      price_retail: Number(p.priceRetail) || 0,
      price_member: Number(p.priceMember) || 0,
      price_gold: Number(p.priceGold) || 0,
      price_wholesale: Number(p.priceWholesale) || 0,
      wholesale_min_qty: Math.max(1, Math.round(Number(p.wholesaleMinQty) || 12)),
      stock: Math.round(Number(p.stock) || 0),
      min_stock: Math.max(0, Math.round(Number(p.minStock) || 0)),
      active: p.active !== false,
      created_at: toTimestamp(p.createdAt as string),
      updated_at: toTimestamp(p.updatedAt as string),
    }))
  );

  const branchIds = new Set(branches.map((b) => String(b.id)));
  const branchStockRows: Record<string, unknown>[] = [];
  for (const p of products) {
    const stocks = (p.branchStocks || {}) as Record<string, number>;
    for (const [branchId, qty] of Object.entries(stocks)) {
      if (branchIds.has(branchId)) {
        branchStockRows.push({
          product_id: String(p.id),
          branch_id: branchId,
          stock: Math.round(Number(qty) || 0),
          updated_at: now,
        });
      }
    }
  }
  await safeUpsert(client, 'product_branch_stocks', branchStockRows, 'product_id,branch_id');

  const shifts = (Array.isArray(dbSnapshot.shifts) ? dbSnapshot.shifts : []) as Record<string, unknown>[];
  await safeUpsert(
    client,
    'cashier_shifts',
    shifts.map((s) => ({
      id: String(s.id),
      store_id: SUPABASE_STORE_ID,
      shift_number: String(s.shiftNumber || ''),
      branch_id: s.branchId && branchIds.has(String(s.branchId)) ? String(s.branchId) : null,
      branch_name: String(s.branchName || ''),
      cashier_id: s.cashierId ? String(s.cashierId) : null,
      cashier_name: String(s.cashierName || ''),
      status: s.status === 'closed' ? 'closed' : 'open',
      opening_cash: Number(s.openingCash) || 0,
      expected_cash: Number(s.expectedCash) || 0,
      actual_cash: s.actualCash === null || s.actualCash === undefined ? null : Number(s.actualCash),
      variance: s.variance === null || s.variance === undefined ? null : Number(s.variance),
      cash_sales_total: Number(s.cashSalesTotal) || 0,
      non_cash_sales_total: Number(s.nonCashSalesTotal) || 0,
      receivable_cash_total: Number(s.receivableCashTotal) || 0,
      cash_refund_total: Number(s.cashRefundTotal) || 0,
      drawer_cash_in_total: Number(s.drawerCashInTotal) || 0,
      drawer_expense_total: Number(s.drawerExpenseTotal) || 0,
      non_drawer_expense_total: Number(s.nonDrawerExpenseTotal) || 0,
      qris_sales_total: Number(s.qrisSalesTotal) || 0,
      transfer_sales_total: Number(s.transferSalesTotal) || 0,
      card_sales_total: Number(s.cardSalesTotal) || 0,
      credit_sales_total: Number(s.creditSalesTotal) || 0,
      gross_sales_total: Number(s.grossSalesTotal) || 0,
      discount_total: Number(s.discountTotal) || 0,
      tax_total: Number(s.taxTotal) || 0,
      transaction_count: Math.max(0, Math.round(Number(s.transactionCount) || 0)),
      opening_notes: String(s.openingNotes || ''),
      closing_notes: String(s.closingNotes || ''),
      opened_at: toTimestamp(s.openedAt as string),
      closed_at: s.closedAt ? toTimestamp(s.closedAt as string) : null,
    }))
  );

  const cashMovements = (Array.isArray(dbSnapshot.cashMovements) ? dbSnapshot.cashMovements : []) as Record<string, unknown>[];
  const transactions = (Array.isArray(dbSnapshot.transactions) ? dbSnapshot.transactions : []) as Record<string, unknown>[];
  const purchases = (Array.isArray(dbSnapshot.purchases) ? dbSnapshot.purchases : []) as Record<string, unknown>[];
  const stockOpnames = (Array.isArray(dbSnapshot.stockOpnames) ? dbSnapshot.stockOpnames : []) as Record<string, unknown>[];
  const stockLogs = (Array.isArray(dbSnapshot.stockLogs) ? dbSnapshot.stockLogs : []) as Record<string, unknown>[];
  const salesReturns = (Array.isArray(dbSnapshot.salesReturns) ? dbSnapshot.salesReturns : []) as Record<string, unknown>[];
  const distributorReturns = (Array.isArray(dbSnapshot.distributorReturns) ? dbSnapshot.distributorReturns : []) as Record<string, unknown>[];
  const bundles = (Array.isArray(dbSnapshot.bundles) ? dbSnapshot.bundles : []) as Record<string, unknown>[];
  const auditLogs = (Array.isArray(dbSnapshot.auditLogs) ? dbSnapshot.auditLogs : []) as Record<string, unknown>[];

  await Promise.all([
    safeUpsert(
      client,
      'cash_movements',
      cashMovements.map((cm) => ({
        id: String(cm.id),
        store_id: SUPABASE_STORE_ID,
        shift_id: cm.shiftId ? String(cm.shiftId) : null,
        shift_number: String(cm.shiftNumber || ''),
        branch_id: cm.branchId && branchIds.has(String(cm.branchId)) ? String(cm.branchId) : null,
        branch_name: String(cm.branchName || ''),
        type: cm.type === 'cash_in' ? 'cash_in' : 'expense',
        source: String(cm.source || 'drawer'),
        category: String(cm.category || 'operasional'),
        amount: Number(cm.amount) || 0,
        description: String(cm.description || ''),
        recipient: String(cm.recipient || ''),
        actor_id: cm.actorId ? String(cm.actorId) : null,
        actor_name: String(cm.actorName || ''),
        created_at: toTimestamp(cm.createdAt as string),
      }))
    ),
    safeUpsert(
      client,
      'transactions',
      transactions.map((t) => ({
        id: String(t.id),
        store_id: SUPABASE_STORE_ID,
        invoice_number: String(t.invoiceNumber || ''),
        branch_id: t.branchId && branchIds.has(String(t.branchId)) ? String(t.branchId) : null,
        branch_name: String(t.branchName || ''),
        branch_address: String(t.branchAddress || ''),
        branch_phone: String(t.branchPhone || ''),
        cashier_id: t.cashierId ? String(t.cashierId) : null,
        cashier_name: String(t.cashierName || ''),
        member_id: t.memberId ? String(t.memberId) : null,
        member_name: String(t.memberName || 'Pembeli Umum'),
        member_tier: String(t.memberTier || 'walkin'),
        price_mode: String(t.priceMode || 'auto'),
        item_count: Math.max(0, Math.round(Number(t.itemCount) || 0)),
        items_summary: String(t.itemsSummary || ''),
        subtotal: Number(t.subtotal) || 0,
        discount_amount: Number(t.discountAmount) || 0,
        bundle_discount: Number(t.bundleDiscount) || 0,
        bundle_names: Array.isArray(t.bundleNames) ? t.bundleNames : [],
        is_ppn: Boolean(t.isPpn),
        tax_rate: Number(t.taxRate) || 0,
        tax_amount: Number(t.taxAmount) || 0,
        grand_total: Number(t.grandTotal) || 0,
        total_cost: Number(t.totalCost) || 0,
        gross_profit: Number(t.grossProfit) || 0,
        payment_method: String(t.paymentMethod || 'cash'),
        payment_status: String(t.paymentStatus || 'paid'),
        due_date: toNullableDate(t.dueDate as string),
        remaining_balance: Number(t.remainingBalance) || 0,
        amount_paid: Number(t.amountPaid) || 0,
        change_amount: Number(t.changeAmount) || 0,
        status: t.status === 'voided' ? 'voided' : 'completed',
        notes: String(t.notes || ''),
        edited_at: t.editedAt ? toTimestamp(t.editedAt as string) : null,
        edited_by: t.editedBy ? String(t.editedBy) : null,
        created_at: toTimestamp(t.createdAt as string),
        updated_at: toTimestamp(t.updatedAt as string),
      }))
    ),
    safeUpsert(
      client,
      'purchases',
      purchases.map((po) => ({
        id: String(po.id),
        store_id: SUPABASE_STORE_ID,
        invoice_number: String(po.invoiceNumber || ''),
        branch_id: po.branchId && branchIds.has(String(po.branchId)) ? String(po.branchId) : null,
        branch_name: String(po.branchName || ''),
        distributor_id: po.distributorId ? String(po.distributorId) : null,
        distributor_name: String(po.distributorName || ''),
        subtotal: Number(po.subtotal ?? po.totalAmount) || 0,
        discount_amount: Number(po.discountAmount) || 0,
        total_amount: Number(po.totalAmount) || 0,
        payment_method: String(po.paymentMethod || 'cash'),
        payment_status: String(po.paymentStatus || 'paid'),
        due_date: toNullableDate(po.dueDate as string),
        paid_at: po.paidAt ? toTimestamp(po.paidAt as string) : null,
        notes: String(po.notes || ''),
        actor_id: po.actorId ? String(po.actorId) : null,
        actor_name: String(po.actorName || ''),
        created_at: toTimestamp(po.createdAt as string),
      }))
    ),
    safeUpsert(
      client,
      'stock_opnames',
      stockOpnames.map((op) => ({
        id: String(op.id),
        store_id: SUPABASE_STORE_ID,
        opname_number: String(op.opnameNumber || ''),
        branch_id: op.branchId && branchIds.has(String(op.branchId)) ? String(op.branchId) : null,
        branch_name: String(op.branchName || ''),
        location: String(op.location || ''),
        category_filter: String(op.categoryFilter || ''),
        notes: String(op.notes || ''),
        total_checked: Math.round(Number(op.totalChecked) || 0),
        matched_count: Math.round(Number(op.matchedCount) || 0),
        surplus_count: Math.round(Number(op.surplusCount) || 0),
        shortage_count: Math.round(Number(op.shortageCount) || 0),
        total_diff_qty: Math.round(Number(op.totalDiffQty) || 0),
        total_diff_value: Number(op.totalDiffValue) || 0,
        actor_id: op.actorId ? String(op.actorId) : null,
        actor_name: String(op.actorName || ''),
        created_at: toTimestamp(op.createdAt as string),
      }))
    ),
    safeUpsert(
      client,
      'stock_logs',
      stockLogs.slice(0, 300).map((l) => ({
        id: String(l.id),
        store_id: SUPABASE_STORE_ID,
        branch_id: l.branchId && branchIds.has(String(l.branchId)) ? String(l.branchId) : null,
        branch_name: String(l.branchName || ''),
        product_id: l.productId ? String(l.productId) : null,
        product_name: String(l.productName || ''),
        type: String(l.type || 'adjustment'),
        quantity_change: Math.round(Number(l.quantityChange) || 0),
        stock_before: Math.round(Number(l.stockBefore) || 0),
        stock_after: Math.round(Number(l.stockAfter) || 0),
        reason: String(l.reason || ''),
        reference_id: String(l.referenceId || ''),
        actor_id: l.actorId ? String(l.actorId) : null,
        actor_name: String(l.actorName || ''),
        created_at: toTimestamp(l.createdAt as string),
      }))
    ),
    safeUpsert(
      client,
      'sales_returns',
      salesReturns.map((sr) => ({
        id: String(sr.id),
        store_id: SUPABASE_STORE_ID,
        return_number: String(sr.returnNumber || ''),
        branch_id: sr.branchId && branchIds.has(String(sr.branchId)) ? String(sr.branchId) : null,
        branch_name: String(sr.branchName || ''),
        transaction_id: sr.transactionId ? String(sr.transactionId) : null,
        invoice_number: String(sr.invoiceNumber || ''),
        member_name: String(sr.memberName || 'Pembeli Umum'),
        return_type: sr.returnType === 'exchange' ? 'exchange' : 'refund',
        refund_method: String(sr.refundMethod || 'cash'),
        return_total: Number(sr.returnTotal) || 0,
        exchange_total: Number(sr.exchangeTotal) || 0,
        net_refund: Number(sr.netRefund) || 0,
        reason: String(sr.reason || ''),
        actor_id: sr.actorId ? String(sr.actorId) : null,
        actor_name: String(sr.actorName || ''),
        created_at: toTimestamp(sr.createdAt as string),
      }))
    ),
    safeUpsert(
      client,
      'distributor_returns',
      distributorReturns.map((dr) => ({
        id: String(dr.id),
        store_id: SUPABASE_STORE_ID,
        return_number: String(dr.returnNumber || ''),
        branch_id: dr.branchId && branchIds.has(String(dr.branchId)) ? String(dr.branchId) : null,
        branch_name: String(dr.branchName || ''),
        distributor_id: dr.distributorId ? String(dr.distributorId) : null,
        distributor_name: String(dr.distributorName || ''),
        purchase_invoice: String(dr.purchaseInvoice || ''),
        total_amount: Number(dr.totalAmount) || 0,
        settlement: String(dr.settlement || 'credit_note'),
        notes: String(dr.notes || ''),
        actor_id: dr.actorId ? String(dr.actorId) : null,
        actor_name: String(dr.actorName || ''),
        created_at: toTimestamp(dr.createdAt as string),
      }))
    ),
    safeUpsert(
      client,
      'bundles',
      bundles.map((b) => ({
        id: String(b.id),
        store_id: SUPABASE_STORE_ID,
        code: String(b.code || ''),
        barcode: String(b.barcode || ''),
        name: String(b.name || ''),
        description: String(b.description || ''),
        category: String(b.category || 'atk'),
        normal_total: Number(b.normalTotal) || 0,
        bundle_price: Number(b.bundlePrice) || 0,
        start_date: toNullableDate(b.startDate as string),
        end_date: toNullableDate(b.endDate as string),
        active: b.active !== false,
        created_at: toTimestamp(b.createdAt as string),
        updated_at: toTimestamp(b.updatedAt as string),
      }))
    ),
    safeUpsert(
      client,
      'audit_logs',
      auditLogs.slice(0, 200).map((a) => ({
        id: String(a.id),
        store_id: SUPABASE_STORE_ID,
        module: String(a.module || 'system'),
        action: String(a.action || ''),
        summary: String(a.summary || ''),
        target_id: a.targetId ? String(a.targetId) : null,
        branch_id: a.branchId && branchIds.has(String(a.branchId)) ? String(a.branchId) : null,
        branch_name: String(a.branchName || ''),
        actor_id: a.actorId ? String(a.actorId) : null,
        actor_name: String(a.actorName || ''),
        actor_role: String(a.actorRole || 'owner'),
        created_at: toTimestamp(a.createdAt as string),
      }))
    ),
  ]);

  // Sync child item rows for transactions
  const txItemRows: Record<string, unknown>[] = [];
  const recPayRows: Record<string, unknown>[] = [];
  for (const t of transactions) {
    const items = (Array.isArray(t.items) ? t.items : []) as Record<string, unknown>[];
    for (const item of items) {
      txItemRows.push({
        id: String(item.id || `${t.id}_${item.productId}`),
        transaction_id: String(t.id),
        product_id: item.productId ? String(item.productId) : null,
        sku: String(item.sku || ''),
        product_name: String(item.productName || ''),
        category: String(item.category || ''),
        product_type: item.productType === 'book' ? 'book' : 'atk',
        unit: String(item.unit || 'pcs'),
        qty: Math.max(1, Math.round(Number(item.qty) || 1)),
        unit_price: Number(item.unitPrice) || 0,
        cost_price: Number(item.costPrice) || 0,
        applied_tier: String(item.appliedTier || 'retail'),
        line_total: Number(item.lineTotal) || 0,
      });
    }
    const pays = (Array.isArray(t.receivablePayments) ? t.receivablePayments : []) as Record<string, unknown>[];
    for (const pay of pays) {
      recPayRows.push({
        id: String(pay.id),
        transaction_id: String(t.id),
        receipt_number: String(pay.receiptNumber || ''),
        amount: Number(pay.amount) || 0,
        payment_method: String(pay.paymentMethod || 'cash'),
        paid_at: toTimestamp(pay.paidAt as string),
        actor_id: pay.actorId ? String(pay.actorId) : null,
        actor_name: String(pay.actorName || ''),
        note: String(pay.note || ''),
      });
    }
  }
  await Promise.all([
    safeUpsert(client, 'transaction_items', txItemRows),
    safeUpsert(client, 'receivable_payments', recPayRows),
  ]);
}

// =========================================================================
// Direct Browser Supabase Storage Uploads (Bucket: kasirnusa-files)
// =========================================================================
const ALLOWED_EXTENSIONS = new Set(['.json', '.xlsx', '.csv', '.pdf', '.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_FOLDERS = new Set(['backups', 'imports', 'attachments']);

function sanitizeStorageFileName(rawName: string): string {
  const base = rawName.replace(/^.*[\\/]/, '').trim() || 'file.json';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  const dotIdx = cleaned.lastIndexOf('.');
  const ext = dotIdx >= 0 ? cleaned.slice(dotIdx).toLowerCase() : '';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Format file tidak didukung. Gunakan JSON, XLSX, CSV, PDF, atau gambar (PNG/JPG/WEBP).');
  }
  return cleaned;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function uploadFileDirectToSupabaseStorage(params: {
  folder: 'backups' | 'imports' | 'attachments';
  fileName: string;
  contentBase64: string;
  contentType: string;
}): Promise<CloudStorageFileItem> {
  const client = getSupabaseClientSync();
  if (!client || !isSupabaseClientConfigured()) {
    throw new Error('Supabase Storage belum aktif (SUPABASE_URL & SUPABASE_ANON_KEY belum diisi).');
  }

  const safeFolder = ALLOWED_FOLDERS.has(params.folder) ? params.folder : 'attachments';
  const safeName = sanitizeStorageFileName(params.fileName);
  const bytes = base64ToUint8Array(params.contentBase64);

  if (bytes.byteLength === 0) {
    throw new Error('File kosong tidak dapat diunggah.');
  }
  if (bytes.byteLength > 10 * 1024 * 1024) {
    throw new Error('Ukuran file maksimal 10 MB.');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const objectPath = `stores/${SUPABASE_STORE_ID}/${safeFolder}/${stamp}-${safeName}`;

  const { error } = await client.storage
    .from(SUPABASE_STORAGE_BUCKET)
    .upload(
      objectPath,
      new Blob([bytes.slice().buffer], { type: params.contentType || 'application/octet-stream' }),
      {
        contentType: params.contentType || 'application/octet-stream',
        upsert: false,
      }
    );

  if (error) {
    throw new Error(`Gagal mengunggah file ke Supabase Storage: ${error.message}`);
  }

  return {
    name: `${stamp}-${safeName}`,
    path: objectPath,
    folder: safeFolder,
    size: bytes.byteLength,
    contentType: params.contentType || 'application/octet-stream',
    createdAt: new Date().toISOString(),
  };
}

export async function listFilesDirectFromSupabaseStorage(
  folder: 'backups' | 'imports' | 'attachments' = 'backups'
): Promise<{ enabled: boolean; files: CloudStorageFileItem[] }> {
  const client = getSupabaseClientSync();
  if (!client) {
    return { enabled: false, files: [] };
  }

  const { data: sessionData } = await client.auth.getSession();
  if (!sessionData.session) {
    // Storage bucket RLS requires authenticated Supabase Auth session
    return { enabled: false, files: [] };
  }

  const safeFolder = ALLOWED_FOLDERS.has(folder) ? folder : 'backups';
  const prefix = `stores/${SUPABASE_STORE_ID}/${safeFolder}`;
  const { data, error } = await client.storage
    .from(SUPABASE_STORAGE_BUCKET)
    .list(prefix, { limit: 30, sortBy: { column: 'created_at', order: 'desc' } });

  if (error) {
    return { enabled: true, files: [] };
  }

  const files: CloudStorageFileItem[] = (data || [])
    .filter((f) => f.name && !f.name.startsWith('.'))
    .map((f) => ({
      name: f.name,
      path: `${prefix}/${f.name}`,
      folder: safeFolder,
      size: Number((f.metadata as { size?: number } | null)?.size) || 0,
      contentType: String((f.metadata as { mimetype?: string } | null)?.mimetype || 'application/octet-stream'),
      createdAt: f.created_at || new Date().toISOString(),
    }));

  return { enabled: true, files };
}

export async function downloadJsonDirectFromSupabaseStorage(
  objectPath: string
): Promise<Record<string, unknown>> {
  const client = getSupabaseClientSync();
  if (!client) {
    throw new Error('Supabase Storage belum aktif.');
  }

  const normalized = objectPath.replace(/^\/+/, '');
  const expectedPrefix = `stores/${SUPABASE_STORE_ID}/`;
  if (!normalized.startsWith(expectedPrefix) || normalized.includes('..')) {
    throw new Error('Lokasi file tidak valid.');
  }

  const { data, error } = await client.storage
    .from(SUPABASE_STORAGE_BUCKET)
    .download(normalized);

  if (error || !data) {
    throw new Error(`Gagal mengunduh file dari Supabase Storage: ${error?.message || 'Tidak ditemukan.'}`);
  }

  const text = await data.text();
  return JSON.parse(text) as Record<string, unknown>;
}
