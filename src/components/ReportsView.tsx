import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BookOpen,
  Building2,
  Eye,
  FileSpreadsheet,
  FileText,
  Package,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  CategoryRecord,
  Distributor,
  DistributorPurchase,
  Member,
  MEMBER_TIER_LABELS,
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
  Product,
  ProductType,
  resolveProductType,
  StockLogRecord,
  StoreConfig,
  TransactionItemRecord,
  TransactionMemberTier,
  TransactionRecord,
  getProductBranchStock,
} from '../types/pos';
import {
  formatCompactRupiah,
  formatDateTime,
  formatNumber,
  formatRupiah,
  formatShortDate,
  parseIsoDate,
} from '../lib/pricing';
import { voidTransactionApi } from '../lib/apiClient';
import {
  exportDistributorsReportPdf,
  exportInventoryReportPdf,
  exportMembersReportPdf,
  exportSalesReportPdf,
  exportStockLogsPdf,
} from '../lib/pdfReports';
import { exportProductsToExcel } from '../lib/excelImport';
import { ReceiptModal } from './ReceiptModal';

interface ReportsViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  operatorName: string;
  categories: CategoryRecord[];
  transactions: TransactionRecord[];
  products: Product[];
  stockLogs: StockLogRecord[];
  members: Member[];
  distributors: Distributor[];
  purchases: DistributorPurchase[];
  canViewProfit: boolean;
  canSeeCost: boolean;
  canVoid: boolean;
  onRefreshState: () => Promise<void>;
}

type DateRangeKey = 'today' | '7d' | '30d' | 'all';
type TaxFilterKey = 'all' | 'ppn' | 'non_ppn';

const RANGE_LABELS: Record<DateRangeKey, string> = {
  today: 'Hari Ini',
  '7d': '7 Hari',
  '30d': '30 Hari',
  all: 'Semua',
};

const TAX_FILTER_LABELS: Record<TaxFilterKey, string> = {
  all: 'Semua Pajak',
  ppn: 'Khusus PPN',
  non_ppn: 'Khusus Non PPN',
};

const FILTER_ALL = '__ALL__';
const FILTER_BOOKS = '__BOOKS__';
const FILTER_ATK = '__ATK__';

