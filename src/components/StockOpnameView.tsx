import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FileText,
  History,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  CategoryRecord,
  Distributor,
  Product,
  STOCK_LOG_LABELS,
  StockLogRecord,
  StockLogType,
  StockOpnameRecord,
  StoreConfig,
  getProductBranchStock,
} from '../types/pos';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import { createStockOpnameApi } from '../lib/apiClient';
import { exportStockLogsPdf, exportStockOpnamePdf } from '../lib/pdfReports';

interface StockOpnameViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  operatorName: string;
  categories: CategoryRecord[];
  distributors: Distributor[];
  products: Product[];
  stockOpnames: StockOpnameRecord[];
  stockLogs: StockLogRecord[];
  canAdjustStock: boolean;
  canSeeCost: boolean;
  onRefreshState: () => Promise<void>;
}

interface CountDraft {
  physical: string;
  note: string;
}

export const StockOpnameView: React.FC<StockOpnameViewProps> = ({
  store,
  activeBranch,
  operatorName,
  categories,
  distributors,
  products,
  stockOpnames,
  stockLogs,
  canAdjustStock,
  canSeeCost,
  onRefreshState,
}) => {
  const [activeTab, setActiveTab] = useState<'count' | 'history' | 'logs'>('count');

  // Opname session metadata
  const [opnameNumber, setOpnameNumber] = useState('');
  const [location, setLocation] = useState(activeBranch.name || 'Toko Pusat');
  const [sessionNotes, setSessionNotes] = useState('');

  // Filtering
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [shelfFilter, setShelfFilter] = useState('all');
  const [distributorFilter, setDistributorFilter] = useState('all');
  const [onlyDiff, setOnlyDiff] = useState(false);

  // Per-product physical counts
  const [counts, setCounts] = useState<Record<string, CountDraft>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastOpname, setLastOpname] = useState<StockOpnameRecord | null>(null);

  // History & logs
  const [detailOpname, setDetailOpname] = useState<StockOpnameRecord | null>(null);
  const [logSearch, setLogSearch] = useState('');
  const [logTypeFilter, setLogTypeFilter] = useState<'all' | StockLogType>('all');

  useEffect(() => {
    setCounts({});
    setLocation(activeBranch.name || 'Toko Pusat');
    setErrorMsg(null);
  }, [activeBranch.id, activeBranch.name]);

  const activeProducts = useMemo(
    () => products.filter((p) => p.active),
    [products]
  );

  const shelfOptions = useMemo(() => {
    const unique = Array.from(
      new Set(
        activeProducts
          .map((p) => (p.shelfLocation || '').trim())
          .filter(Boolean)
      )
    ).sort();
    return unique;
  }, [activeProducts]);

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (shelfFilter !== 'all' && (p.shelfLocation || '').trim() !== shelfFilter) return false;
      if (distributorFilter !== 'all' && p.distributorId !== distributorFilter) return false;
      if (onlyDiff) {
        const entry = counts[p.id];
        if (!entry || entry.physical === '') return false;
        const phys = Number(entry.physical);
        const sysStock = getProductBranchStock(p, activeBranch.id);
        if (!Number.isFinite(phys) || phys === sysStock) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.publisherBrand || '').toLowerCase().includes(q) ||
        (p.shelfLocation || '').toLowerCase().includes(q)
      );
    });
  }, [activeProducts, activeBranch.id, search, categoryFilter, shelfFilter, distributorFilter, onlyDiff, counts]);

  const countedSummary = useMemo(() => {
    const entries: Array<{
      product: Product;
      physical: number;
      diffQty: number;
      diffValue: number;
      note: string;
    }> = [];

    let matched = 0;
    let surplus = 0;
    let shortage = 0;
    let totalDiffQty = 0;
    let totalDiffValue = 0;

    for (const p of activeProducts) {
      const draft = counts[p.id];
      if (!draft || draft.physical.trim() === '') continue;
      const phys = Math.max(0, Math.round(Number(draft.physical)));
      if (!Number.isFinite(phys)) continue;
      const sysStock = getProductBranchStock(p, activeBranch.id);
      const diffQty = phys - sysStock;
      const diffValue = diffQty * (p.costPrice || 0);
      if (diffQty === 0) matched++;
      else if (diffQty > 0) surplus++;
      else shortage++;

      totalDiffQty += diffQty;
      totalDiffValue += diffValue;
      entries.push({
        product: p,
        physical: phys,
        diffQty,
        diffValue,
        note: draft.note.trim(),
      });
    }

    return {
      entries,
      checkedCount: entries.length,
      matched,
      surplus,
      shortage,
      changedCount: surplus + shortage,
      totalDiffQty,
      totalDiffValue,
    };
  }, [activeProducts, activeBranch.id, counts]);

  const setPhysicalValue = (productId: string, physical: string) => {
    setCounts((prev) => ({
      ...prev,
      [productId]: {
        physical,
        note: prev[productId]?.note || '',
      },
    }));
  };

  const setItemNote = (productId: string, note: string) => {
    setCounts((prev) => ({
      ...prev,
      [productId]: {
        physical: prev[productId]?.physical ?? '',
        note,
      },
    }));
  };

  const handlePrefillVisibleToSystem = () => {
    setCounts((prev) => {
      const next = { ...prev };
      for (const p of visibleProducts) {
        if (!next[p.id] || next[p.id].physical === '') {
          next[p.id] = {
            physical: String(getProductBranchStock(p, activeBranch.id)),
            note: next[p.id]?.note || '',
          };
        }
      }
      return next;
    });
  };

  const handleClearCounts = () => {
    setCounts({});
    setOnlyDiff(false);
    setErrorMsg(null);
  };

  const handleCommitOpname = async () => {
    if (!canAdjustStock || countedSummary.entries.length === 0) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const filterScopeParts = [
        categoryFilter === 'all' ? 'Semua Kategori' : categoryFilter,
        shelfFilter === 'all' ? '' : shelfFilter,
      ].filter(Boolean);
      const res = await createStockOpnameApi({
        branchId: activeBranch.id,
        opnameNumber: opnameNumber.trim() || undefined,
        location: location.trim() || activeBranch.name,
        categoryFilter: filterScopeParts.join(' · '),
        notes: sessionNotes.trim(),
        items: countedSummary.entries.map((e) => ({
          productId: e.product.id,
          physicalStock: e.physical,
          note: e.note,
        })),
      });
      setLastOpname(res.opname);
      setCounts({});
      setOpnameNumber('');
      setSessionNotes('');
      setConfirmOpen(false);
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan stok opname.');
      setConfirmOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return stockLogs.filter((l) => {
      if (logTypeFilter !== 'all' && l.type !== logTypeFilter) return false;
      if (!q) return true;
      return (
        l.productName.toLowerCase().includes(q) ||
        l.reason.toLowerCase().includes(q) ||
        l.referenceId.toLowerCase().includes(q) ||
        l.actorName.toLowerCase().includes(q)
      );
    });
  }, [stockLogs, logSearch, logTypeFilter]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-500">
            Audit &amp; Penyesuaian Inventaris
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Stok Opname &amp; Kartu Mutasi Stok
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Cek fisik barang secara massal per kategori atau seluruh toko, hitung selisih otomatis, dan cetak Berita Acara Stok Opname PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('count')}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === 'count'
                ? 'border-brand-700 bg-brand-700 text-white'
                : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
            }`}
          >
            <ClipboardCheck className="h-4 w-4" />
            Input Stok Opname
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === 'history'
                ? 'border-brand-700 bg-brand-700 text-white'
                : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
            }`}
          >
            <History className="h-4 w-4" />
            Riwayat Opname ({stockOpnames.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('logs')}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === 'logs'
                ? 'border-brand-700 bg-brand-700 text-white'
                : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
            }`}
          >
            Kartu Mutasi ({stockLogs.length})
          </button>
        </div>
      </div>

      {/* TAB 1: PHYSICAL COUNTING WORKSHEET */}
      {activeTab === 'count' && (
        <div className="space-y-4">
          {lastOpname && (
            <div className="flex flex-col gap-3 rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-700 dark:text-brand-500" />
                <div>
                  <div className="text-sm font-semibold text-brand-900 dark:text-brand-100">
                    Stok Opname {lastOpname.opnameNumber} berhasil disimpan &amp; stok barang telah disesuaikan!
                  </div>
                  <div className="text-xs text-brand-800 dark:text-brand-200">
                    {lastOpname.totalChecked} barang dicek · {lastOpname.matchedCount} sesuai ·{' '}
                    {lastOpname.surplusCount} lebih · {lastOpname.shortageCount} kurang
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportStockOpnamePdf({
                      store,
                      operatorName,
                      opname: lastOpname,
                      includeCost: canSeeCost,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-brand-800"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Cetak Berita Acara PDF
                </button>
                <button
                  type="button"
                  onClick={() => setLastOpname(null)}
                  className="rounded-lg p-1.5 text-brand-800 dark:text-brand-200 hover:bg-brand-100 dark:hover:bg-brand-900/50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-600 dark:text-rose-400">
              {errorMsg}
            </div>
          )}

          {/* Live Summary Metrics */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Barang Sudah Dihitung</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatNumber(countedSummary.checkedCount)}
                <span className="ml-1 text-xs font-normal text-zinc-400 dark:text-zinc-500">
                  / {activeProducts.length}
                </span>
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Sesuai Sistem</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-700 dark:text-zinc-300">
                {formatNumber(countedSummary.matched)}
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Selisih Lebih (+)</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-brand-700 dark:text-brand-500">
                {formatNumber(countedSummary.surplus)}
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Selisih Kurang (-)</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {formatNumber(countedSummary.shortage)}
              </p>
            </div>
            <div className="col-span-2 rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4 lg:col-span-1">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {canSeeCost ? 'Nilai Selisih (HPP)' : 'Total Selisih Qty'}
              </p>
              <p
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  countedSummary.totalDiffQty < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : countedSummary.totalDiffQty > 0
                      ? 'text-brand-700 dark:text-brand-500'
                      : 'text-zinc-900 dark:text-zinc-100'
                }`}
              >
                {canSeeCost
                  ? formatRupiah(countedSummary.totalDiffValue)
                  : `${countedSummary.totalDiffQty > 0 ? '+' : ''}${formatNumber(
                      countedSummary.totalDiffQty
                    )}`}
              </p>
            </div>
          </div>

          {/* Opname Metadata + Filters */}
          <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="space-y-4 border-b border-zinc-200/90 dark:border-zinc-800 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-brand-800 dark:text-brand-200">
                  <Building2 className="h-3.5 w-3.5 text-brand-700 dark:text-brand-500" />
                  Cabang Opname Aktif: {activeBranch.name} ({activeBranch.code})
                </span>
                <span className="text-zinc-500 dark:text-zinc-400">
                  Stok sistem di bawah ini khusus milik cabang {activeBranch.name}.
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    No. Dokumen Opname
                  </label>
                  <input
                    type="text"
                    value={opnameNumber}
                    onChange={(e) => setOpnameNumber(e.target.value)}
                    placeholder="Otomatis (SO-YYYYMMDD-XXXX)"
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Lokasi / Area Gudang
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Toko Utama / Gudang Belakang"
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Catatan Opname
                  </label>
                  <input
                    type="text"
                    value={sessionNotes}
                    onChange={(e) => setSessionNotes(e.target.value)}
                    placeholder="Misal: Opname rutin mingguan / tutup buku"
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3 border-t border-zinc-100 dark:border-zinc-800/70 pt-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Scan ISBN/barcode, SKU, judul, atau rak..."
                      className="w-full rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 py-2 pl-9 pr-3 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none"
                    />
                  </div>

                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 focus:border-brand-600 focus:outline-none"
                  >
                    <option value="all">Semua Kategori</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={shelfFilter}
                    onChange={(e) => setShelfFilter(e.target.value)}
                    className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 focus:border-brand-600 focus:outline-none"
                  >
                    <option value="all">Semua Lokasi Rak</option>
                    {shelfOptions.map((shelf) => (
                      <option key={shelf} value={shelf}>
                        {shelf}
                      </option>
                    ))}
                  </select>

                  <select
                    value={distributorFilter}
                    onChange={(e) => setDistributorFilter(e.target.value)}
                    className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 focus:border-brand-600 focus:outline-none"
                  >
                    <option value="all">Semua Distributor</option>
                    {distributors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>

                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={onlyDiff}
                      onChange={(e) => setOnlyDiff(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500"
                    />
                    Hanya yang selisih
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrefillVisibleToSystem}
                    className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 whitespace-nowrap hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    Samakan ke Stok Sistem
                  </button>
                  <button
                    type="button"
                    onClick={handleClearCounts}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 whitespace-nowrap hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                </div>
              </div>
            </div>

            {/* Worksheet Table */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[840px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    <th className="px-5 py-3">SKU &amp; Nama Barang</th>
                    <th className="px-4 py-3">Kategori</th>
                    <th className="px-4 py-3 text-right">Stok Sistem</th>
                    <th className="px-4 py-3 text-right">Stok Fisik (Aktual)</th>
                    <th className="px-4 py-3 text-right">Selisih</th>
                    {canSeeCost && <th className="px-4 py-3 text-right">Nilai Selisih</th>}
                    <th className="px-5 py-3">Catatan Item</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {visibleProducts.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canSeeCost ? 7 : 6}
                        className="px-5 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400"
                      >
                        Tidak ada produk pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    visibleProducts.map((p) => {
                      const sysStock = getProductBranchStock(p, activeBranch.id);
                      const draft = counts[p.id];
                      const hasInput = Boolean(draft && draft.physical.trim() !== '');
                      const physicalNum = hasInput ? Math.max(0, Math.round(Number(draft.physical))) : null;
                      const diff = physicalNum !== null ? physicalNum - sysStock : null;
                      const diffVal = diff !== null ? diff * (p.costPrice || 0) : null;

                      return (
                        <tr
                          key={p.id}
                          className={
                            diff !== null && diff !== 0
                              ? 'bg-amber-50/60 dark:bg-amber-950/20'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                          }
                        >
                          <td className="px-5 py-3">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">{p.name}</div>
                            <div className="text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-1.5">
                              <span className="font-mono">{p.sku}</span>
                              {p.barcode && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono">{p.barcode}</span>
                                </>
                              )}
                              {p.publisherBrand && (
                                <>
                                  <span>·</span>
                                  <span className="text-zinc-700 dark:text-zinc-300">{p.publisherBrand}</span>
                                </>
                              )}
                              {p.shelfLocation && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono font-medium text-brand-800 dark:text-brand-200">
                                    {p.shelfLocation}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs text-zinc-600 dark:text-zinc-400">{p.category}</td>
                          <td className="px-4 py-3 text-right font-mono text-sm tabular-nums text-zinc-700 dark:text-zinc-300">
                            {formatNumber(sysStock)}{' '}
                            <span className="text-xs text-zinc-400 dark:text-zinc-500">{p.unit}</span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                disabled={!canAdjustStock}
                                value={draft?.physical ?? ''}
                                onChange={(e) => setPhysicalValue(p.id, e.target.value)}
                                placeholder="Isi qty..."
                                className="w-24 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-right font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none disabled:bg-zinc-100 dark:disabled:bg-zinc-800"
                              />
                              <button
                                type="button"
                                disabled={!canAdjustStock}
                                onClick={() => setPhysicalValue(p.id, String(sysStock))}
                                title="Samakan dengan stok sistem"
                                className="rounded-md border border-zinc-200/90 dark:border-zinc-800 px-2 py-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                              >
                                Sama
                              </button>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-sm font-bold tabular-nums">
                            {diff === null ? (
                              <span className="font-normal text-zinc-400 dark:text-zinc-500">-</span>
                            ) : diff === 0 ? (
                              <span className="text-zinc-600 dark:text-zinc-400">0</span>
                            ) : diff > 0 ? (
                              <span className="text-brand-700 dark:text-brand-500">+{formatNumber(diff)}</span>
                            ) : (
                              <span className="text-rose-600 dark:text-rose-400">{formatNumber(diff)}</span>
                            )}
                          </td>
                          {canSeeCost && (
                            <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                              {diffVal === null ? (
                                <span className="font-normal text-zinc-400 dark:text-zinc-500">-</span>
                              ) : (
                                <span
                                  className={
                                    diffVal < 0
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : diffVal > 0
                                        ? 'text-brand-700 dark:text-brand-500'
                                        : 'text-zinc-500 dark:text-zinc-400'
                                  }
                                >
                                  {formatRupiah(diffVal)}
                                </span>
                              )}
                            </td>
                          )}
                          <td className="px-5 py-3">
                            <input
                              type="text"
                              disabled={!canAdjustStock}
                              value={draft?.note ?? ''}
                              onChange={(e) => setItemNote(p.id, e.target.value)}
                              placeholder="Rusak / hilang / selisih..."
                              className="w-full min-w-[160px] rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs text-zinc-800 dark:text-zinc-200 focus:border-brand-600 focus:outline-none"
                            />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Commit Footer */}
            <div className="flex flex-col gap-3 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-zinc-600 dark:text-zinc-400">
                <strong>{countedSummary.checkedCount}</strong> barang siap diproses (
                <span className="font-semibold text-amber-600 dark:text-amber-400">
                  {countedSummary.changedCount} barang mengalami penyesuaian stok
                </span>
                ). Barang yang kolom fisiknya kosong tidak akan diubah.
              </div>
              <button
                type="button"
                disabled={!canAdjustStock || countedSummary.checkedCount === 0}
                onClick={() => setConfirmOpen(true)}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap hover:bg-brand-800 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                Simpan &amp; Sesuaikan Stok
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: OPNAME HISTORY */}
      {activeTab === 'history' && (
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
          <div className="border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Riwayat Berita Acara Stok Opname
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Setiap sesi opname tersimpan permanen lengkap dengan selisih per barang dan dapat diunduh sebagai PDF.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  <th className="px-5 py-3">No. Opname &amp; Waktu</th>
                  <th className="px-4 py-3">Lokasi &amp; Petugas</th>
                  <th className="px-4 py-3 text-right">Barang Dicek</th>
                  <th className="px-4 py-3">Ringkasan Hasil</th>
                  {canSeeCost && <th className="px-4 py-3 text-right">Nilai Selisih</th>}
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {stockOpnames.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canSeeCost ? 6 : 5}
                      className="px-5 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400"
                    >
                      Belum ada dokumen stok opname yang tersimpan.
                    </td>
                  </tr>
                ) : (
                  stockOpnames.map((op) => (
                    <tr key={op.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                      <td className="px-5 py-3.5">
                        <div className="font-mono text-xs font-bold text-zinc-900 dark:text-zinc-100">
                          {op.opnameNumber}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(op.createdAt)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100">
                          {op.branchName || op.location}
                        </div>
                        <div className="text-xs text-zinc-500 dark:text-zinc-400">
                          {op.actorName} · {op.categoryFilter}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatNumber(op.totalChecked)} SKU
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <span className="text-zinc-600 dark:text-zinc-400">{op.matchedCount} sesuai</span>
                        <span className="mx-1.5 text-zinc-300 dark:text-zinc-600">·</span>
                        <span className="font-semibold text-brand-700 dark:text-brand-500">
                          {op.surplusCount} lebih
                        </span>
                        <span className="mx-1.5 text-zinc-300 dark:text-zinc-600">·</span>
                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                          {op.shortageCount} kurang
                        </span>
                      </td>
                      {canSeeCost && (
                        <td
                          className={`px-4 py-3.5 text-right font-mono text-sm font-bold tabular-nums ${
                            op.totalDiffValue < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : op.totalDiffValue > 0
                                ? 'text-brand-700 dark:text-brand-500'
                                : 'text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          {formatRupiah(op.totalDiffValue)}
                        </td>
                      )}
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDetailOpname(op)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Detail
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              exportStockOpnamePdf({
                                store,
                                operatorName,
                                opname: op,
                                includeCost: canSeeCost,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-brand-700 dark:text-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/30"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            PDF
                          </button>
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

      {/* TAB 3: STOCK MOVEMENT LOGS */}
      {activeTab === 'logs' && (
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
          <div className="flex flex-col gap-3 border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Cari produk, no. referensi, petugas..."
                  className="w-full rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 py-2 pl-9 pr-3 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none"
                />
              </div>
              <select
                value={logTypeFilter}
                onChange={(e) => setLogTypeFilter(e.target.value as 'all' | StockLogType)}
                className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 focus:border-brand-600 focus:outline-none"
              >
                <option value="all">Semua Jenis Mutasi</option>
                <option value="restock">Stok Masuk (Pembelian)</option>
                <option value="sale">Penjualan Kasir</option>
                <option value="adjustment">Stok Opname</option>
                <option value="transfer_out">Transfer Keluar Cabang</option>
                <option value="transfer_in">Transfer Masuk Cabang</option>
                <option value="consignment_out">Titip Konsinyasi Keluar</option>
                <option value="consignment_return">Retur Konsinyasi Masuk</option>
                <option value="void_return">Retur / Void</option>
                <option value="import">Import Excel</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() =>
                exportStockLogsPdf({
                  store,
                  operatorName,
                  logs: filteredLogs,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 whitespace-nowrap hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
            >
              <FileText className="h-3.5 w-3.5 text-brand-700 dark:text-brand-500" />
              Ekspor Kartu Mutasi PDF
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  <th className="px-5 py-3">Waktu</th>
                  <th className="px-4 py-3">Produk</th>
                  <th className="px-4 py-3">Jenis</th>
                  <th className="px-4 py-3 text-right">Perubahan</th>
                  <th className="px-4 py-3 text-right">Stok</th>
                  <th className="px-4 py-3">Keterangan &amp; Ref</th>
                  <th className="px-5 py-3">Petugas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                      Belum ada riwayat mutasi stok.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.slice(0, 150).map((log) => (
                    <tr key={log.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{log.productName}</td>
                      <td className="px-4 py-3 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        {STOCK_LOG_LABELS[log.type]}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono text-sm font-bold tabular-nums ${
                          log.quantityChange > 0
                            ? 'text-brand-700 dark:text-brand-500'
                            : log.quantityChange < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {log.quantityChange > 0 ? `+${log.quantityChange}` : log.quantityChange}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-400">
                        {log.stockBefore} → <strong className="text-zinc-900 dark:text-zinc-100">{log.stockAfter}</strong>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-600 dark:text-zinc-400">
                        {log.reason}
                        {log.referenceId ? (
                          <span className="ml-1.5 font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                            ({log.referenceId})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3 text-xs text-zinc-700 dark:text-zinc-300">
                        <div>{log.actorName}</div>
                        {log.branchName && (
                          <div className="text-[11px] text-zinc-400 dark:text-zinc-500">
                            {log.branchName}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Konfirmasi Simpan Stok Opname
              </h3>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Stok barang yang memiliki selisih akan langsung diperbarui ke angka stok fisik dan dicatat pada kartu mutasi stok.
              </p>
            </div>
            <div className="space-y-2.5 p-5 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">Total Barang Dicek</span>
                <span className="font-mono font-semibold">{countedSummary.checkedCount} SKU</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">Sesuai Sistem</span>
                <span className="font-mono">{countedSummary.matched} SKU</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">Selisih Lebih (+)</span>
                <span className="font-mono font-semibold text-brand-700 dark:text-brand-500">
                  {countedSummary.surplus} SKU
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">Selisih Kurang (-)</span>
                <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                  {countedSummary.shortage} SKU
                </span>
              </div>
              {canSeeCost && (
                <div className="flex justify-between border-t border-zinc-200/90 dark:border-zinc-800 pt-2.5">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">Estimasi Nilai Selisih</span>
                  <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                    {formatRupiah(countedSummary.totalDiffValue)}
                  </span>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleCommitOpname}
                className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Menyimpan...' : 'Ya, Sesuaikan Stok'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Opname Detail Modal */}
      {detailOpname && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Berita Acara Opname {detailOpname.opnameNumber}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {detailOpname.location} · {formatDateTime(detailOpname.createdAt)} · Petugas:{' '}
                  {detailOpname.actorName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOpname(null)}
                className="rounded-lg p-1.5 text-zinc-400 dark:text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto p-5">
              <div className="overflow-x-auto rounded-lg border border-zinc-200/90 dark:border-zinc-800">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-zinc-500 dark:text-zinc-400">
                      <th className="px-3 py-2.5">SKU</th>
                      <th className="px-3 py-2.5">Nama Barang</th>
                      <th className="px-3 py-2.5 text-right">Sistem</th>
                      <th className="px-3 py-2.5 text-right">Fisik</th>
                      <th className="px-3 py-2.5 text-right">Selisih</th>
                      {canSeeCost && <th className="px-3 py-2.5 text-right">Nilai Selisih</th>}
                      <th className="px-3 py-2.5">Catatan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {detailOpname.items.map((item) => (
                      <tr key={item.productId}>
                        <td className="px-3 py-2 font-mono text-zinc-600 dark:text-zinc-400">{item.sku}</td>
                        <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">
                          {item.productName}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{item.systemStock}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {item.physicalStock}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold ${
                            item.diffQty > 0
                              ? 'text-brand-700 dark:text-brand-500'
                              : item.diffQty < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {item.diffQty > 0 ? `+${item.diffQty}` : item.diffQty}
                        </td>
                        {canSeeCost && (
                          <td className="px-3 py-2 text-right font-mono">
                            {formatRupiah(item.diffValue)}
                          </td>
                        )}
                        <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">{item.note || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {detailOpname.notes && (
                <p className="mt-3 text-xs text-zinc-600 dark:text-zinc-400">
                  <strong>Catatan Sesi:</strong> {detailOpname.notes}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <button
                type="button"
                onClick={() =>
                  exportStockOpnamePdf({
                    store,
                    operatorName,
                    opname: detailOpname,
                    includeCost: canSeeCost,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-800"
              >
                <FileText className="h-3.5 w-3.5" />
                Unduh Berita Acara PDF
              </button>
              <button
                type="button"
                onClick={() => setDetailOpname(null)}
                className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
