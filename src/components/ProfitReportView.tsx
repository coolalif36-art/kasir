import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Layers,
  Package,
  ReceiptText,
  Search,
  ShoppingCart,
  Store,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  BranchRecord,
  CASH_MOVEMENT_CATEGORY_LABELS,
  CASH_MOVEMENT_SOURCE_LABELS,
  CashMovementRecord,
  CategoryRecord,
  ConsignmentRecord,
  Product,
  SalesReturnRecord,
  SiplahOrderRecord,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import {
  formatCompactRupiah,
  formatDateTime,
  formatNumber,
  formatRupiah,
} from '../lib/pricing';
import {
  computeProfitReport,
  PROFIT_FILTER_ALL,
  PROFIT_FILTER_ATK,
  PROFIT_FILTER_BOOKS,
  PROFIT_PERIOD_LABELS,
  ProfitChannelFilter,
  ProfitPeriodKey,
} from '../lib/profitReport';
import {
  exportProfitByProductPdf,
  exportProfitByTransactionPdf,
  exportProfitReportExcel,
  exportProfitReportPdf,
} from '../lib/profitPdf';
import { DEFAULT_PAGE_SIZE, TablePagination } from './TablePagination';

interface ProfitReportViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  operatorName: string;
  categories: CategoryRecord[];
  products: Product[];
  transactions: TransactionRecord[];
  consignments: ConsignmentRecord[];
  siplahOrders: SiplahOrderRecord[];
  salesReturns: SalesReturnRecord[];
  cashMovements: CashMovementRecord[];
}

type ProfitTabKey = 'summary' | 'transactions' | 'products' | 'categories' | 'expenses';
type ProductSortKey =
  | 'profit_desc'
  | 'profit_asc'
  | 'margin_desc'
  | 'margin_asc'
  | 'revenue_desc'
  | 'qty_desc';
type InvoiceSortKey =
  | 'date_desc'
  | 'profit_desc'
  | 'profit_asc'
  | 'revenue_desc'
  | 'margin_desc';

const CHANNEL_LABELS: Record<ProfitChannelFilter, string> = {
  all: 'Semua Saluran',
  pos: 'Kasir POS',
  consignment: 'Konsinyasi',
  siplah: 'SIPLah Sekolah',
};

function fmtPct(n: number): string {
  return `${(n || 0).toFixed(1)}%`;
}

function getChannelBadgeClass(channel: 'pos' | 'consignment' | 'siplah'): string {
  if (channel === 'pos') {
    return 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300';
  }
  if (channel === 'consignment') {
    return 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300';
  }
  return 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300';
}

function getMarginBadgeClass(margin: number): string {
  if (margin < 0) return 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300';
  if (margin >= 25) return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300';
  return 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300';
}

