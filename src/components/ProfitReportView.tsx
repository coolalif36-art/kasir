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
  BookOpen,
  Building2,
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
import { exportProfitReportExcel, exportProfitReportPdf } from '../lib/profitPdf';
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

type ProfitTabKey = 'summary' | 'products' | 'categories' | 'details';
type ProductSortKey =
  | 'profit_desc'
  | 'profit_asc'
  | 'margin_desc'
  | 'margin_asc'
  | 'revenue_desc'
  | 'qty_desc';

const CHANNEL_LABELS: Record<ProfitChannelFilter, string> = {
  all: 'Semua Saluran',
  pos: 'Kasir POS',
  consignment: 'Konsinyasi',
  siplah: 'SIPLah Sekolah',
};

function fmtPct(n: number): string {
  return `${(n || 0).toFixed(1)}%`;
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
  const [productSearch, setProductSearch] = useState('');
  const [productSort, setProductSort] = useState<ProductSortKey>('profit_desc');
  const [productAlertFilter, setProductAlertFilter] = useState<'all' | 'missing_cost' | 'loss'>('all');
  const [productPage, setProductPage] = useState(1);

  const [detailSubTab, setDetailSubTab] = useState<'invoices' | 'expenses'>('invoices');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoicePage, setInvoicePage] = useState(1);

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

  useEffect(() => {
    setProductPage(1);
  }, [productSearch, productSort, productAlertFilter, period, branchFilter, channelFilter, categoryFilter]);

  const pagedProducts = useMemo(() => {
    const start = (productPage - 1) * DEFAULT_PAGE_SIZE;
    return filteredProducts.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredProducts, productPage]);

  const filteredInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return report.invoiceRows;
    return report.invoiceRows.filter(
      (r) =>
        r.reference.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.channelLabel.toLowerCase().includes(q)
    );
  }, [report.invoiceRows, invoiceSearch]);

  useEffect(() => {
    setInvoicePage(1);
  }, [invoiceSearch, period, branchFilter, channelFilter, categoryFilter]);

  const pagedInvoices = useMemo(() => {
    const start = (invoicePage - 1) * DEFAULT_PAGE_SIZE;
    return filteredInvoices.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredInvoices, invoicePage]);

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
            Analisa laba kotor, HPP, beban operasional, dan laba bersih dari POS, Konsinyasi, serta SIPLah.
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
            {exportingExcel ? 'Menyiapkan Excel...' : 'Export Excel (.xlsx)'}
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Preview / Cetak PDF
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
            Margin Kotor: <span className="font-semibold text-zinc-800 dark:text-zinc-200">{fmtPct(report.grossMarginPercent)}</span>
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

      {/* Data Quality Alerts (Missing HPP / Negative Margin) */}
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
            Cek Daftar Produk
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
                ['products', `Laba per Produk (${report.productRows.length})`],
                ['categories', `Laba per Kategori (${report.categoryRows.length})`],
                ['details', `Rincian Nota & Beban (${report.invoiceRows.length})`],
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
                  {/* Pendapatan */}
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

                  {/* HPP */}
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

                  {/* Laba Kotor */}
                  <div className="px-4 py-3 flex items-center justify-between bg-brand-700/8 dark:bg-brand-500/10 font-bold text-brand-800 dark:text-brand-300">
                    <span>LABA KOTOR (Margin {fmtPct(report.grossMarginPercent)})</span>
                    <span className="font-mono text-sm">{formatRupiah(report.totalGrossProfit)}</span>
                  </div>

                  {/* Operating Expenses */}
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

                      {/* Net Profit */}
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

        {/* TAB 2: PROFIT PER PRODUCT */}
        {activeTab === 'products' && (
          <div className="p-4 space-y-4">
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
                  <option value="all">Semua Produk</option>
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
              </div>
            </div>

            <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/90 dark:border-zinc-800">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">SKU &amp; Nama Produk</th>
                    <th className="px-3.5 py-2.5 font-semibold">Kategori</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Terjual</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Omzet Bersih</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Total HPP</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Laba Kotor</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {pagedProducts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                        Tidak ada produk terjual yang cocok dengan filter.
                      </td>
                    </tr>
                  ) : (
                    pagedProducts.map((row) => (
                      <tr
                        key={row.key}
                        className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40"
                      >
                        <td className="px-3.5 py-2.5">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100">{row.name}</p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                            <span className="font-mono">{row.sku}</span>
                            {row.missingCost && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-medium">
                                HPP Rp 0
                              </span>
                            )}
                            {row.grossProfit < 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 font-medium">
                                Rugi
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-zinc-600 dark:text-zinc-400">
                          {row.category}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                          {formatNumber(row.qtySold)} {row.unit}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                          {formatRupiah(row.netRevenue)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {formatRupiah(row.cogs)}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                            row.grossProfit >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatRupiah(row.grossProfit)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              row.marginPercent < 0
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : row.marginPercent >= 25
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                            }`}
                          >
                            {fmtPct(row.marginPercent)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <TablePagination
              totalItems={filteredProducts.length}
              currentPage={productPage}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setProductPage}
              itemLabel="produk"
            />
          </div>
        )}

        {/* TAB 3: PROFIT PER CATEGORY */}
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
                                style={{ width: `${Math.min(100, Math.max(0, cat.profitSharePercent))}%` }}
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

        {/* TAB 4: INVOICES & OPERATING EXPENSES */}
        {activeTab === 'details' && (
          <div className="p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDetailSubTab('invoices')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    detailSubTab === 'invoices'
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  Keuntungan per Nota ({report.invoiceRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDetailSubTab('expenses')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    detailSubTab === 'expenses'
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  Beban Operasional Kas ({report.expenseCount})
                </button>
              </div>

              {detailSubTab === 'invoices' && (
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={invoiceSearch}
                    onChange={(e) => setInvoiceSearch(e.target.value)}
                    placeholder="Cari nomor nota, sekolah, mitra, pelanggan..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              )}
            </div>

            {detailSubTab === 'invoices' ? (
              <>
                <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-zinc-50 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 border-b border-zinc-200/90 dark:border-zinc-800">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold">Tanggal</th>
                        <th className="px-3.5 py-2.5 font-semibold">No. Nota / Referensi</th>
                        <th className="px-3.5 py-2.5 font-semibold">Saluran</th>
                        <th className="px-3.5 py-2.5 font-semibold">Pelanggan / Mitra / Sekolah</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Omzet Bersih</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">HPP</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Laba Kotor</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Margin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                      {pagedInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                            Belum ada transaksi pada periode ini.
                          </td>
                        </tr>
                      ) : (
                        pagedInvoices.map((inv) => (
                          <tr key={`${inv.channel}-${inv.id}`} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                            <td className="px-3.5 py-2.5 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                              {formatDateTime(inv.date)}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                              {inv.reference}
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                                  inv.channel === 'pos'
                                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                                    : inv.channel === 'consignment'
                                      ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300'
                                      : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                }`}
                              >
                                {inv.channelLabel}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-zinc-700 dark:text-zinc-300">
                              {inv.customerName}
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                              {formatRupiah(inv.netRevenue)}
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                              {formatRupiah(inv.cogs)}
                            </td>
                            <td
                              className={`px-3.5 py-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                                inv.grossProfit >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {formatRupiah(inv.grossProfit)}
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                              {fmtPct(inv.marginPercent)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <TablePagination
                  totalItems={filteredInvoices.length}
                  currentPage={invoicePage}
                  pageSize={DEFAULT_PAGE_SIZE}
                  onPageChange={setInvoicePage}
                  itemLabel="nota"
                />
              </>
            ) : (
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
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