export const ReportsView: React.FC<ReportsViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  operatorName,
  categories,
  transactions,
  products,
  stockLogs,
  members,
  distributors,
  purchases,
  canViewProfit,
  canSeeCost,
  canVoid,
  onRefreshState,
}) => {
  const [range, setRange] = useState<DateRangeKey>('30d');
  const [branchFilter, setBranchFilter] = useState<string>(
    isBranchLocked ? activeBranch.id : 'all'
  );
  const [categoryFilter, setCategoryFilter] = useState<string>(FILTER_ALL);
  const [taxFilter, setTaxFilter] = useState<TaxFilterKey>('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'voided'>('all');

  useEffect(() => {
    if (isBranchLocked) {
      setBranchFilter(activeBranch.id);
    }
  }, [isBranchLocked, activeBranch.id]);

  const [selectedReceipt, setSelectedReceipt] = useState<TransactionRecord | null>(null);
  const [voidTarget, setVoidTarget] = useState<TransactionRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);

  const productLookup = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const getItemMeta = (
    item: TransactionItemRecord
  ): { category: string; productType: ProductType } => {
    const prod = productLookup.get(item.productId);
    const category = item.category || prod?.category || 'Lainnya';
    const productType: ProductType =
      item.productType ||
      (prod
        ? resolveProductType(prod)
        : resolveProductType({ category, sku: item.sku, unit: item.unit }));
    return { category, productType };
  };

  const mainBranchId = useMemo(
    () => branches.find((b) => b.isMain)?.id || branches[0]?.id || 'br_pusat',
    [branches]
  );

  const activeBranchFilterLabel = useMemo(() => {
    if (branchFilter === 'all') return 'Semua Cabang';
    return branches.find((b) => b.id === branchFilter)?.name || activeBranch.name;
  }, [branchFilter, branches, activeBranch.name]);

  const branchScopedStockLogs = useMemo(() => {
    if (branchFilter === 'all') return stockLogs;
    return stockLogs.filter((l) => (l.branchId || mainBranchId) === branchFilter);
  }, [stockLogs, branchFilter, mainBranchId]);

  const branchScopedPurchases = useMemo(() => {
    if (branchFilter === 'all') return purchases;
    return purchases.filter((p) => (p.branchId || mainBranchId) === branchFilter);
  }, [purchases, branchFilter, mainBranchId]);

  // Separate inventory summaries for Books vs ATK & Other Categories
  const inventorySplit = useMemo(() => {
    const bookProducts = products.filter((p) => resolveProductType(p) === 'book');
    const atkProducts = products.filter((p) => resolveProductType(p) === 'atk');
    const getQty = (p: Product) =>
      branchFilter === 'all' ? p.stock : getProductBranchStock(p, branchFilter);
    const summarize = (list: Product[]) => ({
      list,
      skuCount: list.length,
      totalQty: list.reduce((s, p) => s + getQty(p), 0),
      lowCount: list.filter((p) => {
        const q = getQty(p);
        return q > 0 && q <= p.minStock;
      }).length,
      outCount: list.filter((p) => getQty(p) <= 0).length,
      assetValue: list.reduce((s, p) => s + getQty(p) * p.costPrice, 0),
    });
    return {
      books: summarize(bookProducts),
      atk: summarize(atkProducts),
    };
  }, [products, branchFilter]);

  const categoryOptions = useMemo(() => {
    const names = new Set<string>();
    for (const c of categories) {
      if (c.name) names.add(c.name);
    }
    for (const p of products) {
      if (p.category) names.add(p.category);
    }
    for (const tx of transactions) {
      for (const item of tx.items) {
        if (item.category) names.add(item.category);
      }
    }
    return Array.from(names).sort();
  }, [categories, products, transactions]);

  const activeCategoryLabel =
    categoryFilter === FILTER_ALL
      ? 'Semua Kategori'
      : categoryFilter === FILTER_BOOKS
        ? 'Semua Buku'
        : categoryFilter === FILTER_ATK
          ? 'Semua ATK & Lainnya'
          : categoryFilter;

  const isCategoryScoped = categoryFilter !== FILTER_ALL;

  const rangeAndTaxAllBranches = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const msPerDay = 86_400_000;

    return transactions.filter((tx) => {
      if (taxFilter === 'ppn' && tx.taxAmount <= 0) return false;
      if (taxFilter === 'non_ppn' && tx.taxAmount > 0) return false;
      if (range === 'all') return true;
      const txTime = parseIsoDate(tx.createdAt).getTime();
      if (range === 'today') return txTime >= startOfToday;
      if (range === '7d') return txTime >= startOfToday - 6 * msPerDay;
      if (range === '30d') return txTime >= startOfToday - 29 * msPerDay;
      return true;
    });
  }, [transactions, range, taxFilter]);

  const rangeAndTaxTransactions = useMemo(() => {
    if (branchFilter === 'all') return rangeAndTaxAllBranches;
    return rangeAndTaxAllBranches.filter(
      (tx) => (tx.branchId || mainBranchId) === branchFilter
    );
  }, [rangeAndTaxAllBranches, branchFilter, mainBranchId]);

  const branchBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { branchId: string; branchName: string; branchCode: string; count: number; revenue: number; profit: number }
    >();
    branches.forEach((b) => {
      map.set(b.id, {
        branchId: b.id,
        branchName: b.name,
        branchCode: b.code,
        count: 0,
        revenue: 0,
        profit: 0,
      });
    });
    for (const tx of rangeAndTaxAllBranches) {
      if (tx.status !== 'completed') continue;
      const bid = tx.branchId || mainBranchId;
      const bucket = map.get(bid);
      if (bucket) {
        bucket.count += 1;
        bucket.revenue += tx.grandTotal;
        bucket.profit += tx.grossProfit;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [branches, rangeAndTaxAllBranches, mainBranchId]);

  const matchesCategoryFilter = (item: TransactionItemRecord): boolean => {
    if (categoryFilter === FILTER_ALL) return true;
    const meta = getItemMeta(item);
    if (categoryFilter === FILTER_BOOKS) return meta.productType === 'book';
    if (categoryFilter === FILTER_ATK) return meta.productType === 'atk';
    return meta.category === categoryFilter;
  };

  // Compute scoped transaction entries (if a category filter is chosen, compute exact item totals for that category)
  const scopedEntries = useMemo(() => {
    return rangeAndTaxTransactions
      .map((tx) => {
        if (!isCategoryScoped) {
          return {
            tx,
            matchingItems: tx.items,
            scopedQty: tx.itemCount,
            scopedRevenue: tx.grandTotal,
            scopedCost: tx.totalCost,
            scopedProfit: tx.grossProfit,
            scopedTax: tx.taxAmount,
            scopedSummary: tx.itemsSummary,
          };
        }
        const matchingItems = tx.items.filter(matchesCategoryFilter);
        if (matchingItems.length === 0) return null;

        const scopedSubtotal = matchingItems.reduce((s, i) => s + i.lineTotal, 0);
        const scopedCost = matchingItems.reduce((s, i) => s + Math.round(i.costPrice * i.qty), 0);
        const scopedQty = matchingItems.reduce((s, i) => s + i.qty, 0);
        const ratio = tx.subtotal > 0 ? scopedSubtotal / tx.subtotal : 0;
        const scopedTax = Math.round(tx.taxAmount * ratio);
        const scopedRevenue = scopedSubtotal + scopedTax;
        const scopedProfit = scopedSubtotal - scopedCost;
        const scopedSummary = matchingItems.map((i) => `${i.productName} ${i.qty}x`).join(', ');

        return {
          tx,
          matchingItems,
          scopedQty,
          scopedRevenue,
          scopedCost,
          scopedProfit,
          scopedTax,
          scopedSummary,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [rangeAndTaxTransactions, isCategoryScoped, categoryFilter, productLookup]);

  const completedEntries = useMemo(
    () => scopedEntries.filter((e) => e.tx.status === 'completed'),
    [scopedEntries]
  );

  const summary = useMemo(() => {
    const totalRevenue = completedEntries.reduce((s, e) => s + e.scopedRevenue, 0);
    const totalProfit = completedEntries.reduce((s, e) => s + e.scopedProfit, 0);
    const totalCost = completedEntries.reduce((s, e) => s + e.scopedCost, 0);
    const totalTax = completedEntries.reduce((s, e) => s + e.scopedTax, 0);
    const totalQty = completedEntries.reduce((s, e) => s + e.scopedQty, 0);
    const totalDiscount = completedEntries.reduce((s, e) => s + e.tx.discountAmount, 0);
    const txCount = completedEntries.length;
    const voidCount = scopedEntries.length - txCount;
    const avgBasket = txCount > 0 ? Math.round(totalRevenue / txCount) : 0;
    const netBeforeTax = Math.max(0, totalRevenue - totalTax);
    const marginPct = netBeforeTax > 0 ? (totalProfit / netBeforeTax) * 100 : 0;
    return {
      totalRevenue,
      totalProfit,
      totalCost,
      totalTax,
      totalQty,
      totalDiscount,
      txCount,
      voidCount,
      avgBasket,
      marginPct,
    };
  }, [completedEntries, scopedEntries.length]);

  const dailyChartData = useMemo(() => {
    const map = new Map<string, { dateKey: string; label: string; omzet: number; laba: number }>();
    for (const entry of completedEntries) {
      const d = parseIsoDate(entry.tx.createdAt);
      const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const existing = map.get(dateKey);
      if (existing) {
        existing.omzet += entry.scopedRevenue;
        existing.laba += entry.scopedProfit;
      } else {
        map.set(dateKey, {
          dateKey,
          label: formatShortDate(d),
          omzet: entry.scopedRevenue,
          laba: entry.scopedProfit,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [completedEntries]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { category: string; qty: number; revenue: number; profit: number; productType: ProductType }
    >();
    const completedAllInRange = rangeAndTaxTransactions.filter((t) => t.status === 'completed');
    for (const tx of completedAllInRange) {
      for (const item of tx.items) {
        const meta = getItemMeta(item);
        const existing = map.get(meta.category);
        const lineProfit = item.lineTotal - Math.round(item.costPrice * item.qty);
        if (existing) {
          existing.qty += item.qty;
          existing.revenue += item.lineTotal;
          existing.profit += lineProfit;
        } else {
          map.set(meta.category, {
            category: meta.category,
            qty: item.qty,
            revenue: item.lineTotal,
            profit: lineProfit,
            productType: meta.productType,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [rangeAndTaxTransactions, productLookup]);

  const paymentBreakdown = useMemo(() => {
    const methods: PaymentMethod[] = ['cash', 'qris', 'transfer', 'card'];
    return methods.map((m) => {
      const rows = completedEntries.filter((e) => e.tx.paymentMethod === m);
      return {
        method: m,
        count: rows.length,
        total: rows.reduce((s, e) => s + e.scopedRevenue, 0),
      };
    });
  }, [completedEntries]);

  const tierBreakdown = useMemo(() => {
    const tiers: TransactionMemberTier[] = ['walkin', 'regular', 'gold', 'platinum'];
    return tiers.map((tier) => {
      const rows = completedEntries.filter((e) => {
        const normalized: TransactionMemberTier =
          e.tx.memberTier === 'silver' ? 'regular' : e.tx.memberTier;
        return normalized === tier;
      });
      return {
        tier,
        count: rows.length,
        total: rows.reduce((s, e) => s + e.scopedRevenue, 0),
      };
    });
  }, [completedEntries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedEntries.filter((entry) => {
      const tx = entry.tx;
      if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
      if (!q) return true;
      return (
        tx.invoiceNumber.toLowerCase().includes(q) ||
        tx.memberName.toLowerCase().includes(q) ||
        tx.cashierName.toLowerCase().includes(q) ||
        entry.scopedSummary.toLowerCase().includes(q)
      );
    });
  }, [scopedEntries, search, statusFilter]);

  const handleExportSalesPdf = () => {
    const completedFiltered = filteredEntries.filter((e) => e.tx.status === 'completed');
    exportSalesReportPdf({
      store,
      operatorName,
      periodLabel: RANGE_LABELS[range],
      branchLabel: activeBranchFilterLabel,
      categoryLabel: activeCategoryLabel,
      taxFilterLabel: taxFilter === 'all' ? 'Semua' : TAX_FILTER_LABELS[taxFilter],
      transactions: filteredEntries.map((e) => e.tx),
      includeProfit: canViewProfit,
      ...(isCategoryScoped
        ? {
            categorySummaryOverride: {
              txCount: completedFiltered.length,
              totalQty: completedFiltered.reduce((s, e) => s + e.scopedQty, 0),
              totalRevenue: completedFiltered.reduce((s, e) => s + e.scopedRevenue, 0),
              totalCost: completedFiltered.reduce((s, e) => s + e.scopedCost, 0),
              totalProfit: completedFiltered.reduce((s, e) => s + e.scopedProfit, 0),
              totalTax: completedFiltered.reduce((s, e) => s + e.scopedTax, 0),
              totalDiscount: completedFiltered.reduce((s, e) => s + e.tx.discountAmount, 0),
            },
            categoryRows: filteredEntries.map((e) => ({
              invoiceNumber: e.tx.invoiceNumber,
              createdAt: e.tx.createdAt,
              status: e.tx.status,
              memberName: e.tx.memberName,
              memberTier: e.tx.memberTier,
              cashierName: e.tx.cashierName,
              itemsSummary: e.scopedSummary,
              paymentMethod: e.tx.paymentMethod,
              taxLabel: e.tx.taxAmount > 0 ? `PPN ${e.tx.taxRate}%` : 'Non PPN',
              grandTotal: e.scopedRevenue,
              totalCost: e.scopedCost,
              grossProfit: e.scopedProfit,
            })),
          }
        : {}),
    });
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setVoiding(true);
    setVoidError(null);
    try {
      await voidTransactionApi(voidTarget.id, voidReason);
      await onRefreshState();
      setVoidTarget(null);
      setVoidReason('');
    } catch (err) {
      setVoidError(err instanceof Error ? err.message : 'Gagal membatalkan transaksi.');
    } finally {
      setVoiding(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pusat Ekspor Laporan Format PDF & Filter Kategori / Pajak */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Pusat Laporan Penjualan &amp; Data Barang Terpisah (PDF)
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Filter penjualan berdasarkan periode, kategori barang, dan status PPN — serta unduh
              laporan Data Buku dan Data ATK secara terpisah
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg self-start">
            {(Object.keys(RANGE_LABELS) as DateRangeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  range === key
                    ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                {RANGE_LABELS[key]}
              </button>
            ))}
          </div>
        </div>

        {/* Sales Branch, Category & PPN Filter Bar */}
        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-zinc-100 dark:border-zinc-800/70">
          {branches.length > 0 && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="report-branch-filter"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap inline-flex items-center gap-1"
              >
                <Building2 className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500" />
                Cabang:
              </label>
              <select
                id="report-branch-filter"
                value={branchFilter}
                disabled={isBranchLocked}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="px-3 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600 disabled:opacity-60"
              >
                {!isBranchLocked && <option value="all">Semua Cabang (Gabungan)</option>}
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-2">
            <label
              htmlFor="report-category-filter"
              className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap"
            >
              Kategori:
            </label>
            <select
              id="report-category-filter"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
            >
              <option value={FILTER_ALL}>Semua Kategori</option>
              <optgroup label="Kelompok Barang">
                <option value={FILTER_BOOKS}>Khusus Semua Buku</option>
                <option value={FILTER_ATK}>Khusus Semua ATK &amp; Lainnya</option>
              </optgroup>
              <optgroup label="Per Kategori">
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
            {(Object.keys(TAX_FILTER_LABELS) as TaxFilterKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setTaxFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  taxFilter === key
                    ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                {TAX_FILTER_LABELS[key]}
              </button>
            ))}
          </div>

          {(categoryFilter !== FILTER_ALL ||
            taxFilter !== 'all' ||
            (!isBranchLocked && branchFilter !== 'all')) && (
            <button
              type="button"
              onClick={() => {
                setCategoryFilter(FILTER_ALL);
                setTaxFilter('all');
                if (!isBranchLocked) setBranchFilter('all');
              }}
              className="text-xs font-semibold text-brand-700 dark:text-brand-500 hover:underline"
            >
              Reset Filter
            </button>
          )}
        </div>

        {/* PDF Action Strip */}
        <div className="flex flex-wrap gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800/70">
          <button
            type="button"
            onClick={handleExportSalesPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF Penjualan ({activeBranchFilterLabel})
          </button>
          <button
            type="button"
            onClick={() =>
              exportInventoryReportPdf({
                store,
                operatorName,
                products,
                includeCost: canSeeCost,
                scope: 'book',
                branchId: branchFilter === 'all' ? undefined : branchFilter,
                branchLabel: activeBranchFilterLabel,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-zinc-900 dark:bg-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-zinc-200 rounded-lg cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            PDF Data Buku ({inventorySplit.books.skuCount})
          </button>
          <button
            type="button"
            onClick={() =>
              exportInventoryReportPdf({
                store,
                operatorName,
                products,
                includeCost: canSeeCost,
                scope: 'atk',
                branchId: branchFilter === 'all' ? undefined : branchFilter,
                branchLabel: activeBranchFilterLabel,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg cursor-pointer"
          >
            <Package className="w-3.5 h-3.5" />
            PDF Data ATK &amp; Lainnya ({inventorySplit.atk.skuCount})
          </button>
          <button
            type="button"
            onClick={() =>
              exportStockLogsPdf({ store, operatorName, logs: branchScopedStockLogs })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF Mutasi Stok
          </button>
          <button
            type="button"
            onClick={() => exportMembersReportPdf({ store, operatorName, members })}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF Member
          </button>
          <button
            type="button"
            onClick={() =>
              exportDistributorsReportPdf({
                store,
                operatorName,
                distributors,
                purchases: branchScopedPurchases,
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF Distributor
          </button>
        </div>
      </div>

      {/* Laporan Data Barang Terpisah: Ringkasan Data Buku vs Data ATK & Lainnya */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4 flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-brand-700 dark:text-brand-500" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Laporan Data Buku
              </h3>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="text-xl font-bold font-mono tabular-nums text-zinc-900 dark:text-white">
                {formatNumber(inventorySplit.books.skuCount)} judul
              </span>
              <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatNumber(inventorySplit.books.totalQty)} eksemplar
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              {canSeeCost ? `Aset HPP: ${formatRupiah(inventorySplit.books.assetValue)} · ` : ''}
              {inventorySplit.books.lowCount} menipis · {inventorySplit.books.outCount} habis
            </p>
          </div>
          <div className="flex flex-col gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                exportInventoryReportPdf({
                  store,
                  operatorName,
                  products,
                  includeCost: canSeeCost,
                  scope: 'book',
                  branchId: branchFilter === 'all' ? undefined : branchFilter,
                  branchLabel: activeBranchFilterLabel,
                })
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Unduh PDF
            </button>
            <button
              type="button"
              onClick={() =>
                exportProductsToExcel({
                  products,
                  includeCost: canSeeCost,
                  scope: 'book',
                  branchId: branchFilter === 'all' ? undefined : branchFilter,
                  branchLabel: activeBranchFilterLabel,
                })
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4 flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-brand-700 dark:text-brand-500" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Laporan Data ATK &amp; Kategori Lain
              </h3>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="text-xl font-bold font-mono tabular-nums text-zinc-900 dark:text-white">
                {formatNumber(inventorySplit.atk.skuCount)} item
              </span>
              <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatNumber(inventorySplit.atk.totalQty)} stok
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              {canSeeCost ? `Aset HPP: ${formatRupiah(inventorySplit.atk.assetValue)} · ` : ''}
              {inventorySplit.atk.lowCount} menipis · {inventorySplit.atk.outCount} habis
            </p>
          </div>
          <div className="flex flex-col gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                exportInventoryReportPdf({
                  store,
                  operatorName,
                  products,
                  includeCost: canSeeCost,
                  scope: 'atk',
                  branchId: branchFilter === 'all' ? undefined : branchFilter,
                  branchLabel: activeBranchFilterLabel,
                })
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Unduh PDF
            </button>
            <button
              type="button"
              onClick={() =>
                exportProductsToExcel({
                  products,
                  includeCost: canSeeCost,
                  scope: 'atk',
                  branchId: branchFilter === 'all' ? undefined : branchFilter,
                  branchLabel: activeBranchFilterLabel,
                })
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel
            </button>
          </div>
        </div>
      </div>

      {/* 4-Column Financial KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
            Omzet · {activeCategoryLabel}
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatRupiah(summary.totalRevenue)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            PPN: {formatRupiah(summary.totalTax)}
          </p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Laba Kotor Otomatis</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-brand-700 dark:text-brand-500 mt-1">
            {canViewProfit ? formatRupiah(summary.totalProfit) : 'Terbatas'}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            {canViewProfit
              ? `Margin: ${summary.marginPct.toFixed(1)}%`
              : 'Dibatasi pengaturan hak akses'}
          </p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Transaksi &amp; Qty Terjual</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(summary.txCount)} nota
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            {formatNumber(summary.totalQty)} unit terjual · {summary.voidCount} void
          </p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Rata-rata Keranjang</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatRupiah(summary.avgBasket)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Hemat member: {formatRupiah(summary.totalDiscount)}
          </p>
        </div>
      </div>

      {/* Charts & Breakdowns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Grafik Omzet &amp; Laba Kotor Harian ({activeCategoryLabel})
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Dihitung otomatis dari transaksi kasir yang selesai
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-zinc-600 dark:text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-zinc-900 dark:bg-zinc-100 inline-block" />
                Omzet
              </span>
              {canViewProfit && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-brand-600 inline-block" />
                  Laba Kotor
                </span>
              )}
            </div>
          </div>

          {dailyChartData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-sm text-zinc-400 dark:text-zinc-500 border border-dashed border-zinc-200/90 dark:border-zinc-800 rounded-lg">
              Belum ada transaksi selesai pada filter ini.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => formatCompactRupiah(Number(v))}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    width={72}
                  />
                  <Tooltip
                    formatter={(value) => formatRupiah(Number(value))}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                  <Bar dataKey="omzet" name="Omzet" fill="#0F172A" radius={[4, 4, 0, 0]} maxBarSize={36} />
                  {canViewProfit && (
                    <Bar dataKey="laba" name="Laba Kotor" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={36} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Penjualan per Kategori Breakdown */}
          {categoryBreakdown.length > 0 && (
            <div className="pt-4 border-t border-zinc-100 dark:border-zinc-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Ringkasan Penjualan per Kategori (klik untuk memfilter)
                </h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {categoryBreakdown.map((cat) => {
                  const isActive = categoryFilter === cat.category;
                  return (
                    <button
                      key={cat.category}
                      type="button"
                      onClick={() =>
                        setCategoryFilter(isActive ? FILTER_ALL : cat.category)
                      }
                      className={`p-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 ${
                        isActive
                          ? 'border-brand-600 bg-brand-50 dark:bg-brand-900/30'
                          : 'border-zinc-200/80 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {cat.category}
                        </p>
                        <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                          {cat.productType === 'book' ? 'Buku' : 'ATK'} · {formatNumber(cat.qty)} unit
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-mono font-bold tabular-nums text-zinc-900 dark:text-white">
                          {formatRupiah(cat.revenue)}
                        </p>
                        {canViewProfit && (
                          <p className="text-[11px] font-mono tabular-nums text-brand-700 dark:text-brand-500">
                            Laba {formatRupiah(cat.profit)}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-5 space-y-5">
          <div className="space-y-2.5">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Metode Pembayaran</h3>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {paymentBreakdown.map((item) => (
                <div key={item.method} className="py-2 flex items-center justify-between text-xs">
                  <span className="text-zinc-600 dark:text-zinc-400">
                    {PAYMENT_METHOD_LABELS[item.method]} ({item.count})
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatRupiah(item.total)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-zinc-200/90 dark:border-zinc-800 space-y-2.5">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Penjualan per Level Member</h3>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {tierBreakdown.map((item) => (
                <div key={item.tier} className="py-2 flex items-center justify-between text-xs">
                  <span className="text-zinc-600 dark:text-zinc-400">
                    {MEMBER_TIER_LABELS[item.tier]} ({item.count})
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatRupiah(item.total)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {branches.length > 1 && !isBranchLocked && (
            <div className="pt-4 border-t border-zinc-200/90 dark:border-zinc-800 space-y-2.5">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Performa Penjualan per Cabang
              </h3>
              <div className="space-y-1.5">
                {branchBreakdown.map((br) => {
                  const isSelected = branchFilter === br.branchId;
                  return (
                    <button
                      key={br.branchId}
                      type="button"
                      onClick={() =>
                        setBranchFilter(isSelected ? 'all' : br.branchId)
                      }
                      className={`w-full p-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'border-brand-600 bg-brand-50 dark:bg-brand-900/30'
                          : 'border-zinc-200/80 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {br.branchName}
                        </p>
                        <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                          {br.branchCode} · {br.count} nota
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-mono font-bold tabular-nums text-zinc-900 dark:text-white">
                          {formatRupiah(br.revenue)}
                        </p>
                        {canViewProfit && (
                          <p className="text-[11px] font-mono tabular-nums text-brand-700 dark:text-brand-500">
                            Laba {formatRupiah(br.profit)}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Transaction History Table */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-zinc-200/90 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Riwayat Transaksi Kasir
              {isCategoryScoped && (
                <span className="text-xs font-normal text-brand-700 dark:text-brand-500 ml-2">
                  ({activeCategoryLabel})
                </span>
              )}
            </h3>
            <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
              {(
                [
                  ['all', 'Semua'],
                  ['completed', 'Selesai'],
                  ['voided', 'Void'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    statusFilter === key
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari no. nota, pelanggan, kasir..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900/70 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          {filteredEntries.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Belum ada transaksi pada periode dan filter ini.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="py-3 px-4">Nota &amp; Waktu</th>
                  <th className="py-3 px-3">Pelanggan &amp; Kasir</th>
                  <th className="py-3 px-3">Item</th>
                  <th className="py-3 px-3">Metode &amp; Pajak</th>
                  <th className="py-3 px-3 text-right">
                    {isCategoryScoped ? 'Total Kategori' : 'Total'}
                  </th>
                  {canViewProfit && <th className="py-3 px-3 text-right">Laba Kotor</th>}
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-sm">
                {filteredEntries.map((entry) => {
                  const tx = entry.tx;
                  const isVoided = tx.status === 'voided';
                  return (
                    <tr key={tx.id} className={`hover:bg-zinc-50 dark:hover:bg-zinc-800/50 ${isVoided ? 'opacity-60' : ''}`}>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          {tx.invoiceNumber}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-0.5">
                          {formatDateTime(tx.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100 text-xs">{tx.memberName}</div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                          {MEMBER_TIER_LABELS[tx.memberTier]} · Kasir: {tx.cashierName}
                          {tx.branchName ? ` · ${tx.branchName}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-zinc-600 dark:text-zinc-400 max-w-xs truncate">
                        {entry.scopedSummary}
                      </td>
                      <td className="py-3 px-3 text-xs whitespace-nowrap">
                        <div className="text-zinc-800 dark:text-zinc-200">
                          {PAYMENT_METHOD_LABELS[tx.paymentMethod]}
                          <span className="text-zinc-400 mx-1">·</span>
                          <span
                            className={
                              tx.taxAmount > 0
                                ? 'text-brand-700 dark:text-brand-500 font-medium'
                                : 'text-zinc-500 dark:text-zinc-400'
                            }
                          >
                            {tx.taxAmount > 0 ? `PPN ${tx.taxRate}%` : 'Non PPN'}
                          </span>
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            isVoided ? 'text-rose-600 dark:text-rose-400' : 'text-brand-700 dark:text-brand-500'
                          }`}
                        >
                          {isVoided ? 'Void' : 'Selesai'}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatRupiah(entry.scopedRevenue)}
                      </td>
                      {canViewProfit && (
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-brand-700 dark:text-brand-500 whitespace-nowrap">
                          {isVoided ? 'Rp 0' : formatRupiah(entry.scopedProfit)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedReceipt(tx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Nota
                          </button>
                          {canVoid && !isVoided && (
                            <button
                              type="button"
                              onClick={() => {
                                setVoidTarget(tx);
                                setVoidReason('');
                                setVoidError(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900 rounded-md hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Void
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {selectedReceipt && (
        <ReceiptModal
          store={store}
          transaction={selectedReceipt}
          onClose={() => setSelectedReceipt(null)}
        />
      )}

      {voidTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmVoid}
            className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Batalkan Transaksi (Void)</h3>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Transaksi <span className="font-mono font-semibold">{voidTarget.invoiceNumber}</span>{' '}
                akan dibatalkan dan stok produk otomatis dikembalikan ke gudang.
              </p>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Alasan Pembatalan *</label>
                <input
                  required
                  maxLength={180}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
              {voidError && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {voidError}
                </div>
              )}
            </div>
            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={voiding}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {voiding ? 'Memproses...' : 'Konfirmasi Void'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