export const ProfitReportView: React.FC<ProfitReportViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  operatorName,
  categories,
  products,
  transactions,
  consignments,
  siplahOrders,
  salesReturns,
  cashMovements,
}) => {
  const [period, setPeriod] = useState<ProfitPeriodKey>('month');
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchFilter, setBranchFilter] = useState<string>(
    isBranchLocked ? activeBranch.id : 'all'
  );
  const [channelFilter, setChannelFilter] = useState<ProfitChannelFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>(PROFIT_FILTER_ALL);
  const [siplahPaidOnly, setSiplahPaidOnly] = useState(false);

  const [activeTab, setActiveTab] = useState<ProfitTabKey>('summary');

  // Product detail tab state
  const [productSearch, setProductSearch] = useState('');
  const [productSort, setProductSort] = useState<ProductSortKey>('profit_desc');
  const [productAlertFilter, setProductAlertFilter] = useState<'all' | 'missing_cost' | 'loss'>('all');
  const [productPage, setProductPage] = useState(1);
  const [expandedProductKeys, setExpandedProductKeys] = useState<Set<string>>(() => new Set());

  // Transaction detail tab state
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceSort, setInvoiceSort] = useState<InvoiceSortKey>('date_desc');
  const [invoiceAlertFilter, setInvoiceAlertFilter] = useState<'all' | 'loss' | 'missing_cost'>('all');
  const [invoicePage, setInvoicePage] = useState(1);
  const [expandedInvoiceIds, setExpandedInvoiceIds] = useState<Set<string>>(() => new Set());

  const [exportingExcel, setExportingExcel] = useState(false);

  useEffect(() => {
    if (isBranchLocked) {
      setBranchFilter(activeBranch.id);
    }
  }, [isBranchLocked, activeBranch.id]);

  const mainBranchId = useMemo(
    () => branches.find((b) => b.isMain)?.id || branches[0]?.id || 'br_pusat',
    [branches]
  );

  const activeBranchLabel = useMemo(() => {
    if (branchFilter === 'all') return 'Semua Cabang';
    return branches.find((b) => b.id === branchFilter)?.name || activeBranch.name;
  }, [branchFilter, branches, activeBranch.name]);

  const categoryNames = useMemo(() => {
    const set = new Set<string>();
    for (const c of categories) {
      if (c.active && c.name) set.add(c.name);
    }
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [categories, products]);

  const categoryLabel = useMemo(() => {
    if (categoryFilter === PROFIT_FILTER_ALL) return 'Semua Kategori';
    if (categoryFilter === PROFIT_FILTER_BOOKS) return 'Khusus Buku';
    if (categoryFilter === PROFIT_FILTER_ATK) return 'Khusus ATK & Lainnya';
    return categoryFilter;
  }, [categoryFilter]);

  const report = useMemo(
    () =>
      computeProfitReport({
        transactions,
        consignments,
        siplahOrders,
        salesReturns,
        cashMovements,
        products,
        filters: {
          period,
          startDate,
          endDate,
          branchId: branchFilter,
          mainBranchId,
          channel: channelFilter,
          categoryFilter,
          siplahPaidOnly,
        },
      }),
    [
      transactions,
      consignments,
      siplahOrders,
      salesReturns,
      cashMovements,
      products,
      period,
      startDate,
      endDate,
      branchFilter,
      mainBranchId,
      channelFilter,
      categoryFilter,
      siplahPaidOnly,
    ]
  );

  // Filtered & sorted Products
  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = report.productRows.filter((row) => {
      if (productAlertFilter === 'missing_cost' && !row.missingCost) return false;
      if (productAlertFilter === 'loss' && row.grossProfit >= 0) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (productSort === 'profit_desc') return b.grossProfit - a.grossProfit;
      if (productSort === 'profit_asc') return a.grossProfit - b.grossProfit;
      if (productSort === 'margin_desc') return b.marginPercent - a.marginPercent;
      if (productSort === 'margin_asc') return a.marginPercent - b.marginPercent;
      if (productSort === 'revenue_desc') return b.netRevenue - a.netRevenue;
      return b.qtySold - a.qtySold;
    });
    return list;
  }, [report.productRows, productSearch, productSort, productAlertFilter]);

  const productTotals = useMemo(() => {
    let qty = 0;
    let discount = 0;
    let revenue = 0;
    let cogs = 0;
    let profit = 0;
    for (const r of filteredProducts) {
      qty += r.qtySold;
      discount += r.discountOrCommission;
      revenue += r.netRevenue;
      cogs += r.cogs;
      profit += r.grossProfit;
    }
    return {
      qty,
      discount,
      revenue,
      cogs,
      profit,
      margin: revenue > 0 ? (profit / revenue) * 100 : 0,
    };
  }, [filteredProducts]);

  useEffect(() => {
    setProductPage(1);
  }, [productSearch, productSort, productAlertFilter, period, branchFilter, channelFilter, categoryFilter]);

  const pagedProducts = useMemo(() => {
    const start = (productPage - 1) * DEFAULT_PAGE_SIZE;
    return filteredProducts.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredProducts, productPage]);

  // Filtered & sorted Transactions
  const invoiceAlertCounts = useMemo(() => {
    let loss = 0;
    let missingCost = 0;
    for (const inv of report.invoiceRows) {
      if (inv.grossProfit < 0) loss += 1;
      if (inv.hasMissingCost) missingCost += 1;
    }
    return { loss, missingCost };
  }, [report.invoiceRows]);

  const filteredInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    const list = report.invoiceRows.filter((inv) => {
      if (invoiceAlertFilter === 'loss' && inv.grossProfit >= 0) return false;
      if (invoiceAlertFilter === 'missing_cost' && !inv.hasMissingCost) return false;
      if (!q) return true;
      return (
        inv.reference.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.actorName.toLowerCase().includes(q) ||
        inv.channelLabel.toLowerCase().includes(q) ||
        inv.paymentInfo.toLowerCase().includes(q) ||
        inv.items.some(
          (item) =>
            item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q)
        )
      );
    });

    list.sort((a, b) => {
      if (invoiceSort === 'date_desc') return b.date.localeCompare(a.date);
      if (invoiceSort === 'profit_desc') return b.grossProfit - a.grossProfit;
      if (invoiceSort === 'profit_asc') return a.grossProfit - b.grossProfit;
      if (invoiceSort === 'revenue_desc') return b.netRevenue - a.netRevenue;
      return b.marginPercent - a.marginPercent;
    });
    return list;
  }, [report.invoiceRows, invoiceSearch, invoiceSort, invoiceAlertFilter]);

  const invoiceTotals = useMemo(() => {
    let qty = 0;
    let discount = 0;
    let revenue = 0;
    let cogs = 0;
    let profit = 0;
    for (const inv of filteredInvoices) {
      qty += inv.totalQty;
      discount += inv.discountOrCommission;
      revenue += inv.netRevenue;
      cogs += inv.cogs;
      profit += inv.grossProfit;
    }
    return {
      qty,
      discount,
      revenue,
      cogs,
      profit,
      margin: revenue > 0 ? (profit / revenue) * 100 : 0,
    };
  }, [filteredInvoices]);

  useEffect(() => {
    setInvoicePage(1);
  }, [invoiceSearch, invoiceSort, invoiceAlertFilter, period, branchFilter, channelFilter, categoryFilter]);

  const pagedInvoices = useMemo(() => {
    const start = (invoicePage - 1) * DEFAULT_PAGE_SIZE;
    return filteredInvoices.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredInvoices, invoicePage]);

  // Expand / collapse helpers
  const toggleInvoiceExpand = (rowKey: string) => {
    setExpandedInvoiceIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const allPagedInvoicesExpanded =
    pagedInvoices.length > 0 &&
    pagedInvoices.every((inv) => expandedInvoiceIds.has(`${inv.channel}-${inv.id}`));

  const toggleAllPagedInvoices = () => {
    setExpandedInvoiceIds((prev) => {
      const next = new Set(prev);
      if (allPagedInvoicesExpanded) {
        for (const inv of pagedInvoices) next.delete(`${inv.channel}-${inv.id}`);
      } else {
        for (const inv of pagedInvoices) next.add(`${inv.channel}-${inv.id}`);
      }
      return next;
    });
  };

  const toggleProductExpand = (productKey: string) => {
    setExpandedProductKeys((prev) => {
      const next = new Set(prev);
      if (next.has(productKey)) next.delete(productKey);
      else next.add(productKey);
      return next;
    });
  };

  const allPagedProductsExpanded =
    pagedProducts.length > 0 &&
    pagedProducts.every((row) => expandedProductKeys.has(row.key));

  const toggleAllPagedProducts = () => {
    setExpandedProductKeys((prev) => {
      const next = new Set(prev);
      if (allPagedProductsExpanded) {
        for (const row of pagedProducts) next.delete(row.key);
      } else {
        for (const row of pagedProducts) next.add(row.key);
      }
      return next;
    });
  };

  const jumpToInvoiceDetail = (reference: string, channel: 'pos' | 'consignment' | 'siplah', invoiceId: string) => {
    setInvoiceAlertFilter('all');
    setInvoiceSearch(reference);
    setExpandedInvoiceIds(new Set([`${channel}-${invoiceId}`]));
    setActiveTab('transactions');
  };

  // Export handlers
  const handleExportPdf = () => {
    exportProfitReportPdf({
      store,
      branchLabel: activeBranchLabel,
      channelLabel: CHANNEL_LABELS[channelFilter],
      categoryLabel,
      operatorName,
      report,
    });
  };

  const handleExportTransactionsPdf = () => {
    exportProfitByTransactionPdf({
      store,
      branchLabel: activeBranchLabel,
      channelLabel: CHANNEL_LABELS[channelFilter],
      periodLabel: report.periodLabel,
      operatorName,
      invoices: filteredInvoices,
    });
  };

  const handleExportProductsPdf = () => {
    exportProfitByProductPdf({
      store,
      branchLabel: activeBranchLabel,
      channelLabel: CHANNEL_LABELS[channelFilter],
      periodLabel: report.periodLabel,
      operatorName,
      products: filteredProducts,
    });
  };

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      await exportProfitReportExcel({
        store,
        branchLabel: activeBranchLabel,
        channelLabel: CHANNEL_LABELS[channelFilter],
        report,
      });
    } finally {
      setExportingExcel(false);
    }
  };

  const cogsRatio =
    report.totalNetRevenue > 0 ? (report.totalCogs / report.totalNetRevenue) * 100 : 0;

  return (
    <div className="space-y-5">
      {/* Header & Export Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Laporan Keuntungan (Laba Rugi)
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Analisa laba kotor, HPP, beban operasional, dan rincian untung per transaksi maupun per barang.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportingExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            {exportingExcel ? 'Menyiapkan Excel...' : 'Export Excel Detail (6 Sheet)'}
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF Laba Rugi
          </button>
        </div>
      </div>

      {/* Filter Panel */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            ['today', '7d', 'month', '30d', '90d', 'year', 'all', 'custom'] as ProfitPeriodKey[]
          ).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition cursor-pointer ${
                period === key
                  ? 'bg-brand-700 text-white'
                  : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/80 dark:hover:bg-zinc-800'
              }`}
            >
              {PROFIT_PERIOD_LABELS[key]}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          {period === 'custom' && (
            <>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Dari Tanggal
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Sampai Tanggal
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>
            </>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
              <Building2 className="w-3 h-3" />
              Cabang
            </label>
            <select
              value={branchFilter}
              disabled={isBranchLocked}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
            >
              {!isBranchLocked && <option value="all">Semua Cabang</option>}
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
              <Layers className="w-3 h-3" />
              Saluran Penjualan
            </label>
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value as ProfitChannelFilter)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
            >
              <option value="all">Semua Saluran (POS + Konsinyasi + SIPLah)</option>
              <option value="pos">Kasir POS Saja</option>
              <option value="consignment">Konsinyasi / Titip Jual Saja</option>
              <option value="siplah">SIPLah Sekolah Saja</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
              <Package className="w-3 h-3" />
              Jenis / Kategori Produk
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
            >
              <option value={PROFIT_FILTER_ALL}>Semua Kategori (Buku &amp; ATK)</option>
              <option value={PROFIT_FILTER_BOOKS}>Khusus Buku</option>
              <option value={PROFIT_FILTER_ATK}>Khusus ATK &amp; Lainnya</option>
              <optgroup label="Per Kategori">
                {categoryNames.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {(channelFilter === 'all' || channelFilter === 'siplah') && (
            <label className="flex items-center gap-2 self-end px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 cursor-pointer">
              <input
                type="checkbox"
                checked={siplahPaidOnly}
                onChange={(e) => setSiplahPaidOnly(e.target.checked)}
                className="w-3.5 h-3.5 accent-brand-700 rounded cursor-pointer"
              />
              <span className="text-xs text-zinc-700 dark:text-zinc-300">
                SIPLah: Hanya Dana Cair / Selesai
              </span>
            </label>
          )}
        </div>
      </div>

      {/* Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
            <span>Pendapatan Bersih (ex-PPN)</span>
            <ReceiptText className="w-4 h-4 text-zinc-400" />
          </div>
          <p className="text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-1.5">
            {formatRupiah(report.totalNetRevenue)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            {formatNumber(report.totalTransactions)} transaksi · {formatNumber(report.totalQtySold)} unit terjual
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
            <span>Total HPP / Modal Barang</span>
            <Package className="w-4 h-4 text-amber-500" />
          </div>
          <p className="text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-1.5">
            {formatRupiah(report.totalCogs)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Rasio HPP: {fmtPct(cogsRatio)} dari omzet bersih
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
            <span>Laba Kotor (Gross Profit)</span>
            <TrendingUp className="w-4 h-4 text-brand-600 dark:text-brand-400" />
          </div>
          <p
            className={`text-xl font-bold font-mono mt-1.5 ${
              report.totalGrossProfit >= 0
                ? 'text-brand-700 dark:text-brand-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatRupiah(report.totalGrossProfit)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Margin Kotor:{' '}
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              {fmtPct(report.grossMarginPercent)}
            </span>
          </p>
        </div>

        <div
          className={`border rounded-2xl p-4 ${
            report.netProfit >= 0
              ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200/90 dark:border-emerald-900/60'
              : 'bg-red-50/70 dark:bg-red-950/25 border-red-200/90 dark:border-red-900/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300">
            <span className="font-medium">
              {report.isCategoryScoped ? 'Laba Kategori Terpilih' : 'Laba Bersih (Net Profit)'}
            </span>
            {report.netProfit >= 0 ? (
              <Wallet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <TrendingDown className="w-4 h-4 text-red-600 dark:text-red-400" />
            )}
          </div>
          <p
            className={`text-xl font-bold font-mono mt-1.5 ${
              report.netProfit >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {formatRupiah(report.netProfit)}
          </p>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
            {report.isCategoryScoped
              ? 'Beban kas operasional tidak dihitung per kategori'
              : `Margin Bersih: ${fmtPct(report.netMarginPercent)} · Beban Kas: ${formatRupiah(report.totalOperatingExpenses)}`}
          </p>
        </div>
      </div>

      {/* Data Quality Alerts */}
      {(report.missingCostProductCount > 0 || report.negativeMarginProductCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {report.missingCostProductCount > 0 && (
                <p>
                  <strong>{formatNumber(report.missingCostProductCount)} produk terjual</strong> memiliki harga modal (HPP) Rp 0. Lengkapi HPP di menu Data Barang agar perhitungan keuntungan 100% akurat.
                </p>
              )}
              {report.negativeMarginProductCount > 0 && (
                <p>
                  <strong>{formatNumber(report.negativeMarginProductCount)} produk</strong> terjual dengan margin negatif (harga jual bersih di bawah HPP).
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveTab('products');
              setProductAlertFilter(report.negativeMarginProductCount > 0 ? 'loss' : 'missing_cost');
            }}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white cursor-pointer shrink-0"
          >
            Cek Daftar Barang
          </button>
        </div>
      )}

      {/* Main Tabbed Container */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200/90 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
            {(
              [
                ['summary', 'Ringkasan & Laba Rugi'],
                ['transactions', `Per Transaksi (${report.invoiceRows.length})`],
                ['products', `Per Barang (${report.productRows.length})`],
                ['categories', `Per Kategori (${report.categoryRows.length})`],
                ['expenses', `Beban Operasional (${report.expenseCount})`],
              ] as Array<[ProfitTabKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  activeTab === key
                    ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Periode: <strong className="text-zinc-800 dark:text-zinc-200">{report.periodLabel}</strong>
          </span>
        </div>

        {/* TAB 1: SUMMARY & INCOME STATEMENT */}
        {activeTab === 'summary' && (
          <div className="p-4 lg:p-5 space-y-6">
            {/* Quick drill-down shortcuts */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('transactions')}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-50/90 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 hover:border-brand-500/60 transition text-left cursor-pointer group"
              >
                <div>
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Bedah Keuntungan per Transaksi ({formatNumber(report.invoiceRows.length)} nota)
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Klik setiap nota untuk melihat rincian harga jual, diskon, HPP, dan laba per item barang.
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('products')}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-50/90 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 hover:border-brand-500/60 transition text-left cursor-pointer group"
              >
                <div>
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Bedah Keuntungan per Barang ({formatNumber(report.productRows.length)} produk)
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Lihat rata-rata harga jual, HPP/unit, untung/unit, komposisi saluran, &amp; riwayat nota per barang.
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 shrink-0" />
              </button>
            </div>

            {/* Trend Chart */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Tren Omzet Bersih, HPP &amp; Laba
                </h2>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  {report.timeline.length > 0 ? `${report.timeline.length} titik waktu` : 'Belum ada transaksi'}
                </span>
              </div>
              {report.timeline.length === 0 ? (
                <div className="h-56 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-xs text-zinc-500 dark:text-zinc-400">
                  Belum ada data transaksi pada periode &amp; filter yang dipilih.
                </div>
              ) : (
                <div className="h-68 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={report.timeline}
                      margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" opacity={0.4} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v) => formatCompactRupiah(Number(v) || 0)}
                        width={68}
                      />
                      <Tooltip
                        formatter={(value: unknown, name: unknown) => [
                          formatRupiah(Number(value) || 0),
                          String(name),
                        ]}
                        contentStyle={{
                          borderRadius: '0.75rem',
                          border: '1px solid rgba(113,113,122,0.25)',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="revenue" name="Omzet Bersih" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="cogs" name="HPP / Modal" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                      <Bar
                        dataKey={report.isCategoryScoped ? 'grossProfit' : 'netProfit'}
                        name={report.isCategoryScoped ? 'Laba Kotor' : 'Laba Bersih'}
                        fill="#10b981"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Two-Column: Formal Laba Rugi Statement + Channel & Type Breakdown */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Formal P&L Statement */}
              <div className="xl:col-span-7 border border-zinc-200/90 dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Struktur Laporan Laba Rugi
                  </h3>
                </div>
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-xs">
                  <div className="px-4 py-2.5 bg-zinc-50/40 dark:bg-zinc-900/30 font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider text-[11px]">
                    A. Pendapatan Penjualan (Ex-PPN)
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-zinc-800 dark:text-zinc-200">Penjualan Kasir POS</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {formatNumber(report.pos.count)} nota · Diskon: {formatRupiah(report.pos.discountOrCommission)}
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {formatRupiah(report.pos.netRevenue)}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-zinc-800 dark:text-zinc-200">Penjualan Konsinyasi / Titip Jual</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {formatNumber(report.consignment.count)} nota laku · Komisi Mitra: {formatRupiah(report.consignment.discountOrCommission)}
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {formatRupiah(report.consignment.netRevenue)}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-zinc-800 dark:text-zinc-200">Transaksi SIPLah Sekolah</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {formatNumber(report.siplah.count)} invoice (Biaya Jasa + Pengadaan Barang)
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {formatRupiah(report.siplah.netRevenue)}
                    </span>
                  </div>
                  {report.returnsCount > 0 && (
                    <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-red-600 dark:text-red-400">
                      <div>
                        <p className="font-medium">Pengurang Retur Penjualan</p>
                        <p className="text-[11px] opacity-80">
                          {formatNumber(report.returnsCount)} retur (Barang rusak HPP: {formatRupiah(report.damagedReturnLoss)})
                        </p>
                      </div>
                      <span className="font-mono font-semibold">
                        -{formatRupiah(report.returnsRevenueImpact)}
                      </span>
                    </div>
                  )}
                  <div className="px-4 py-3 flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/60 font-semibold text-zinc-900 dark:text-zinc-100">
                    <span>Total Pendapatan Bersih</span>
                    <span className="font-mono text-sm">{formatRupiah(report.totalNetRevenue)}</span>
                  </div>

                  <div className="px-4 py-2.5 bg-zinc-50/40 dark:bg-zinc-900/30 font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider text-[11px]">
                    B. Harga Pokok Penjualan (HPP / Modal)
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between text-zinc-700 dark:text-zinc-300">
                    <span>HPP Kasir POS</span>
                    <span className="font-mono">{formatRupiah(report.pos.cogs)}</span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between text-zinc-700 dark:text-zinc-300">
                    <span>HPP Barang Konsinyasi Laku</span>
                    <span className="font-mono">{formatRupiah(report.consignment.cogs)}</span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between text-zinc-700 dark:text-zinc-300">
                    <span>HPP Barang SIPLah</span>
                    <span className="font-mono">{formatRupiah(report.siplah.cogs)}</span>
                  </div>
                  {report.returnsCogsRecovery !== 0 && (
                    <div className="px-4 py-2.5 flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                      <span>Pemulihan HPP Retur Barang Kondisi Baik</span>
                      <span className="font-mono">-{formatRupiah(report.returnsCogsRecovery)}</span>
                    </div>
                  )}
                  <div className="px-4 py-3 flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/60 font-semibold text-zinc-900 dark:text-zinc-100">
                    <span>Total HPP ({fmtPct(cogsRatio)})</span>
                    <span className="font-mono text-sm">-{formatRupiah(report.totalCogs)}</span>
                  </div>

                  <div className="px-4 py-3 flex items-center justify-between bg-brand-700/8 dark:bg-brand-500/10 font-bold text-brand-800 dark:text-brand-300">
                    <span>LABA KOTOR (Margin {fmtPct(report.grossMarginPercent)})</span>
                    <span className="font-mono text-sm">{formatRupiah(report.totalGrossProfit)}</span>
                  </div>

                  {!report.isCategoryScoped && (
                    <>
                      <div className="px-4 py-2.5 bg-zinc-50/40 dark:bg-zinc-900/30 font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider text-[11px]">
                        C. Beban Operasional (Pengeluaran Kas Shift &amp; Toko)
                      </div>
                      {report.expenseByCategory.length === 0 ? (
                        <div className="px-4 py-2.5 text-zinc-500 dark:text-zinc-400">
                          Tidak ada catatan pengeluaran kas operasional pada periode ini.
                        </div>
                      ) : (
                        report.expenseByCategory.map((exp) => (
                          <div
                            key={exp.category}
                            className="px-4 py-2.5 flex items-center justify-between gap-3 text-zinc-700 dark:text-zinc-300"
                          >
                            <span>
                              {exp.label} <span className="text-zinc-400">({exp.count}x)</span>
                            </span>
                            <span className="font-mono text-red-600 dark:text-red-400">
                              -{formatRupiah(exp.amount)}
                            </span>
                          </div>
                        ))
                      )}
                      <div className="px-4 py-3 flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/60 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span>Total Beban Operasional</span>
                        <span className="font-mono text-sm text-red-600 dark:text-red-400">
                          -{formatRupiah(report.totalOperatingExpenses)}
                        </span>
                      </div>

                      <div
                        className={`px-4 py-3.5 flex items-center justify-between font-bold text-sm ${
                          report.netProfit >= 0
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                            : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                        }`}
                      >
                        <span>LABA BERSIH (Margin {fmtPct(report.netMarginPercent)})</span>
                        <span className="font-mono text-base">{formatRupiah(report.netProfit)}</span>
                      </div>
                    </>
                  )}

                  {report.totalTaxCollected > 0 && (
                    <div className="px-4 py-2.5 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 bg-zinc-50/40 dark:bg-zinc-900/20">
                      <span>Info Pajak: Total PPN Dipungut (tidak masuk perhitungan laba)</span>
                      <span className="font-mono">{formatRupiah(report.totalTaxCollected)}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Per Channel + Buku vs ATK */}
              <div className="xl:col-span-5 space-y-4">
                <div className="border border-zinc-200/90 dark:border-zinc-800 rounded-xl p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Kontribusi Laba per Saluran
                  </h3>
                  {(
                    [
                      { data: report.pos, icon: ShoppingCart, badge: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300' },
                      { data: report.consignment, icon: Store, badge: 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300' },
                      { data: report.siplah, icon: GraduationCap, badge: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
                    ] as const
                  ).map(({ data, icon: Icon, badge }) => (
                    <div
                      key={data.channel}
                      className="p-3 rounded-xl bg-zinc-50/80 dark:bg-zinc-900/50 border border-zinc-200/70 dark:border-zinc-800 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`p-1.5 rounded-lg ${badge}`}>
                            <Icon className="w-3.5 h-3.5" />
                          </span>
                          <div>
                            <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              {data.label}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {formatNumber(data.count)} nota · {formatNumber(data.qtySold)} unit
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p
                            className={`text-xs font-bold font-mono ${
                              data.grossProfit >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {formatRupiah(data.grossProfit)}
                          </p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            Margin {fmtPct(data.marginPercent)}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 pt-1 border-t border-zinc-200/60 dark:border-zinc-800">
                        <span>Omzet: {formatRupiah(data.netRevenue)}</span>
                        <span>HPP: {formatRupiah(data.cogs)}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Buku vs ATK */}
                <div className="border border-zinc-200/90 dark:border-zinc-800 rounded-xl p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Perbandingan Keuntungan Buku vs ATK
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-zinc-50/80 dark:bg-zinc-900/50 border border-zinc-200/70 dark:border-zinc-800 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        <BookOpen className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
                        Produk Buku
                      </div>
                      <p className="text-sm font-bold font-mono text-emerald-700 dark:text-emerald-400">
                        {formatRupiah(report.bookSummary.profit)}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Omzet {formatRupiah(report.bookSummary.revenue)}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Margin {fmtPct(report.bookSummary.marginPercent)} · {formatNumber(report.bookSummary.qty)} unit
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-zinc-50/80 dark:bg-zinc-900/50 border border-zinc-200/70 dark:border-zinc-800 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        <Package className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
                        ATK &amp; Lainnya
                      </div>
                      <p className="text-sm font-bold font-mono text-emerald-700 dark:text-emerald-400">
                        {formatRupiah(report.atkSummary.profit)}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Omzet {formatRupiah(report.atkSummary.revenue)}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Margin {fmtPct(report.atkSummary.marginPercent)} · {formatNumber(report.atkSummary.qty)} unit
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: DETAILED PROFIT PER TRANSACTION (EXPANDABLE LINE ITEMS) */}
        {activeTab === 'transactions' && (
          <div className="p-4 space-y-4">
            {/* Filtered Mini Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Jumlah Nota</p>
                <p className="text-sm font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {formatNumber(filteredInvoices.length)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Total Qty</p>
                <p className="text-sm font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {formatNumber(invoiceTotals.qty)} unit
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Diskon / Komisi</p>
                <p className="text-sm font-bold font-mono text-zinc-800 dark:text-zinc-200 mt-0.5">
                  {formatRupiah(invoiceTotals.discount)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Omzet Bersih</p>
                <p className="text-sm font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {formatRupiah(invoiceTotals.revenue)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Total HPP</p>
                <p className="text-sm font-bold font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                  {formatRupiah(invoiceTotals.cogs)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/60">
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  Laba Kotor ({fmtPct(invoiceTotals.margin)})
                </p>
                <p
                  className={`text-sm font-bold font-mono mt-0.5 ${
                    invoiceTotals.profit >= 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {formatRupiah(invoiceTotals.profit)}
                </p>
              </div>
            </div>

            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[230px] max-w-md">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={invoiceSearch}
                  onChange={(e) => setInvoiceSearch(e.target.value)}
                  placeholder="Cari no. nota, pelanggan, sekolah, mitra, kasir, atau nama/SKU barang..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={invoiceAlertFilter}
                  onChange={(e) =>
                    setInvoiceAlertFilter(e.target.value as 'all' | 'loss' | 'missing_cost')
                  }
                  className="px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="all">Semua Nota</option>
                  <option value="loss">Hanya Nota Rugi ({invoiceAlertCounts.loss})</option>
                  <option value="missing_cost">Ada Barang HPP Rp 0 ({invoiceAlertCounts.missingCost})</option>
                </select>

                <select
                  value={invoiceSort}
                  onChange={(e) => setInvoiceSort(e.target.value as InvoiceSortKey)}
                  className="px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="date_desc">Urutkan: Terbaru</option>
                  <option value="profit_desc">Urutkan: Laba Tertinggi</option>
                  <option value="profit_asc">Urutkan: Laba Terendah / Rugi</option>
                  <option value="revenue_desc">Urutkan: Omzet Tertinggi</option>
                  <option value="margin_desc">Urutkan: Margin (%) Tertinggi</option>
                </select>

                <button
                  type="button"
                  onClick={toggleAllPagedInvoices}
                  disabled={pagedInvoices.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {allPagedInvoicesExpanded ? (
                    <>
                      <ChevronsDownUp className="w-3.5 h-3.5" />
                      Tutup Semua
                    </>
                  ) : (
                    <>
                      <ChevronsUpDown className="w-3.5 h-3.5" />
                      Buka Semua
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleExportTransactionsPdf}
                  disabled={filteredInvoices.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5" />
                  PDF Per Transaksi
                </button>
              </div>
            </div>

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Klik baris transaksi untuk membuka rincian tiap barang, harga jual, potongan diskon/komisi, HPP, dan laba per item.
            </p>

            {/* Expandable Transactions Table */}
            <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/90 dark:border-zinc-800">
                  <tr>
                    <th className="w-9 px-2.5 py-2.5" aria-label="Expand" />
                    <th className="px-3 py-2.5 font-semibold">Tanggal</th>
                    <th className="px-3 py-2.5 font-semibold">No. Nota &amp; Saluran</th>
                    <th className="px-3 py-2.5 font-semibold">Pelanggan / Mitra / Sekolah</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Item / Qty</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Disc / Komisi</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Omzet Bersih</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Total HPP</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Laba Kotor</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {pagedInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                        Tidak ada transaksi yang cocok dengan filter atau pencarian.
                      </td>
                    </tr>
                  ) : (
                    pagedInvoices.map((inv) => {
                      const rowKey = `${inv.channel}-${inv.id}`;
                      const isExpanded = expandedInvoiceIds.has(rowKey);
                      return (
                        <React.Fragment key={rowKey}>
                          <tr
                            onClick={() => toggleInvoiceExpand(rowKey)}
                            className={`cursor-pointer transition ${
                              isExpanded
                                ? 'bg-brand-50/40 dark:bg-brand-950/20'
                                : 'hover:bg-zinc-50/80 dark:hover:bg-zinc-900/40'
                            }`}
                          >
                            <td className="px-2.5 py-2.5 text-zinc-500 dark:text-zinc-400">
                              <button
                                type="button"
                                aria-label={isExpanded ? 'Tutup detail transaksi' : 'Buka detail transaksi'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleInvoiceExpand(rowKey);
                                }}
                                className="p-1 rounded hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4 text-brand-700 dark:text-brand-400" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </button>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                              {formatDateTime(inv.date)}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                                  {inv.reference}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${getChannelBadgeClass(
                                    inv.channel
                                  )}`}
                                >
                                  {inv.channelLabel}
                                </span>
                                {inv.hasMissingCost && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                    HPP Rp 0
                                  </span>
                                )}
                                {inv.grossProfit < 0 && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300">
                                    Rugi
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                                Petugas: {inv.actorName} · {inv.branchName}
                              </p>
                            </td>
                            <td className="px-3 py-2.5">
                              <p className="font-medium text-zinc-800 dark:text-zinc-200">
                                {inv.customerName}
                              </p>
                              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                                {inv.paymentInfo}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <p className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                                {formatNumber(inv.totalQty)} unit
                              </p>
                              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                {inv.itemCount} item
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                              {inv.discountOrCommission > 0
                                ? `-${formatRupiah(inv.discountOrCommission)}`
                                : '-'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                              {formatRupiah(inv.netRevenue)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                              {formatRupiah(inv.cogs)}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                                inv.grossProfit >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {formatRupiah(inv.grossProfit)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded font-semibold ${getMarginBadgeClass(
                                  inv.marginPercent
                                )}`}
                              >
                                {fmtPct(inv.marginPercent)}
                              </span>
                            </td>
                          </tr>

                          {/* Expanded Line-Item Breakdown */}
                          {isExpanded && (
                            <tr className="bg-zinc-50/90 dark:bg-zinc-950/60">
                              <td colSpan={10} className="px-4 py-3.5">
                                <div className="space-y-3">
                                  {/* Invoice formula recap */}
                                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-[#121620] border border-zinc-200/80 dark:border-zinc-800 text-[11px]">
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-zinc-600 dark:text-zinc-400">
                                      <span>
                                        Subtotal Kotor:{' '}
                                        <strong className="font-mono text-zinc-900 dark:text-zinc-100">
                                          {formatRupiah(inv.grossRevenue)}
                                        </strong>
                                      </span>
                                      <span>
                                        Diskon/Komisi:{' '}
                                        <strong className="font-mono text-amber-700 dark:text-amber-400">
                                          -{formatRupiah(inv.discountOrCommission)}
                                        </strong>
                                      </span>
                                      <span>
                                        Omzet Bersih:{' '}
                                        <strong className="font-mono text-zinc-900 dark:text-zinc-100">
                                          {formatRupiah(inv.netRevenue)}
                                        </strong>
                                      </span>
                                      <span>
                                        HPP:{' '}
                                        <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                                          -{formatRupiah(inv.cogs)}
                                        </strong>
                                      </span>
                                      <span>
                                        Laba Kotor:{' '}
                                        <strong
                                          className={`font-mono ${
                                            inv.grossProfit >= 0
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : 'text-red-600 dark:text-red-400'
                                          }`}
                                        >
                                          {formatRupiah(inv.grossProfit)} ({fmtPct(inv.marginPercent)})
                                        </strong>
                                      </span>
                                    </div>
                                    {inv.taxAmount > 0 && (
                                      <span className="text-zinc-500 dark:text-zinc-400 font-mono">
                                        PPN (di luar laba): {formatRupiah(inv.taxAmount)}
                                      </span>
                                    )}
                                  </div>

                                  {/* Nested Line Items Table */}
                                  <div className="overflow-x-auto rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#121620]">
                                    <table className="w-full text-[11px] text-left">
                                      <thead className="bg-zinc-100/80 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/80 dark:border-zinc-800">
                                        <tr>
                                          <th className="px-3 py-2 font-semibold">SKU</th>
                                          <th className="px-3 py-2 font-semibold">Nama Barang</th>
                                          <th className="px-3 py-2 font-semibold">Skema / Tier</th>
                                          <th className="px-3 py-2 font-semibold text-right">Qty</th>
                                          <th className="px-3 py-2 font-semibold text-right">Harga Jual</th>
                                          <th className="px-3 py-2 font-semibold text-right">Disc/Komisi</th>
                                          <th className="px-3 py-2 font-semibold text-right">Omzet Bersih</th>
                                          <th className="px-3 py-2 font-semibold text-right">HPP/Unit</th>
                                          <th className="px-3 py-2 font-semibold text-right">Total HPP</th>
                                          <th className="px-3 py-2 font-semibold text-right">Laba Item</th>
                                          <th className="px-3 py-2 font-semibold text-right">Margin</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                        {inv.items.map((item, idx) => (
                                          <tr
                                            key={`${rowKey}-item-${idx}`}
                                            className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40"
                                          >
                                            <td className="px-3 py-2 font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                              {item.sku}
                                            </td>
                                            <td className="px-3 py-2">
                                              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                                {item.name}
                                              </p>
                                              <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                                                <span>{item.category}</span>
                                                {item.missingCost && (
                                                  <span className="px-1 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-medium">
                                                    HPP Rp 0
                                                  </span>
                                                )}
                                              </div>
                                            </td>
                                            <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                              {item.tierLabel}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                                              {formatNumber(item.qty)} {item.unit}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                                              {formatRupiah(item.unitPrice)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                                              {item.discountShare > 0
                                                ? `-${formatRupiah(item.discountShare)}`
                                                : '-'}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                                              {formatRupiah(item.netRevenue)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                              {formatRupiah(item.unitCost)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                              {formatRupiah(item.cogs)}
                                            </td>
                                            <td
                                              className={`px-3 py-2 text-right font-mono font-semibold whitespace-nowrap ${
                                                item.grossProfit >= 0
                                                  ? 'text-emerald-700 dark:text-emerald-400'
                                                  : 'text-red-600 dark:text-red-400'
                                              }`}
                                            >
                                              {formatRupiah(item.grossProfit)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                                              <span
                                                className={`px-1.5 py-0.5 rounded font-semibold ${getMarginBadgeClass(
                                                  item.marginPercent
                                                )}`}
                                              >
                                                {fmtPct(item.marginPercent)}
                                              </span>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
                {filteredInvoices.length > 0 && (
                  <tfoot className="bg-zinc-50 dark:bg-zinc-900/80 border-t border-zinc-200 dark:border-zinc-800 font-semibold text-zinc-900 dark:text-zinc-100">
                    <tr>
                      <td colSpan={4} className="px-3 py-2.5">
                        Total {formatNumber(filteredInvoices.length)} Transaksi Terfilter
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {formatNumber(invoiceTotals.qty)} unit
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {invoiceTotals.discount > 0 ? `-${formatRupiah(invoiceTotals.discount)}` : '-'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {formatRupiah(invoiceTotals.revenue)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {formatRupiah(invoiceTotals.cogs)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono whitespace-nowrap ${
                          invoiceTotals.profit >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {formatRupiah(invoiceTotals.profit)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {fmtPct(invoiceTotals.margin)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            <TablePagination
              totalItems={filteredInvoices.length}
              currentPage={invoicePage}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setInvoicePage}
              itemLabel="transaksi"
            />
          </div>
        )}

        {/* TAB 3: DETAILED PROFIT PER PRODUCT (UNIT ECONOMICS + TX HISTORY) */}
        {activeTab === 'products' && (
          <div className="p-4 space-y-4">
            {/* Filtered Mini Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Produk Terjual</p>
                <p className="text-sm font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {formatNumber(filteredProducts.length)} SKU
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Total Qty Terjual</p>
                <p className="text-sm font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {formatNumber(productTotals.qty)} unit
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Diskon / Komisi</p>
                <p className="text-sm font-bold font-mono text-zinc-800 dark:text-zinc-200 mt-0.5">
                  {formatRupiah(productTotals.discount)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Omzet Bersih</p>
                <p className="text-sm font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {formatRupiah(productTotals.revenue)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Total HPP</p>
                <p className="text-sm font-bold font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                  {formatRupiah(productTotals.cogs)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/60">
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  Laba Kotor ({fmtPct(productTotals.margin)})
                </p>
                <p
                  className={`text-sm font-bold font-mono mt-0.5 ${
                    productTotals.profit >= 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {formatRupiah(productTotals.profit)}
                </p>
              </div>
            </div>

            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Cari SKU, nama produk, atau kategori..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={productAlertFilter}
                  onChange={(e) =>
                    setProductAlertFilter(e.target.value as 'all' | 'missing_cost' | 'loss')
                  }
                  className="px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="all">Semua Barang</option>
                  <option value="loss">Hanya Margin Negatif / Rugi ({report.negativeMarginProductCount})</option>
                  <option value="missing_cost">Hanya HPP Rp 0 ({report.missingCostProductCount})</option>
                </select>

                <select
                  value={productSort}
                  onChange={(e) => setProductSort(e.target.value as ProductSortKey)}
                  className="px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="profit_desc">Urutkan: Laba Tertinggi</option>
                  <option value="profit_asc">Urutkan: Laba Terendah / Rugi</option>
                  <option value="margin_desc">Urutkan: Margin (%) Tertinggi</option>
                  <option value="margin_asc">Urutkan: Margin (%) Terendah</option>
                  <option value="revenue_desc">Urutkan: Omzet Tertinggi</option>
                  <option value="qty_desc">Urutkan: Qty Terlaris</option>
                </select>

                <button
                  type="button"
                  onClick={toggleAllPagedProducts}
                  disabled={pagedProducts.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {allPagedProductsExpanded ? (
                    <>
                      <ChevronsDownUp className="w-3.5 h-3.5" />
                      Tutup Semua
                    </>
                  ) : (
                    <>
                      <ChevronsUpDown className="w-3.5 h-3.5" />
                      Buka Semua
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleExportProductsPdf}
                  disabled={filteredProducts.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5" />
                  PDF Per Barang
                </button>
              </div>
            </div>

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Klik baris barang untuk melihat pembagian laba per saluran (POS / Konsinyasi / SIPLah) serta riwayat seluruh nota penjualan barang tersebut.
            </p>

            {/* Expandable Products Table */}
            <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/90 dark:border-zinc-800">
                  <tr>
                    <th className="w-9 px-2.5 py-2.5" aria-label="Expand" />
                    <th className="px-3 py-2.5 font-semibold">SKU &amp; Nama Barang</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Qty / Nota</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Rata² Jual</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Rata² HPP</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Untung/Unit</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Omzet Bersih</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Total HPP</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Total Laba</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {pagedProducts.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                        Tidak ada produk terjual yang cocok dengan filter.
                      </td>
                    </tr>
                  ) : (
                    pagedProducts.map((row) => {
                      const isExpanded = expandedProductKeys.has(row.key);
                      return (
                        <React.Fragment key={row.key}>
                          <tr
                            onClick={() => toggleProductExpand(row.key)}
                            className={`cursor-pointer transition ${
                              isExpanded
                                ? 'bg-brand-50/40 dark:bg-brand-950/20'
                                : 'hover:bg-zinc-50/80 dark:hover:bg-zinc-900/40'
                            }`}
                          >
                            <td className="px-2.5 py-2.5 text-zinc-500 dark:text-zinc-400">
                              <button
                                type="button"
                                aria-label={isExpanded ? 'Tutup detail barang' : 'Buka detail barang'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleProductExpand(row.key);
                                }}
                                className="p-1 rounded hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4 text-brand-700 dark:text-brand-400" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </button>
                            </td>
                            <td className="px-3 py-2.5">
                              <p className="font-medium text-zinc-900 dark:text-zinc-100">{row.name}</p>
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                                <span className="font-mono">{row.sku}</span>
                                <span>· {row.category}</span>
                                {row.missingCost && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-medium text-[10px]">
                                    HPP Rp 0
                                  </span>
                                )}
                                {row.grossProfit < 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 font-medium text-[10px]">
                                    Rugi
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <p className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                                {formatNumber(row.qtySold)} {row.unit}
                              </p>
                              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                {formatNumber(row.txCount)} nota
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                              {formatRupiah(row.avgSellingPrice)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                              {formatRupiah(row.avgCostPrice)}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-mono font-medium whitespace-nowrap ${
                                row.profitPerUnit >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {formatRupiah(row.profitPerUnit)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                              {formatRupiah(row.netRevenue)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                              {formatRupiah(row.cogs)}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                                row.grossProfit >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {formatRupiah(row.grossProfit)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded font-semibold ${getMarginBadgeClass(
                                  row.marginPercent
                                )}`}
                              >
                                {fmtPct(row.marginPercent)}
                              </span>
                            </td>
                          </tr>

                          {/* Expanded Per-Channel Breakdown + Full Transaction History */}
                          {isExpanded && (
                            <tr className="bg-zinc-50/90 dark:bg-zinc-950/60">
                              <td colSpan={10} className="px-4 py-3.5">
                                <div className="space-y-3">
                                  {/* Channel Breakdown Cards */}
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                    {(
                                      [
                                        {
                                          label: 'Kasir POS',
                                          stats: row.channelStats.pos,
                                          badge: 'text-blue-700 dark:text-blue-400',
                                        },
                                        {
                                          label: 'Konsinyasi',
                                          stats: row.channelStats.consignment,
                                          badge: 'text-purple-700 dark:text-purple-400',
                                        },
                                        {
                                          label: 'SIPLah Sekolah',
                                          stats: row.channelStats.siplah,
                                          badge: 'text-amber-700 dark:text-amber-400',
                                        },
                                      ] as const
                                    ).map((ch) => (
                                      <div
                                        key={ch.label}
                                        className="p-2.5 rounded-lg bg-white dark:bg-[#121620] border border-zinc-200/80 dark:border-zinc-800 text-[11px]"
                                      >
                                        <div className="flex items-center justify-between">
                                          <span className={`font-semibold ${ch.badge}`}>{ch.label}</span>
                                          <span className="font-mono text-zinc-600 dark:text-zinc-400">
                                            {formatNumber(ch.stats.qty)} {row.unit}
                                          </span>
                                        </div>
                                        <div className="mt-1.5 flex items-center justify-between text-zinc-500 dark:text-zinc-400">
                                          <span>Omzet: {formatRupiah(ch.stats.revenue)}</span>
                                          <span
                                            className={`font-mono font-semibold ${
                                              ch.stats.profit >= 0
                                                ? 'text-emerald-700 dark:text-emerald-400'
                                                : 'text-red-600 dark:text-red-400'
                                            }`}
                                          >
                                            {formatRupiah(ch.stats.profit)}
                                          </span>
                                        </div>
                                      </div>
                                    ))}

                                    <div className="p-2.5 rounded-lg bg-white dark:bg-[#121620] border border-zinc-200/80 dark:border-zinc-800 text-[11px]">
                                      <div className="flex items-center justify-between">
                                        <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                                          Potongan &amp; Kotor
                                        </span>
                                        <span className="font-mono text-zinc-500 dark:text-zinc-400">
                                          {formatNumber(row.entries.length)} baris
                                        </span>
                                      </div>
                                      <div className="mt-1.5 flex items-center justify-between text-zinc-500 dark:text-zinc-400">
                                        <span>Kotor: {formatRupiah(row.grossRevenue)}</span>
                                        <span className="font-mono text-amber-700 dark:text-amber-400">
                                          Disc: -{formatRupiah(row.discountOrCommission)}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Riwayat Transaksi Barang Ini */}
                                  <div className="overflow-x-auto rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#121620]">
                                    <div className="px-3 py-2 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between bg-zinc-50/70 dark:bg-zinc-900/50">
                                      <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                                        Riwayat Transaksi Barang Ini ({row.entries.length} kali terjual)
                                      </span>
                                      <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                        Klik No. Nota untuk membuka detail transaksi lengkap
                                      </span>
                                    </div>
                                    <table className="w-full text-[11px] text-left">
                                      <thead className="bg-zinc-100/70 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/80 dark:border-zinc-800">
                                        <tr>
                                          <th className="px-3 py-2 font-semibold">Tanggal</th>
                                          <th className="px-3 py-2 font-semibold">No. Nota</th>
                                          <th className="px-3 py-2 font-semibold">Saluran</th>
                                          <th className="px-3 py-2 font-semibold">Pelanggan / Mitra / Sekolah</th>
                                          <th className="px-3 py-2 font-semibold">Skema</th>
                                          <th className="px-3 py-2 font-semibold text-right">Qty</th>
                                          <th className="px-3 py-2 font-semibold text-right">Harga Jual</th>
                                          <th className="px-3 py-2 font-semibold text-right">Disc/Komisi</th>
                                          <th className="px-3 py-2 font-semibold text-right">Omzet Bersih</th>
                                          <th className="px-3 py-2 font-semibold text-right">HPP/Unit</th>
                                          <th className="px-3 py-2 font-semibold text-right">Total HPP</th>
                                          <th className="px-3 py-2 font-semibold text-right">Laba</th>
                                          <th className="px-3 py-2 font-semibold text-right">Margin</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                        {row.entries.map((entry, idx) => (
                                          <tr
                                            key={`${row.key}-entry-${idx}`}
                                            className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40"
                                          >
                                            <td className="px-3 py-2 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                                              {formatDateTime(entry.date)}
                                            </td>
                                            <td className="px-3 py-2 whitespace-nowrap">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  jumpToInvoiceDetail(
                                                    entry.reference,
                                                    entry.channel,
                                                    entry.invoiceId
                                                  )
                                                }
                                                className="font-mono font-semibold text-brand-700 dark:text-brand-400 hover:underline cursor-pointer"
                                              >
                                                {entry.reference}
                                              </button>
                                            </td>
                                            <td className="px-3 py-2 whitespace-nowrap">
                                              <span
                                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${getChannelBadgeClass(
                                                  entry.channel
                                                )}`}
                                              >
                                                {entry.channelLabel}
                                              </span>
                                            </td>
                                            <td className="px-3 py-2 text-zinc-700 dark:text-zinc-300">
                                              {entry.customerName}
                                            </td>
                                            <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                              {entry.tierLabel}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                                              {formatNumber(entry.qty)} {entry.unit}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                                              {formatRupiah(entry.unitPrice)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                                              {entry.discountShare > 0
                                                ? `-${formatRupiah(entry.discountShare)}`
                                                : '-'}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                                              {formatRupiah(entry.netRevenue)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                              {formatRupiah(entry.unitCost)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                              {formatRupiah(entry.cogs)}
                                            </td>
                                            <td
                                              className={`px-3 py-2 text-right font-mono font-semibold whitespace-nowrap ${
                                                entry.grossProfit >= 0
                                                  ? 'text-emerald-700 dark:text-emerald-400'
                                                  : 'text-red-600 dark:text-red-400'
                                              }`}
                                            >
                                              {formatRupiah(entry.grossProfit)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                                              <span
                                                className={`px-1.5 py-0.5 rounded font-semibold ${getMarginBadgeClass(
                                                  entry.marginPercent
                                                )}`}
                                              >
                                                {fmtPct(entry.marginPercent)}
                                              </span>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
                {filteredProducts.length > 0 && (
                  <tfoot className="bg-zinc-50 dark:bg-zinc-900/80 border-t border-zinc-200 dark:border-zinc-800 font-semibold text-zinc-900 dark:text-zinc-100">
                    <tr>
                      <td colSpan={2} className="px-3 py-2.5">
                        Total {formatNumber(filteredProducts.length)} Barang Terfilter
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {formatNumber(productTotals.qty)} unit
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-zinc-400">-</td>
                      <td className="px-3 py-2.5 text-right font-mono text-zinc-400">-</td>
                      <td className="px-3 py-2.5 text-right font-mono text-zinc-400">-</td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {formatRupiah(productTotals.revenue)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {formatRupiah(productTotals.cogs)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono whitespace-nowrap ${
                          productTotals.profit >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {formatRupiah(productTotals.profit)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {fmtPct(productTotals.margin)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            <TablePagination
              totalItems={filteredProducts.length}
              currentPage={productPage}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setProductPage}
              itemLabel="barang"
            />
          </div>
        )}

        {/* TAB 4: PROFIT PER CATEGORY */}
        {activeTab === 'categories' && (
          <div className="p-4">
            <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/90 dark:border-zinc-800">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Kategori</th>
                    <th className="px-3.5 py-2.5 font-semibold">Jenis</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Produk</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Qty Terjual</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Omzet Bersih</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Total HPP</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Laba Kotor</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Margin</th>
                    <th className="px-3.5 py-2.5 font-semibold w-36">Kontribusi Laba</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {report.categoryRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                        Belum ada data penjualan kategori pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    report.categoryRows.map((cat) => (
                      <tr key={cat.category} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                        <td className="px-3.5 py-2.5 font-medium text-zinc-900 dark:text-zinc-100">
                          {cat.category}
                        </td>
                        <td className="px-3.5 py-2.5 text-zinc-600 dark:text-zinc-400">
                          {cat.productType === 'book' ? 'Buku' : 'ATK & Lainnya'}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-700 dark:text-zinc-300">
                          {formatNumber(cat.itemCount)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-700 dark:text-zinc-300">
                          {formatNumber(cat.qtySold)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                          {formatRupiah(cat.netRevenue)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {formatRupiah(cat.cogs)}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                            cat.grossProfit >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatRupiah(cat.grossProfit)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-700 dark:text-zinc-300">
                          {fmtPct(cat.marginPercent)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 rounded-full"
                                style={{
                                  width: `${Math.min(100, Math.max(0, cat.profitSharePercent))}%`,
                                }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 w-10 text-right">
                              {fmtPct(cat.profitSharePercent)}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 5: OPERATING EXPENSES */}
        {activeTab === 'expenses' && (
          <div className="p-4">
            <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/90 dark:border-zinc-800">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Tanggal</th>
                    <th className="px-3.5 py-2.5 font-semibold">Kategori Beban</th>
                    <th className="px-3.5 py-2.5 font-semibold">Sumber Kas</th>
                    <th className="px-3.5 py-2.5 font-semibold">Keterangan</th>
                    <th className="px-3.5 py-2.5 font-semibold">Petugas</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Nominal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {report.expenseRecords.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                        {report.isCategoryScoped
                          ? 'Beban operasional ditampilkan saat filter kategori diset ke "Semua Kategori".'
                          : 'Tidak ada catatan beban operasional pada periode ini.'}
                      </td>
                    </tr>
                  ) : (
                    report.expenseRecords.map((exp) => (
                      <tr key={exp.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                        <td className="px-3.5 py-2.5 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                          {formatDateTime(exp.createdAt)}
                        </td>
                        <td className="px-3.5 py-2.5 font-medium text-zinc-900 dark:text-zinc-100">
                          {CASH_MOVEMENT_CATEGORY_LABELS[exp.category] || exp.category}
                        </td>
                        <td className="px-3.5 py-2.5 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {CASH_MOVEMENT_SOURCE_LABELS[exp.source] || exp.source}
                        </td>
                        <td className="px-3.5 py-2.5 text-zinc-700 dark:text-zinc-300">
                          {exp.description || '-'}
                          {exp.recipient ? ` (${exp.recipient})` : ''}
                        </td>
                        <td className="px-3.5 py-2.5 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {exp.actorName}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
                          -{formatRupiah(exp.amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {report.expenseRecords.length > 0 && (
                  <tfoot className="bg-zinc-50 dark:bg-zinc-900/80 border-t border-zinc-200 dark:border-zinc-800 font-semibold text-zinc-900 dark:text-zinc-100">
                    <tr>
                      <td colSpan={5} className="px-3.5 py-2.5">
                        Total Beban Operasional ({formatNumber(report.expenseRecords.length)} catatan)
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono text-red-600 dark:text-red-400 whitespace-nowrap">
                        -{formatRupiah(report.totalOperatingExpenses)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
