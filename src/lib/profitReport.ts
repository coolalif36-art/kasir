import {
  APPLIED_TIER_LABELS,
  CASH_MOVEMENT_CATEGORY_LABELS,
  CashMovementCategory,
  CashMovementRecord,
  ConsignmentRecord,
  PAYMENT_METHOD_LABELS,
  Product,
  ProductType,
  resolveProductType,
  SalesReturnRecord,
  SiplahOrderRecord,
  SIPLAH_STATUS_LABELS,
  TransactionRecord,
} from '../types/pos';

export type ProfitPeriodKey = 'today' | '7d' | 'month' | '30d' | '90d' | 'year' | 'all' | 'custom';
export type ProfitChannelFilter = 'all' | 'pos' | 'consignment' | 'siplah';

export interface ProfitReportFilters {
  period: ProfitPeriodKey;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  branchId: string; // 'all' or branch id
  mainBranchId: string;
  channel: ProfitChannelFilter;
  categoryFilter: string; // '__ALL__' | '__BOOKS__' | '__ATK__' | categoryName
  siplahPaidOnly: boolean;
}

export interface ProfitChannelSummary {
  channel: 'pos' | 'consignment' | 'siplah';
  label: string;
  count: number;
  qtySold: number;
  grossRevenue: number; // before discount / commission
  discountOrCommission: number;
  netRevenue: number; // ex-tax revenue
  taxAmount: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

export interface ProfitChannelProductBucket {
  qty: number;
  revenue: number;
  cogs: number;
  profit: number;
}

export interface ProfitProductTxEntry {
  invoiceId: string;
  date: string;
  reference: string;
  channel: 'pos' | 'consignment' | 'siplah';
  channelLabel: string;
  customerName: string;
  branchName: string;
  qty: number;
  unit: string;
  unitPrice: number;
  discountShare: number;
  netRevenue: number;
  unitCost: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  tierLabel: string;
}

export interface ProfitProductRow {
  key: string;
  productId: string;
  sku: string;
  name: string;
  category: string;
  productType: ProductType;
  unit: string;
  txCount: number;
  qtySold: number;
  grossRevenue: number;
  discountOrCommission: number;
  netRevenue: number;
  cogs: number;
  grossProfit: number;
  avgSellingPrice: number;
  avgCostPrice: number;
  profitPerUnit: number;
  marginPercent: number;
  missingCost: boolean;
  channels: {
    pos: number;
    consignment: number;
    siplah: number;
  };
  channelStats: {
    pos: ProfitChannelProductBucket;
    consignment: ProfitChannelProductBucket;
    siplah: ProfitChannelProductBucket;
  };
  entries: ProfitProductTxEntry[];
}

export interface ProfitCategoryRow {
  category: string;
  productType: ProductType;
  itemCount: number;
  qtySold: number;
  netRevenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  profitSharePercent: number;
}

export interface ProfitTimelinePoint {
  bucketKey: string;
  label: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
}

export interface ProfitExpenseCategoryRow {
  category: CashMovementCategory;
  label: string;
  count: number;
  amount: number;
}

export interface ProfitInvoiceLineItem {
  sku: string;
  name: string;
  category: string;
  unit: string;
  qty: number;
  unitPrice: number;
  grossTotal: number;
  discountShare: number;
  netRevenue: number;
  unitCost: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  tierLabel: string;
  missingCost: boolean;
}

export interface ProfitInvoiceRow {
  id: string;
  date: string;
  reference: string;
  channel: 'pos' | 'consignment' | 'siplah';
  channelLabel: string;
  customerName: string;
  branchName: string;
  actorName: string;
  paymentInfo: string;
  itemCount: number;
  totalQty: number;
  grossRevenue: number;
  discountOrCommission: number;
  taxAmount: number;
  netRevenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  hasMissingCost: boolean;
  items: ProfitInvoiceLineItem[];
}

export interface ProfitReportResult {
  periodLabel: string;
  isCategoryScoped: boolean;
  pos: ProfitChannelSummary;
  consignment: ProfitChannelSummary;
  siplah: ProfitChannelSummary;
  returnsCount: number;
  returnsRevenueImpact: number;
  returnsCogsRecovery: number;
  returnsProfitImpact: number;
  damagedReturnLoss: number;
  totalTransactions: number;
  totalQtySold: number;
  totalGrossRevenue: number;
  totalDiscountAndCommission: number;
  totalNetRevenue: number;
  totalTaxCollected: number;
  totalCogs: number;
  totalGrossProfit: number;
  grossMarginPercent: number;
  totalOperatingExpenses: number;
  expenseCount: number;
  expenseByCategory: ProfitExpenseCategoryRow[];
  expenseRecords: CashMovementRecord[];
  netProfit: number;
  netMarginPercent: number;
  bookSummary: { revenue: number; cogs: number; profit: number; qty: number; marginPercent: number };
  atkSummary: { revenue: number; cogs: number; profit: number; qty: number; marginPercent: number };
  productRows: ProfitProductRow[];
  categoryRows: ProfitCategoryRow[];
  timeline: ProfitTimelinePoint[];
  invoiceRows: ProfitInvoiceRow[];
  missingCostProductCount: number;
  negativeMarginProductCount: number;
}

export const PROFIT_FILTER_ALL = '__ALL__';
export const PROFIT_FILTER_BOOKS = '__BOOKS__';
export const PROFIT_FILTER_ATK = '__ATK__';

export const PROFIT_PERIOD_LABELS: Record<ProfitPeriodKey, string> = {
  today: 'Hari Ini',
  '7d': '7 Hari Terakhir',
  month: 'Bulan Ini',
  '30d': '30 Hari Terakhir',
  '90d': '90 Hari Terakhir',
  year: 'Tahun Ini',
  all: 'Semua Periode',
  custom: 'Rentang Kustom',
};

const NON_OPERATING_EXPENSE_CATEGORIES = new Set<CashMovementCategory>([
  'setor_pusat',
  'tambah_modal',
]);

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function extractDateOnly(iso?: string): string {
  if (!iso) return '';
  const direct = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  if (direct) return direct[1];
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return toLocalDateStr(d);
}

function getDateBounds(filters: ProfitReportFilters): { start: string | null; end: string | null; label: string } {
  const now = new Date();
  const todayStr = toLocalDateStr(now);

  if (filters.period === 'all') {
    return { start: null, end: null, label: 'Semua Periode' };
  }
  if (filters.period === 'today') {
    return { start: todayStr, end: todayStr, label: `Hari Ini (${todayStr})` };
  }
  if (filters.period === '7d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    const s = toLocalDateStr(d);
    return { start: s, end: todayStr, label: `7 Hari Terakhir (${s} s/d ${todayStr})` };
  }
  if (filters.period === '30d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 29);
    const s = toLocalDateStr(d);
    return { start: s, end: todayStr, label: `30 Hari Terakhir (${s} s/d ${todayStr})` };
  }
  if (filters.period === '90d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 89);
    const s = toLocalDateStr(d);
    return { start: s, end: todayStr, label: `90 Hari Terakhir (${s} s/d ${todayStr})` };
  }
  if (filters.period === 'month') {
    const d = new Date(now.getFullYear(), now.getMonth(), 1);
    const s = toLocalDateStr(d);
    return { start: s, end: todayStr, label: `Bulan Ini (${s} s/d ${todayStr})` };
  }
  if (filters.period === 'year') {
    const s = `${now.getFullYear()}-01-01`;
    return { start: s, end: todayStr, label: `Tahun Ini (${s} s/d ${todayStr})` };
  }

  const s = filters.startDate || '';
  const e = filters.endDate || '';
  if (s && e) return { start: s, end: e, label: `${s} s/d ${e}` };
  if (s) return { start: s, end: null, label: `Mulai ${s}` };
  if (e) return { start: null, end: e, label: `Sampai ${e}` };
  return { start: null, end: null, label: 'Semua Periode' };
}

function isWithinBounds(iso: string | undefined, start: string | null, end: string | null): boolean {
  if (!start && !end) return true;
  const dateOnly = extractDateOnly(iso);
  if (!dateOnly) return false;
  if (start && dateOnly < start) return false;
  if (end && dateOnly > end) return false;
  return true;
}

function matchesBranch(recordBranchId: string | undefined, filters: ProfitReportFilters): boolean {
  if (filters.branchId === 'all') return true;
  return (recordBranchId || filters.mainBranchId) === filters.branchId;
}

function matchesCategoryFilter(
  category: string,
  productType: ProductType,
  categoryFilter: string
): boolean {
  if (categoryFilter === PROFIT_FILTER_ALL) return true;
  if (categoryFilter === PROFIT_FILTER_BOOKS) return productType === 'book';
  if (categoryFilter === PROFIT_FILTER_ATK) return productType === 'atk';
  return category.trim().toLowerCase() === categoryFilter.trim().toLowerCase();
}

function safeMargin(profit: number, revenue: number): number {
  if (revenue <= 0) return 0;
  return (profit / revenue) * 100;
}

function formatBucketLabel(bucketKey: string, monthly: boolean): string {
  if (monthly) {
    const [y, m] = bucketKey.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const idx = Math.max(0, Math.min(11, Number(m) - 1));
    return `${months[idx]} ${y.slice(2)}`;
  }
  const [, m, d] = bucketKey.split('-');
  return `${d}/${m}`;
}

export function computeProfitReport(params: {
  transactions: TransactionRecord[];
  consignments: ConsignmentRecord[];
  siplahOrders: SiplahOrderRecord[];
  salesReturns: SalesReturnRecord[];
  cashMovements: CashMovementRecord[];
  products: Product[];
  filters: ProfitReportFilters;
}): ProfitReportResult {
  const { transactions, consignments, siplahOrders, salesReturns, cashMovements, products, filters } = params;
  const bounds = getDateBounds(filters);
  const isCategoryScoped = filters.categoryFilter !== PROFIT_FILTER_ALL;
  const useMonthlyBuckets =
    filters.period === 'year' ||
    filters.period === 'all' ||
    filters.period === '90d' ||
    (filters.period === 'custom' &&
      Boolean(bounds.start && bounds.end) &&
      (new Date(bounds.end!).getTime() - new Date(bounds.start!).getTime()) / 86400000 > 45);

  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  for (const p of products) {
    productById.set(p.id, p);
    if (p.sku) productBySku.set(p.sku.trim().toUpperCase(), p);
  }

  const resolveProd = (productId?: string, sku?: string): Product | undefined => {
    if (productId && productById.has(productId)) return productById.get(productId);
    if (sku) return productBySku.get(sku.trim().toUpperCase());
    return undefined;
  };

  const posSummary: ProfitChannelSummary = {
    channel: 'pos',
    label: 'Penjualan Kasir POS',
    count: 0,
    qtySold: 0,
    grossRevenue: 0,
    discountOrCommission: 0,
    netRevenue: 0,
    taxAmount: 0,
    cogs: 0,
    grossProfit: 0,
    marginPercent: 0,
  };

  const consignmentSummary: ProfitChannelSummary = {
    channel: 'consignment',
    label: 'Konsinyasi / Titip Jual',
    count: 0,
    qtySold: 0,
    grossRevenue: 0,
    discountOrCommission: 0,
    netRevenue: 0,
    taxAmount: 0,
    cogs: 0,
    grossProfit: 0,
    marginPercent: 0,
  };

  const siplahSummary: ProfitChannelSummary = {
    channel: 'siplah',
    label: 'SIPLah Sekolah',
    count: 0,
    qtySold: 0,
    grossRevenue: 0,
    discountOrCommission: 0,
    netRevenue: 0,
    taxAmount: 0,
    cogs: 0,
    grossProfit: 0,
    marginPercent: 0,
  };

  const productMap = new Map<string, ProfitProductRow>();
  const productInvoiceSets = new Map<string, Set<string>>();
  const categoryMap = new Map<string, ProfitCategoryRow>();
  const timelineMap = new Map<string, ProfitTimelinePoint>();
  const invoiceRows: ProfitInvoiceRow[] = [];

  const getBucket = (iso?: string): ProfitTimelinePoint | null => {
    const dateOnly = extractDateOnly(iso);
    if (!dateOnly) return null;
    const key = useMonthlyBuckets ? dateOnly.slice(0, 7) : dateOnly;
    let bucket = timelineMap.get(key);
    if (!bucket) {
      bucket = {
        bucketKey: key,
        label: formatBucketLabel(key, useMonthlyBuckets),
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        netProfit: 0,
      };
      timelineMap.set(key, bucket);
    }
    return bucket;
  };

  const addProductContribution = (entry: {
    invoiceId: string;
    date: string;
    reference: string;
    customerName: string;
    branchName: string;
    productId?: string;
    sku?: string;
    name: string;
    category: string;
    productType: ProductType;
    unit: string;
    qty: number;
    unitPrice: number;
    grossTotal: number;
    discountShare: number;
    revenue: number;
    unitCost: number;
    cogs: number;
    missingCost: boolean;
    tierLabel: string;
    channel: 'pos' | 'consignment' | 'siplah';
    channelLabel: string;
  }) => {
    const key = entry.productId || (entry.sku ? `sku:${entry.sku.toUpperCase()}` : `name:${entry.name.toLowerCase()}`);
    const profit = entry.revenue - entry.cogs;
    let row = productMap.get(key);
    if (!row) {
      row = {
        key,
        productId: entry.productId || '',
        sku: entry.sku || '-',
        name: entry.name,
        category: entry.category,
        productType: entry.productType,
        unit: entry.unit || 'pcs',
        txCount: 0,
        qtySold: 0,
        grossRevenue: 0,
        discountOrCommission: 0,
        netRevenue: 0,
        cogs: 0,
        grossProfit: 0,
        avgSellingPrice: 0,
        avgCostPrice: 0,
        profitPerUnit: 0,
        marginPercent: 0,
        missingCost: false,
        channels: { pos: 0, consignment: 0, siplah: 0 },
        channelStats: {
          pos: { qty: 0, revenue: 0, cogs: 0, profit: 0 },
          consignment: { qty: 0, revenue: 0, cogs: 0, profit: 0 },
          siplah: { qty: 0, revenue: 0, cogs: 0, profit: 0 },
        },
        entries: [],
      };
      productMap.set(key, row);
      productInvoiceSets.set(key, new Set<string>());
    }
    const invSet = productInvoiceSets.get(key)!;
    invSet.add(`${entry.channel}:${entry.invoiceId}`);
    row.txCount = invSet.size;
    row.qtySold += entry.qty;
    row.grossRevenue += entry.grossTotal;
    row.discountOrCommission += entry.discountShare;
    row.netRevenue += entry.revenue;
    row.cogs += entry.cogs;
    row.grossProfit += profit;
    row.channels[entry.channel] += entry.qty;
    row.channelStats[entry.channel].qty += entry.qty;
    row.channelStats[entry.channel].revenue += entry.revenue;
    row.channelStats[entry.channel].cogs += entry.cogs;
    row.channelStats[entry.channel].profit += profit;
    if (entry.missingCost && entry.qty > 0) {
      row.missingCost = true;
    }

    row.entries.push({
      invoiceId: entry.invoiceId,
      date: entry.date,
      reference: entry.reference,
      channel: entry.channel,
      channelLabel: entry.channelLabel,
      customerName: entry.customerName,
      branchName: entry.branchName,
      qty: entry.qty,
      unit: entry.unit || 'pcs',
      unitPrice: entry.unitPrice,
      discountShare: entry.discountShare,
      netRevenue: entry.revenue,
      unitCost: entry.unitCost,
      cogs: entry.cogs,
      grossProfit: profit,
      marginPercent: safeMargin(profit, entry.revenue),
      tierLabel: entry.tierLabel,
    });

    let catRow = categoryMap.get(entry.category);
    if (!catRow) {
      catRow = {
        category: entry.category,
        productType: entry.productType,
        itemCount: 0,
        qtySold: 0,
        netRevenue: 0,
        cogs: 0,
        grossProfit: 0,
        marginPercent: 0,
        profitSharePercent: 0,
      };
      categoryMap.set(entry.category, catRow);
    }
    catRow.qtySold += entry.qty;
    catRow.netRevenue += entry.revenue;
    catRow.cogs += entry.cogs;
    catRow.grossProfit += profit;
  };

  // 1. POS Transactions
  if (filters.channel === 'all' || filters.channel === 'pos') {
    for (const tx of transactions) {
      if (tx.status !== 'completed') continue;
      if (!matchesBranch(tx.branchId, filters)) continue;
      if (!isWithinBounds(tx.createdAt, bounds.start, bounds.end)) continue;

      const items = tx.items || [];
      const txSubtotal = tx.subtotal > 0 ? tx.subtotal : items.reduce((s, it) => s + (it.lineTotal || 0), 0);
      const txDiscount = Math.max(0, tx.discountAmount || 0);
      const txTax = Math.max(0, tx.taxAmount || 0);

      let matchedRev = 0;
      let matchedGross = 0;
      let matchedDisc = 0;
      let matchedCogs = 0;
      let matchedQty = 0;
      let matchedAny = false;
      let hasMissingCost = false;
      const invoiceItems: ProfitInvoiceLineItem[] = [];

      for (const item of items) {
        const prod = resolveProd(item.productId, item.sku);
        const category = item.category || prod?.category || 'Lainnya';
        const productType =
          item.productType ||
          (prod
            ? resolveProductType(prod)
            : resolveProductType({ category, sku: item.sku, unit: item.unit }));

        if (!matchesCategoryFilter(category, productType, filters.categoryFilter)) continue;

        matchedAny = true;
        const qty = item.qty || 0;
        const lineGross = Math.max(0, item.lineTotal || qty * item.unitPrice);
        const share = txSubtotal > 0 ? lineGross / txSubtotal : 0;
        const lineDisc = txDiscount * share;
        const lineNetRev = Math.max(0, lineGross - lineDisc);
        const unitCost =
          Number.isFinite(item.costPrice) && item.costPrice > 0
            ? item.costPrice
            : prod?.costPrice || 0;
        const lineCogs = unitCost * qty;
        const lineProfit = lineNetRev - lineCogs;
        const itemMissingCost = unitCost <= 0 && qty > 0;
        if (itemMissingCost) hasMissingCost = true;
        const tierLabel = item.appliedTier
          ? APPLIED_TIER_LABELS[item.appliedTier] || 'Eceran'
          : 'Eceran';

        matchedGross += lineGross;
        matchedDisc += lineDisc;
        matchedRev += lineNetRev;
        matchedCogs += lineCogs;
        matchedQty += qty;

        invoiceItems.push({
          sku: item.sku || prod?.sku || '-',
          name: item.productName,
          category,
          unit: item.unit || prod?.unit || 'pcs',
          qty,
          unitPrice: item.unitPrice || (qty > 0 ? lineGross / qty : 0),
          grossTotal: lineGross,
          discountShare: lineDisc,
          netRevenue: lineNetRev,
          unitCost,
          cogs: lineCogs,
          grossProfit: lineProfit,
          marginPercent: safeMargin(lineProfit, lineNetRev),
          tierLabel,
          missingCost: itemMissingCost,
        });

        addProductContribution({
          invoiceId: tx.id,
          date: tx.createdAt,
          reference: tx.invoiceNumber,
          customerName: tx.memberName || 'Pembeli Umum',
          branchName: tx.branchName || '-',
          productId: item.productId,
          sku: item.sku || prod?.sku,
          name: item.productName,
          category,
          productType,
          unit: item.unit || prod?.unit || 'pcs',
          qty,
          unitPrice: item.unitPrice || (qty > 0 ? lineGross / qty : 0),
          grossTotal: lineGross,
          discountShare: lineDisc,
          revenue: lineNetRev,
          unitCost,
          cogs: lineCogs,
          missingCost: itemMissingCost,
          tierLabel,
          channel: 'pos',
          channelLabel: 'Kasir POS',
        });
      }

      if (!matchedAny) continue;

      const finalGross = isCategoryScoped ? matchedGross : txSubtotal;
      const finalDisc = isCategoryScoped ? matchedDisc : txDiscount;
      const finalNetRev = isCategoryScoped ? matchedRev : Math.max(0, (tx.grandTotal || 0) - txTax);
      const finalCogs = isCategoryScoped
        ? matchedCogs
        : tx.totalCost > 0 || matchedCogs === 0
          ? tx.totalCost
          : matchedCogs;
      const finalTax = isCategoryScoped
        ? txSubtotal > 0
          ? txTax * (matchedGross / txSubtotal)
          : 0
        : txTax;
      const finalProfit = finalNetRev - finalCogs;

      posSummary.count += 1;
      posSummary.qtySold += matchedQty;
      posSummary.grossRevenue += finalGross;
      posSummary.discountOrCommission += finalDisc;
      posSummary.netRevenue += finalNetRev;
      posSummary.taxAmount += finalTax;
      posSummary.cogs += finalCogs;
      posSummary.grossProfit += finalProfit;

      const bucket = getBucket(tx.createdAt);
      if (bucket) {
        bucket.revenue += finalNetRev;
        bucket.cogs += finalCogs;
        bucket.grossProfit += finalProfit;
      }

      invoiceRows.push({
        id: tx.id,
        date: tx.createdAt,
        reference: tx.invoiceNumber,
        channel: 'pos',
        channelLabel: 'Kasir POS',
        customerName: tx.memberName || 'Pembeli Umum',
        branchName: tx.branchName || '-',
        actorName: tx.cashierName || '-',
        paymentInfo: PAYMENT_METHOD_LABELS[tx.paymentMethod] || tx.paymentMethod,
        itemCount: invoiceItems.length,
        totalQty: matchedQty,
        grossRevenue: finalGross,
        discountOrCommission: finalDisc,
        taxAmount: finalTax,
        netRevenue: finalNetRev,
        cogs: finalCogs,
        grossProfit: finalProfit,
        marginPercent: safeMargin(finalProfit, finalNetRev),
        hasMissingCost,
        items: invoiceItems,
      });
    }
  }

  // 2. Consignments
  if (filters.channel === 'all' || filters.channel === 'consignment') {
    for (const c of consignments) {
      if (c.status === 'voided') continue;
      if (!matchesBranch(c.branchId, filters)) continue;
      const effectiveDate = c.consignmentDate || c.createdAt;
      if (!isWithinBounds(effectiveDate, bounds.start, bounds.end)) continue;

      const items = c.items || [];
      const totalGrossSold = items.reduce((s, it) => s + (it.soldAmount || it.qtySold * it.unitPrice), 0);
      if (totalGrossSold <= 0 && (c.grossSoldAmount || 0) <= 0) continue;

      const commRate = totalGrossSold > 0
        ? Math.max(0, Math.min(1, (c.commissionAmount || 0) / totalGrossSold))
        : Math.max(0, Math.min(1, (c.commissionPercent || 0) / 100));

      let matchedGross = 0;
      let matchedComm = 0;
      let matchedRev = 0;
      let matchedCogs = 0;
      let matchedQty = 0;
      let matchedAny = false;
      let hasMissingCost = false;
      const invoiceItems: ProfitInvoiceLineItem[] = [];

      for (const item of items) {
        if ((item.qtySold || 0) <= 0) continue;
        const prod = resolveProd(item.productId, item.sku);
        const category = prod?.category || 'Konsinyasi';
        const productType = prod
          ? resolveProductType(prod)
          : resolveProductType({ category, sku: item.sku, unit: item.unit });

        if (!matchesCategoryFilter(category, productType, filters.categoryFilter)) continue;

        matchedAny = true;
        const qty = item.qtySold;
        const lineGross = Math.max(0, item.soldAmount || qty * item.unitPrice);
        const lineComm = lineGross * commRate;
        const lineNetRev = Math.max(0, lineGross - lineComm);
        const baseUnitCost =
          Number.isFinite(item.costPrice) && item.costPrice > 0
            ? item.costPrice
            : prod?.costPrice || 0;
        const mult = Math.max(1, item.baseQtyMultiplier || 1);
        const effUnitCost = baseUnitCost * mult;
        const lineCogs = effUnitCost * qty;
        const lineProfit = lineNetRev - lineCogs;
        const itemMissingCost = baseUnitCost <= 0 && qty > 0;
        if (itemMissingCost) hasMissingCost = true;
        const tierLabel = `Konsinyasi (Komisi ${c.commissionPercent || 0}%)`;

        matchedGross += lineGross;
        matchedComm += lineComm;
        matchedRev += lineNetRev;
        matchedCogs += lineCogs;
        matchedQty += qty;

        invoiceItems.push({
          sku: item.sku || prod?.sku || '-',
          name: item.name,
          category,
          unit: item.unit || prod?.unit || 'pcs',
          qty,
          unitPrice: item.unitPrice || (qty > 0 ? lineGross / qty : 0),
          grossTotal: lineGross,
          discountShare: lineComm,
          netRevenue: lineNetRev,
          unitCost: effUnitCost,
          cogs: lineCogs,
          grossProfit: lineProfit,
          marginPercent: safeMargin(lineProfit, lineNetRev),
          tierLabel,
          missingCost: itemMissingCost,
        });

        addProductContribution({
          invoiceId: c.id,
          date: effectiveDate,
          reference: c.consignmentNumber,
          customerName: c.partnerStoreName,
          branchName: c.branchName || '-',
          productId: item.productId,
          sku: item.sku || prod?.sku,
          name: item.name,
          category,
          productType,
          unit: item.unit || prod?.unit || 'pcs',
          qty,
          unitPrice: item.unitPrice || (qty > 0 ? lineGross / qty : 0),
          grossTotal: lineGross,
          discountShare: lineComm,
          revenue: lineNetRev,
          unitCost: effUnitCost,
          cogs: lineCogs,
          missingCost: itemMissingCost,
          tierLabel,
          channel: 'consignment',
          channelLabel: 'Konsinyasi',
        });
      }

      if (!matchedAny) continue;

      const finalGross = isCategoryScoped ? matchedGross : c.grossSoldAmount || matchedGross;
      const finalComm = isCategoryScoped ? matchedComm : c.commissionAmount || matchedComm;
      const finalNetRev = isCategoryScoped ? matchedRev : Math.max(0, c.netReceivableAmount ?? matchedRev);
      const finalProfit = finalNetRev - matchedCogs;

      consignmentSummary.count += 1;
      consignmentSummary.qtySold += matchedQty;
      consignmentSummary.grossRevenue += finalGross;
      consignmentSummary.discountOrCommission += finalComm;
      consignmentSummary.netRevenue += finalNetRev;
      consignmentSummary.cogs += matchedCogs;
      consignmentSummary.grossProfit += finalProfit;

      const bucket = getBucket(effectiveDate);
      if (bucket) {
        bucket.revenue += finalNetRev;
        bucket.cogs += matchedCogs;
        bucket.grossProfit += finalProfit;
      }

      invoiceRows.push({
        id: c.id,
        date: effectiveDate,
        reference: c.consignmentNumber,
        channel: 'consignment',
        channelLabel: 'Konsinyasi',
        customerName: c.partnerStoreName,
        branchName: c.branchName || '-',
        actorName: c.salesName || c.createdByName || '-',
        paymentInfo: `Komisi ${c.commissionPercent || 0}%`,
        itemCount: invoiceItems.length,
        totalQty: matchedQty,
        grossRevenue: finalGross,
        discountOrCommission: finalComm,
        taxAmount: 0,
        netRevenue: finalNetRev,
        cogs: matchedCogs,
        grossProfit: finalProfit,
        marginPercent: safeMargin(finalProfit, finalNetRev),
        hasMissingCost,
        items: invoiceItems,
      });
    }
  }

  // 3. SIPLah Orders
  if (filters.channel === 'all' || filters.channel === 'siplah') {
    for (const order of siplahOrders) {
      if (order.status === 'voided') continue;
      if (filters.siplahPaidOnly && order.status !== 'paid' && order.status !== 'completed') {
        continue;
      }
      if (!matchesBranch(order.branchId, filters)) continue;
      const effectiveDate = order.invoiceDate || order.createdAt;
      if (!isWithinBounds(effectiveDate, bounds.start, bounds.end)) continue;

      let matchedGoodsRev = 0;
      let matchedGoodsCogs = 0;
      let matchedQty = 0;
      let matchedAnyItem = false;
      let hasMissingCost = false;
      const invoiceItems: ProfitInvoiceLineItem[] = [];

      for (const item of order.goodsItems || []) {
        const prod = resolveProd(item.productId, item.sku);
        const category = prod?.category || 'Barang SIPLah';
        const productType = prod
          ? resolveProductType(prod)
          : resolveProductType({ category, sku: item.sku || '', unit: item.unit });

        if (!matchesCategoryFilter(category, productType, filters.categoryFilter)) continue;

        matchedAnyItem = true;
        const qty = item.qty || 0;
        const lineRev = Math.max(0, item.subtotal || qty * item.unitPrice);
        const mult = Math.max(1, item.baseQtyMultiplier || 1);
        const baseUnitCost = prod?.costPrice || 0;
        const effUnitCost = baseUnitCost * mult;
        const lineCogs = effUnitCost * qty;
        const lineProfit = lineRev - lineCogs;
        const itemMissingCost = baseUnitCost <= 0 && qty > 0;
        if (itemMissingCost) hasMissingCost = true;
        const tierLabel = order.marketplace || 'SIPLah';

        matchedGoodsRev += lineRev;
        matchedGoodsCogs += lineCogs;
        matchedQty += qty;

        invoiceItems.push({
          sku: item.sku || prod?.sku || '-',
          name: item.name,
          category,
          unit: item.unit || prod?.unit || 'pcs',
          qty,
          unitPrice: item.unitPrice || (qty > 0 ? lineRev / qty : 0),
          grossTotal: lineRev,
          discountShare: 0,
          netRevenue: lineRev,
          unitCost: effUnitCost,
          cogs: lineCogs,
          grossProfit: lineProfit,
          marginPercent: safeMargin(lineProfit, lineRev),
          tierLabel,
          missingCost: itemMissingCost,
        });

        addProductContribution({
          invoiceId: order.id,
          date: effectiveDate,
          reference: order.invoiceNumber,
          customerName: order.schoolName,
          branchName: order.branchName || '-',
          productId: item.productId,
          sku: item.sku || prod?.sku,
          name: item.name,
          category,
          productType,
          unit: item.unit || prod?.unit || 'pcs',
          qty,
          unitPrice: item.unitPrice || (qty > 0 ? lineRev / qty : 0),
          grossTotal: lineRev,
          discountShare: 0,
          revenue: lineRev,
          unitCost: effUnitCost,
          cogs: lineCogs,
          missingCost: itemMissingCost,
          tierLabel,
          channel: 'siplah',
          channelLabel: 'SIPLah Sekolah',
        });
      }

      const serviceFee = isCategoryScoped ? 0 : Math.max(0, order.totalServiceFee || 0);
      const siplahTax = isCategoryScoped
        ? 0
        : Math.max(0, (order.servicePpn || 0) + (order.goodsPpn || 0));

      if (serviceFee > 0) {
        invoiceItems.push({
          sku: 'JASA-SIPLAH',
          name: `Biaya Jasa Pengadaan SIPLah (${order.poEntries?.length || 0} PO)`,
          category: 'Jasa SIPLah',
          unit: 'paket',
          qty: 1,
          unitPrice: serviceFee,
          grossTotal: serviceFee,
          discountShare: 0,
          netRevenue: serviceFee,
          unitCost: 0,
          cogs: 0,
          grossProfit: serviceFee,
          marginPercent: 100,
          tierLabel: order.marketplace || 'SIPLah',
          missingCost: false,
        });
      }

      if (!matchedAnyItem && serviceFee <= 0) continue;

      const orderNetRev = matchedGoodsRev + serviceFee;
      const orderProfit = orderNetRev - matchedGoodsCogs;

      siplahSummary.count += 1;
      siplahSummary.qtySold += matchedQty;
      siplahSummary.grossRevenue += orderNetRev;
      siplahSummary.netRevenue += orderNetRev;
      siplahSummary.taxAmount += siplahTax;
      siplahSummary.cogs += matchedGoodsCogs;
      siplahSummary.grossProfit += orderProfit;

      const bucket = getBucket(effectiveDate);
      if (bucket) {
        bucket.revenue += orderNetRev;
        bucket.cogs += matchedGoodsCogs;
        bucket.grossProfit += orderProfit;
      }

      invoiceRows.push({
        id: order.id,
        date: effectiveDate,
        reference: order.invoiceNumber,
        channel: 'siplah',
        channelLabel: 'SIPLah Sekolah',
        customerName: order.schoolName,
        branchName: order.branchName || '-',
        actorName: order.marketingName || order.createdByName || '-',
        paymentInfo: `${order.marketplace} · ${SIPLAH_STATUS_LABELS[order.status] || order.status}`,
        itemCount: invoiceItems.length,
        totalQty: matchedQty,
        grossRevenue: orderNetRev,
        discountOrCommission: 0,
        taxAmount: siplahTax,
        netRevenue: orderNetRev,
        cogs: matchedGoodsCogs,
        grossProfit: orderProfit,
        marginPercent: safeMargin(orderProfit, orderNetRev),
        hasMissingCost,
        items: invoiceItems,
      });
    }
  }

  // 4. Sales Returns (applies to POS / All channels)
  let returnsCount = 0;
  let returnsRevenueImpact = 0;
  let returnsCogsRecovery = 0;
  let damagedReturnLoss = 0;

  if (filters.channel === 'all' || filters.channel === 'pos') {
    for (const ret of salesReturns) {
      if (!matchesBranch(ret.branchId, filters)) continue;
      if (!isWithinBounds(ret.createdAt, bounds.start, bounds.end)) continue;

      let retRev = 0;
      let retGoodCogs = 0;
      let retDamagedCogs = 0;
      let exchRev = 0;
      let exchCogs = 0;
      let matchedAny = false;

      for (const item of ret.items || []) {
        const prod = resolveProd(item.productId, item.sku);
        const category = prod?.category || 'Lainnya';
        const productType = prod
          ? resolveProductType(prod)
          : resolveProductType({ category, sku: item.sku, unit: item.unit });
        if (!matchesCategoryFilter(category, productType, filters.categoryFilter)) continue;

        matchedAny = true;
        const lineRev = Math.max(0, item.lineTotal || item.qty * item.unitPrice);
        const lineCost = (prod?.costPrice || 0) * (item.qty || 0);
        retRev += lineRev;
        if (item.condition === 'good') {
          retGoodCogs += lineCost;
        } else {
          retDamagedCogs += lineCost;
        }
      }

      for (const ex of ret.exchangeItems || []) {
        const prod = resolveProd(ex.productId, ex.sku);
        const category = prod?.category || 'Lainnya';
        const productType = prod
          ? resolveProductType(prod)
          : resolveProductType({ category, sku: ex.sku, unit: ex.unit });
        if (!matchesCategoryFilter(category, productType, filters.categoryFilter)) continue;

        matchedAny = true;
        exchRev += Math.max(0, ex.lineTotal || ex.qty * ex.unitPrice);
        exchCogs += (prod?.costPrice || 0) * (ex.qty || 0);
      }

      if (!matchedAny) continue;

      returnsCount += 1;
      const netRevDrop = retRev - exchRev;
      const netCogsRecovered = retGoodCogs - exchCogs;
      const netProfitDrop = netRevDrop - netCogsRecovered;

      returnsRevenueImpact += netRevDrop;
      returnsCogsRecovery += netCogsRecovered;
      damagedReturnLoss += retDamagedCogs;

      const bucket = getBucket(ret.createdAt);
      if (bucket) {
        bucket.revenue -= netRevDrop;
        bucket.cogs -= netCogsRecovered;
        bucket.grossProfit -= netProfitDrop;
      }
    }
  }

  const returnsProfitImpact = returnsRevenueImpact - returnsCogsRecovery;

  // 5. Operating Expenses (Cash Movements)
  const expenseMap = new Map<CashMovementCategory, ProfitExpenseCategoryRow>();
  const expenseRecords: CashMovementRecord[] = [];
  let totalOperatingExpenses = 0;

  if (!isCategoryScoped) {
    for (const mv of cashMovements) {
      if (mv.type !== 'expense') continue;
      if (NON_OPERATING_EXPENSE_CATEGORIES.has(mv.category)) continue;
      if (!matchesBranch(mv.branchId, filters)) continue;
      if (!isWithinBounds(mv.createdAt, bounds.start, bounds.end)) continue;

      const amt = Math.max(0, mv.amount || 0);
      totalOperatingExpenses += amt;
      expenseRecords.push(mv);

      let cat = expenseMap.get(mv.category);
      if (!cat) {
        cat = {
          category: mv.category,
          label: CASH_MOVEMENT_CATEGORY_LABELS[mv.category] || mv.category,
          count: 0,
          amount: 0,
        };
        expenseMap.set(mv.category, cat);
      }
      cat.count += 1;
      cat.amount += amt;

      const bucket = getBucket(mv.createdAt);
      if (bucket) {
        bucket.expenses += amt;
      }
    }
  }

  posSummary.marginPercent = safeMargin(posSummary.grossProfit, posSummary.netRevenue);
  consignmentSummary.marginPercent = safeMargin(
    consignmentSummary.grossProfit,
    consignmentSummary.netRevenue
  );
  siplahSummary.marginPercent = safeMargin(siplahSummary.grossProfit, siplahSummary.netRevenue);

  const totalTransactions = posSummary.count + consignmentSummary.count + siplahSummary.count;
  const totalQtySold = posSummary.qtySold + consignmentSummary.qtySold + siplahSummary.qtySold;
  const totalGrossRevenue =
    posSummary.grossRevenue + consignmentSummary.grossRevenue + siplahSummary.grossRevenue;
  const totalDiscountAndCommission =
    posSummary.discountOrCommission +
    consignmentSummary.discountOrCommission +
    siplahSummary.discountOrCommission;
  const totalNetRevenue =
    posSummary.netRevenue +
    consignmentSummary.netRevenue +
    siplahSummary.netRevenue -
    returnsRevenueImpact;
  const totalTaxCollected = posSummary.taxAmount + siplahSummary.taxAmount;
  const totalCogs =
    posSummary.cogs + consignmentSummary.cogs + siplahSummary.cogs - returnsCogsRecovery;
  const totalGrossProfit = totalNetRevenue - totalCogs;
  const grossMarginPercent = safeMargin(totalGrossProfit, totalNetRevenue);
  const netProfit = totalGrossProfit - totalOperatingExpenses;
  const netMarginPercent = safeMargin(netProfit, totalNetRevenue);

  // Finalize products with unit economics & sorted transaction history
  const productRows: ProfitProductRow[] = Array.from(productMap.values()).map((r) => {
    const qty = r.qtySold > 0 ? r.qtySold : 1;
    r.entries.sort((a, b) => b.date.localeCompare(a.date));
    return {
      ...r,
      avgSellingPrice: r.qtySold > 0 ? r.netRevenue / qty : 0,
      avgCostPrice: r.qtySold > 0 ? r.cogs / qty : 0,
      profitPerUnit: r.qtySold > 0 ? r.grossProfit / qty : 0,
      marginPercent: safeMargin(r.grossProfit, r.netRevenue),
    };
  });

  const categoryItemCounts = new Map<string, number>();
  const bookSummary = { revenue: 0, cogs: 0, profit: 0, qty: 0, marginPercent: 0 };
  const atkSummary = { revenue: 0, cogs: 0, profit: 0, qty: 0, marginPercent: 0 };
  let missingCostProductCount = 0;
  let negativeMarginProductCount = 0;

  for (const r of productRows) {
    categoryItemCounts.set(r.category, (categoryItemCounts.get(r.category) || 0) + 1);
    if (r.missingCost) missingCostProductCount += 1;
    if (r.grossProfit < 0) negativeMarginProductCount += 1;

    const target = r.productType === 'book' ? bookSummary : atkSummary;
    target.revenue += r.netRevenue;
    target.cogs += r.cogs;
    target.profit += r.grossProfit;
    target.qty += r.qtySold;
  }
  bookSummary.marginPercent = safeMargin(bookSummary.profit, bookSummary.revenue);
  atkSummary.marginPercent = safeMargin(atkSummary.profit, atkSummary.revenue);

  const positiveCategoryProfitSum = Array.from(categoryMap.values()).reduce(
    (s, c) => s + Math.max(0, c.grossProfit),
    0
  );

  const categoryRows: ProfitCategoryRow[] = Array.from(categoryMap.values())
    .map((c) => ({
      ...c,
      itemCount: categoryItemCounts.get(c.category) || 0,
      marginPercent: safeMargin(c.grossProfit, c.netRevenue),
      profitSharePercent:
        positiveCategoryProfitSum > 0 && c.grossProfit > 0
          ? (c.grossProfit / positiveCategoryProfitSum) * 100
          : 0,
    }))
    .sort((a, b) => b.grossProfit - a.grossProfit);

  const timeline = Array.from(timelineMap.values())
    .sort((a, b) => a.bucketKey.localeCompare(b.bucketKey))
    .map((pt) => ({
      ...pt,
      netProfit: pt.grossProfit - pt.expenses,
    }));

  const expenseByCategory = Array.from(expenseMap.values()).sort((a, b) => b.amount - a.amount);
  expenseRecords.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  invoiceRows.sort((a, b) => b.date.localeCompare(a.date));

  return {
    periodLabel: bounds.label,
    isCategoryScoped,
    pos: posSummary,
    consignment: consignmentSummary,
    siplah: siplahSummary,
    returnsCount,
    returnsRevenueImpact,
    returnsCogsRecovery,
    returnsProfitImpact,
    damagedReturnLoss,
    totalTransactions,
    totalQtySold,
    totalGrossRevenue,
    totalDiscountAndCommission,
    totalNetRevenue,
    totalTaxCollected,
    totalCogs,
    totalGrossProfit,
    grossMarginPercent,
    totalOperatingExpenses,
    expenseCount: expenseRecords.length,
    expenseByCategory,
    expenseRecords,
    netProfit,
    netMarginPercent,
    bookSummary,
    atkSummary,
    productRows,
    categoryRows,
    timeline,
    invoiceRows,
    missingCostProductCount,
    negativeMarginProductCount,
  };
}
