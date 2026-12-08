import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Eye,
  FileText,
  PackagePlus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  Distributor,
  DistributorPurchase,
  Product,
  PurchasePaymentMethod,
  StoreConfig,
  getProductBranchStock,
} from '../types/pos';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import { createDistributorPurchaseApi, markPurchasePaidApi } from '../lib/apiClient';
import { exportDistributorsReportPdf, exportPurchaseInvoicePdf } from '../lib/pdfReports';

interface PurchasesViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  operatorName: string;
  distributors: Distributor[];
  products: Product[];
  purchases: DistributorPurchase[];
  canAdjustStock: boolean;
  canSeeCost: boolean;
  onRefreshState: () => Promise<void>;
}

interface PurchaseLineDraft {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  packUnit: string;
  packConversion: number;
  buyMode: 'base' | 'pack';
  currentStock: number;
  qty: number;
  unitCost: number;
}

const PAYMENT_METHOD_TEXT: Record<PurchasePaymentMethod, string> = {
  cash: 'Tunai / COD',
  transfer: 'Transfer Bank',
  credit: 'Tempo / Hutang Dagang',
};

export const PurchasesView: React.FC<PurchasesViewProps> = ({
  store,
  activeBranch,
  operatorName,
  distributors,
  products,
  purchases,
  canAdjustStock,
  canSeeCost,
  onRefreshState,
}) => {
  const [activeTab, setActiveTab] = useState<'new' | 'history'>('new');

  // New Purchase Builder state
  const [distributorId, setDistributorId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PurchasePaymentMethod>('cash');
  const [dueDate, setDueDate] = useState('');
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [updateCostPrice, setUpdateCostPrice] = useState(true);
  const [notes, setNotes] = useState('');

  const [productSearch, setProductSearch] = useState('');
  const [onlyDistributorProducts, setOnlyDistributorProducts] = useState(false);
  const [lines, setLines] = useState<PurchaseLineDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastCreated, setLastCreated] = useState<DistributorPurchase | null>(null);

  // History state
  const [historySearch, setHistorySearch] = useState('');
  const [historyDistFilter, setHistoryDistFilter] = useState('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [detailPurchase, setDetailPurchase] = useState<DistributorPurchase | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);

  const activeDistributors = useMemo(
    () => distributors.filter((d) => d.active),
    [distributors]
  );

  const kpis = useMemo(() => {
    const totalValue = purchases.reduce((sum, p) => sum + p.totalAmount, 0);
    const totalUnits = purchases.reduce(
      (sum, p) => sum + p.items.reduce((s, i) => s + i.qty, 0),
      0
    );
    const unpaidList = purchases.filter((p) => p.paymentStatus === 'unpaid');
    const unpaidValue = unpaidList.reduce((sum, p) => sum + p.totalAmount, 0);
    return {
      totalValue,
      count: purchases.length,
      totalUnits,
      unpaidCount: unpaidList.length,
      unpaidValue,
    };
  }, [purchases]);

  const catalogCandidates = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products
      .filter((p) => p.active)
      .filter((p) => {
        if (onlyDistributorProducts && distributorId && p.distributorId !== distributorId) {
          return false;
        }
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.publisherBrand || '').toLowerCase().includes(q) ||
          (p.shelfLocation || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [products, productSearch, onlyDistributorProducts, distributorId]);

  const subtotal = useMemo(
    () => lines.reduce((sum, l) => sum + Math.max(0, l.qty) * Math.max(0, l.unitCost), 0),
    [lines]
  );
  const totalBaseUnitsIncoming = useMemo(
    () =>
      lines.reduce(
        (sum, l) =>
          sum + Math.max(0, Math.round(l.qty)) * (l.buyMode === 'pack' ? l.packConversion : 1),
        0
      ),
    [lines]
  );
  const safeDiscount = Math.min(subtotal, Math.max(0, Number(discountAmount) || 0));
  const grandTotal = Math.max(0, subtotal - safeDiscount);

  const addProductToLines = (product: Product) => {
    setFormError(null);
    const hasPack = Boolean(product.packUnit && (product.packConversion || 1) > 1);
    const packConv = hasPack ? product.packConversion || 1 : 1;
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === product.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === product.id ? { ...l, qty: l.qty + 1 } : l
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          productName: product.name,
          unit: product.unit,
          packUnit: product.packUnit || '',
          packConversion: packConv,
          buyMode: hasPack ? 'pack' : 'base',
          currentStock: getProductBranchStock(product, activeBranch.id),
          qty: hasPack ? 2 : 10,
          unitCost: hasPack ? (product.costPrice || 0) * packConv : product.costPrice || 0,
        },
      ];
    });
  };

  const updateLine = (productId: string, field: 'qty' | 'unitCost', value: number) => {
    setLines((prev) =>
      prev.map((l) =>
        l.productId === productId ? { ...l, [field]: Math.max(0, value) } : l
      )
    );
  };

  const toggleLineBuyMode = (productId: string, nextMode: 'base' | 'pack') => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.productId !== productId || l.buyMode === nextMode || l.packConversion <= 1) return l;
        const nextCost =
          nextMode === 'pack'
            ? Math.round(l.unitCost * l.packConversion)
            : Math.round(l.unitCost / l.packConversion);
        return { ...l, buyMode: nextMode, unitCost: nextCost };
      })
    );
  };

  const removeLine = (productId: string) => {
    setLines((prev) => prev.filter((l) => l.productId !== productId));
  };

  const handleSubmitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdjustStock) return;
    if (!distributorId) {
      setFormError('Pilih distributor asal barang terlebih dahulu.');
      return;
    }
    const validLines = lines.filter((l) => l.qty > 0);
    if (validLines.length === 0) {
      setFormError('Tambahkan minimal 1 barang dari Master Data Barang dengan qty > 0.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const res = await createDistributorPurchaseApi({
        branchId: activeBranch.id,
        distributorId,
        invoiceNumber: invoiceNumber.trim(),
        updateCostPrice: canSeeCost && updateCostPrice,
        paymentMethod,
        dueDate: paymentMethod === 'credit' ? dueDate : '',
        discountAmount: safeDiscount,
        notes: notes.trim(),
        items: validLines.map((l) => {
          const mult = l.buyMode === 'pack' ? l.packConversion : 1;
          return {
            productId: l.productId,
            qty: Math.round(l.qty) * mult,
            unitCost: Math.round(l.unitCost / mult),
          };
        }),
      });
      setLastCreated(res.purchase);
      setLines([]);
      setInvoiceNumber('');
      setDiscountAmount(0);
      setNotes('');
      await onRefreshState();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan transaksi pembelian.');
    } finally {
      setSaving(false);
    }
  };

  const handleMarkPaid = async (purchaseId: string) => {
    setPayingId(purchaseId);
    try {
      const res = await markPurchasePaidApi(purchaseId);
      if (detailPurchase?.id === purchaseId) {
        setDetailPurchase(res.purchase);
      }
      await onRefreshState();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal melunasi faktur pembelian.');
    } finally {
      setPayingId(null);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return purchases.filter((po) => {
      if (historyDistFilter !== 'all' && po.distributorId !== historyDistFilter) return false;
      const status = po.paymentStatus || 'paid';
      if (historyStatusFilter !== 'all' && status !== historyStatusFilter) return false;
      if (!q) return true;
      return (
        po.invoiceNumber.toLowerCase().includes(q) ||
        po.distributorName.toLowerCase().includes(q) ||
        po.items.some(
          (i) =>
            i.productName.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q)
        )
      );
    });
  }, [purchases, historySearch, historyDistFilter, historyStatusFilter]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-500">
            Operasional Stok Masuk
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Pembelian Barang &amp; Hutang Distributor
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Tambah stok untuk barang yang sudah terdaftar di Master Data, catat asal distributor, perbarui HPP, dan cetak faktur pembelian PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('new')}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === 'new'
                ? 'border-brand-700 bg-brand-700 text-white'
                : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
            }`}
          >
            <PackagePlus className="h-4 w-4" />
            Input Pembelian Baru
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
            Riwayat &amp; Hutang ({purchases.length})
          </button>
          <button
            type="button"
            onClick={() =>
              exportDistributorsReportPdf({
                store,
                operatorName,
                distributors,
                purchases,
              })
            }
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
          >
            <FileText className="h-4 w-4 text-brand-700 dark:text-brand-500" />
            Laporan PDF
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Pembelian</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatRupiah(kpis.totalValue)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{formatNumber(kpis.count)} faktur tercatat</p>
        </div>
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Stok Masuk</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-brand-700 dark:text-brand-500">
            +{formatNumber(kpis.totalUnits)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Unit dari pembelian distributor</p>
        </div>
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Hutang Dagang (Tempo)</p>
          <p
            className={`mt-1 font-mono text-xl font-bold tabular-nums ${
              kpis.unpaidValue > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-900 dark:text-zinc-100'
            }`}
          >
            {formatRupiah(kpis.unpaidValue)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {kpis.unpaidCount > 0 ? `${kpis.unpaidCount} faktur belum lunas` : 'Semua faktur lunas'}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Distributor Aktif</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatNumber(activeDistributors.length)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Dari Master Data Distributor</p>
        </div>
      </div>

      {/* TAB 1: NEW PURCHASE ORDER */}
      {activeTab === 'new' && (
        <div className="space-y-4">
          {lastCreated && (
            <div className="flex flex-col gap-3 rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-700 dark:text-brand-500" />
                <div>
                  <div className="text-sm font-semibold text-brand-900 dark:text-brand-100">
                    Pembelian {lastCreated.invoiceNumber} berhasil disimpan &amp; stok telah ditambahkan!
                  </div>
                  <div className="text-xs text-brand-800 dark:text-brand-200">
                    Distributor: {lastCreated.distributorName} · {lastCreated.items.length} jenis barang · Total{' '}
                    <span className="font-mono font-semibold">
                      {formatRupiah(lastCreated.totalAmount)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportPurchaseInvoicePdf({
                      store,
                      operatorName,
                      purchase: lastCreated,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-brand-800"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Cetak Faktur PDF
                </button>
                <button
                  type="button"
                  onClick={() => setLastCreated(null)}
                  className="rounded-lg p-1.5 text-brand-800 dark:text-brand-200 hover:bg-brand-100 dark:hover:bg-brand-900/50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {formError && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-600 dark:text-rose-400">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Left: Product Picker from Master Data */}
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] xl:col-span-5">
              <div className="border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  1. Pilih Barang dari Master Data
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Klik barang untuk menambahkannya ke daftar faktur pembelian.
                </p>

                <div className="mt-3 space-y-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Cari SKU, ISBN/barcode, judul buku, atau merek..."
                      className="w-full rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 py-2 pl-9 pr-3 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none"
                    />
                  </div>
                  {distributorId && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                      <input
                        type="checkbox"
                        checked={onlyDistributorProducts}
                        onChange={(e) => setOnlyDistributorProducts(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500"
                      />
                      Tampilkan khusus barang milik distributor terpilih
                    </label>
                  )}
                </div>
              </div>

              <div className="max-h-[470px] divide-y divide-zinc-100 dark:divide-zinc-800/80 overflow-y-auto">
                {catalogCandidates.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    {products.length === 0
                      ? 'Belum ada barang di Master Data. Input barang dulu di Master Data → Data Barang.'
                      : 'Tidak ada barang yang cocok dengan filter pencarian.'}
                  </div>
                ) : (
                  catalogCandidates.map((p) => {
                    const inDraft = lines.find((l) => l.productId === p.id);
                    const branchStock = getProductBranchStock(p, activeBranch.id);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {p.name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500 dark:text-zinc-400">
                            <span className="font-mono">{p.sku}</span>
                            <span>·</span>
                            <span>
                              Stok ({activeBranch.code}):{' '}
                              <strong
                                className={`font-mono ${
                                  branchStock <= p.minStock ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-700 dark:text-zinc-300'
                                }`}
                              >
                                {branchStock} {p.unit}
                              </strong>
                            </span>
                            {canSeeCost && (
                              <>
                                <span>·</span>
                                <span className="font-mono">HPP {formatRupiah(p.costPrice)}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!canAdjustStock}
                          onClick={() => addProductToLines(p)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                            inDraft
                              ? 'border border-brand-700 bg-brand-50 dark:bg-brand-900/30 text-brand-800 dark:text-brand-200'
                              : 'bg-zinc-900 dark:bg-zinc-100 text-white hover:bg-zinc-800 dark:hover:bg-zinc-200 dark:text-zinc-950'
                          } disabled:opacity-50`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {inDraft ? `Dipilih (${inDraft.qty})` : 'Tambah'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right: Purchase Invoice Form */}
            <form
              onSubmit={handleSubmitPurchase}
              className="flex flex-col rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] xl:col-span-7"
            >
              <div className="border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      2. Detail Faktur Pembelian &amp; Stok Masuk
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      Pilih distributor, tentukan qty masuk &amp; harga beli per satuan, lalu simpan untuk memperbarui stok otomatis.
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 px-2.5 py-1 text-xs font-semibold text-brand-800 dark:text-brand-200">
                    <Building2 className="h-3.5 w-3.5" />
                    Masuk ke: {activeBranch.name}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Distributor / Supplier *
                    </label>
                    <select
                      required
                      value={distributorId}
                      onChange={(e) => setDistributorId(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                    >
                      <option value="">-- Pilih Distributor dari Master Data --</option>
                      {activeDistributors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code}) · {d.paymentTerms}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      No. Faktur Pembelian
                    </label>
                    <input
                      type="text"
                      value={invoiceNumber}
                      onChange={(e) => setInvoiceNumber(e.target.value)}
                      placeholder="Otomatis (PO-YYYYMMDD-XXXX)"
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Metode Pembayaran
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as PurchasePaymentMethod)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                    >
                      <option value="cash">Tunai / COD (Langsung Lunas)</option>
                      <option value="transfer">Transfer Bank (Langsung Lunas)</option>
                      <option value="credit">Tempo / Hutang Dagang</option>
                    </select>
                  </div>

                  {paymentMethod === 'credit' && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Tanggal Jatuh Tempo
                      </label>
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Diskon Faktur (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={discountAmount}
                      onChange={(e) => setDiscountAmount(Number(e.target.value))}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Lines Table */}
              <div className="flex-1 overflow-x-auto">
                <table className="w-full min-w-[540px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                      <th className="px-4 py-2.5">Barang</th>
                      <th className="px-3 py-2.5 text-right">Qty Masuk</th>
                      <th className="px-3 py-2.5 text-right">Harga Beli (HPP)</th>
                      <th className="px-3 py-2.5 text-right">Subtotal</th>
                      <th className="px-3 py-2.5 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {lines.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                          Belum ada barang ditambahkan. Pilih barang dari daftar di sebelah kiri.
                        </td>
                      </tr>
                    ) : (
                      lines.map((line) => {
                        const liveProd = products.find((p) => p.id === line.productId);
                        const liveBranchStock = liveProd
                          ? getProductBranchStock(liveProd, activeBranch.id)
                          : line.currentStock;
                        const hasPack = Boolean(line.packUnit && line.packConversion > 1);
                        const mult = line.buyMode === 'pack' ? line.packConversion : 1;
                        const addedBaseQty = Math.round(line.qty) * mult;
                        const baseUnitCost = Math.round(line.unitCost / mult);
                        return (
                          <tr key={line.productId}>
                            <td className="px-4 py-3">
                              <div className="font-semibold text-zinc-900 dark:text-zinc-100">{line.productName}</div>
                              <div className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                                {line.sku} · Stok {activeBranch.code}: {liveBranchStock} →{' '}
                                <span className="font-semibold text-brand-700 dark:text-brand-500">
                                  {liveBranchStock + addedBaseQty} {line.unit}
                                </span>
                                {line.buyMode === 'pack' && (
                                  <span className="ml-1 text-zinc-500 dark:text-zinc-400">
                                    (+{addedBaseQty} {line.unit} @ {formatRupiah(baseUnitCost)}/{line.unit})
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={1}
                                  value={line.qty}
                                  onChange={(e) =>
                                    updateLine(line.productId, 'qty', Number(e.target.value))
                                  }
                                  className="w-16 rounded-lg border border-zinc-300 dark:border-zinc-700 px-2 py-1.5 text-right font-mono text-sm tabular-nums focus:border-brand-600 focus:outline-none"
                                />
                                {hasPack ? (
                                  <select
                                    value={line.buyMode}
                                    onChange={(e) =>
                                      toggleLineBuyMode(
                                        line.productId,
                                        e.target.value as 'base' | 'pack'
                                      )
                                    }
                                    className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-2 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 focus:border-brand-600 focus:outline-none"
                                  >
                                    <option value="pack">
                                      {line.packUnit} ({line.packConversion})
                                    </option>
                                    <option value="base">{line.unit}</option>
                                  </select>
                                ) : (
                                  <span className="text-xs text-zinc-500 dark:text-zinc-400">{line.unit}</span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right">
                              <input
                                type="number"
                                min={0}
                                value={line.unitCost}
                                onChange={(e) =>
                                  updateLine(line.productId, 'unitCost', Number(e.target.value))
                                }
                                className="w-28 rounded-lg border border-zinc-300 dark:border-zinc-700 px-2 py-1.5 text-right font-mono text-sm tabular-nums focus:border-brand-600 focus:outline-none"
                              />
                              <div className="mt-0.5 text-[10px] text-zinc-400 dark:text-zinc-500">
                                per {line.buyMode === 'pack' ? line.packUnit : line.unit}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                              {formatRupiah(line.qty * line.unitCost)}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => removeLine(line.productId)}
                                className="rounded-lg p-1.5 text-zinc-400 dark:text-zinc-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Footer Summary */}
              <div className="space-y-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-5 py-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Catatan Pembelian
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Misal: Pengiriman via ekspedisi / surat jalan #..."
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1 text-right text-sm">
                    <div className="flex justify-between text-xs text-zinc-600 dark:text-zinc-400">
                      <span>Subtotal (+{formatNumber(totalBaseUnitsIncoming)} satuan dasar)</span>
                      <span className="font-mono tabular-nums">{formatRupiah(subtotal)}</span>
                    </div>
                    {safeDiscount > 0 && (
                      <div className="flex justify-between text-xs text-brand-700 dark:text-brand-500">
                        <span>Diskon Faktur</span>
                        <span className="font-mono tabular-nums">-{formatRupiah(safeDiscount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-zinc-200/90 dark:border-zinc-800 pt-1.5 text-base font-bold text-zinc-900 dark:text-zinc-100">
                      <span>Total Pembelian</span>
                      <span className="font-mono tabular-nums text-brand-800 dark:text-brand-200">
                        {formatRupiah(grandTotal)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  {canSeeCost ? (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={updateCostPrice}
                        onChange={(e) => setUpdateCostPrice(e.target.checked)}
                        className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500"
                      />
                      Otomatis perbarui Harga Beli (HPP) di Data Barang
                    </label>
                  ) : (
                    <span />
                  )}

                  <button
                    type="submit"
                    disabled={saving || !canAdjustStock || lines.length === 0}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap hover:bg-brand-800 disabled:opacity-50"
                  >
                    <PackagePlus className="h-4 w-4" />
                    {saving ? 'Menyimpan...' : 'Simpan Pembelian & Tambah Stok'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: HISTORY & HUTANG DAGANG */}
      {activeTab === 'history' && (
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
          <div className="flex flex-col gap-3 border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Cari no. faktur, distributor, barang..."
                  className="w-full rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 py-2 pl-9 pr-3 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none"
                />
              </div>

              <select
                value={historyDistFilter}
                onChange={(e) => setHistoryDistFilter(e.target.value)}
                className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 focus:border-brand-600 focus:outline-none"
              >
                <option value="all">Semua Distributor</option>
                {distributors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select
                value={historyStatusFilter}
                onChange={(e) =>
                  setHistoryStatusFilter(e.target.value as 'all' | 'paid' | 'unpaid')
                }
                className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 focus:border-brand-600 focus:outline-none"
              >
                <option value="all">Semua Status Bayar</option>
                <option value="paid">Lunas</option>
                <option value="unpaid">Belum Lunas (Tempo)</option>
              </select>
            </div>

            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {filteredHistory.length} dari {purchases.length} faktur
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  <th className="px-5 py-3">No. Faktur &amp; Waktu</th>
                  <th className="px-4 py-3">Distributor</th>
                  <th className="px-4 py-3">Ringkasan Barang</th>
                  <th className="px-4 py-3">Pembayaran</th>
                  <th className="px-4 py-3 text-right">Total Faktur</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                      Belum ada riwayat faktur pembelian yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((po) => {
                    const isUnpaid = po.paymentStatus === 'unpaid';
                    const payMethod = po.paymentMethod || 'cash';
                    return (
                      <tr key={po.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                        <td className="px-5 py-3.5">
                          <div className="font-mono text-xs font-bold text-zinc-900 dark:text-zinc-100">
                            {po.invoiceNumber}
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {formatDateTime(po.createdAt)} · {po.actorName}
                            {po.branchName ? ` · ${po.branchName}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-medium text-zinc-900 dark:text-zinc-100">
                          {po.distributorName}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-zinc-600 dark:text-zinc-400">
                          {po.items
                            .slice(0, 2)
                            .map((i) => `${i.productName} (+${i.qty})`)
                            .join(', ')}
                          {po.items.length > 2 && ` +${po.items.length - 2} item lain`}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="text-xs text-zinc-700 dark:text-zinc-300">
                            {PAYMENT_METHOD_TEXT[payMethod]}
                          </div>
                          <div
                            className={`text-xs font-semibold ${
                              isUnpaid ? 'text-amber-600 dark:text-amber-400' : 'text-brand-700 dark:text-brand-500'
                            }`}
                          >
                            {isUnpaid
                              ? `Belum Lunas${po.dueDate ? ` · Tempo ${po.dueDate}` : ''}`
                              : 'Lunas'}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {formatRupiah(po.totalAmount)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isUnpaid && canAdjustStock && (
                              <button
                                type="button"
                                disabled={payingId === po.id}
                                onClick={() => handleMarkPaid(po.id)}
                                className="rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-brand-800 disabled:opacity-50"
                              >
                                {payingId === po.id ? '...' : 'Lunasi'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDetailPurchase(po)}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Detail
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                exportPurchaseInvoicePdf({
                                  store,
                                  operatorName,
                                  purchase: po,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-brand-700 dark:text-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/30"
                              title="Cetak Faktur PDF"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              PDF
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Purchase Detail Modal */}
      {detailPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Faktur Pembelian {detailPurchase.invoiceNumber}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {detailPurchase.distributorName} · {formatDateTime(detailPurchase.createdAt)} ·
                  Penerima: {detailPurchase.actorName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailPurchase(null)}
                className="rounded-lg p-1.5 text-zinc-400 dark:text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[65vh] space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Metode Bayar</span>
                  <div className="mt-0.5 font-semibold text-zinc-900 dark:text-zinc-100">
                    {PAYMENT_METHOD_TEXT[detailPurchase.paymentMethod || 'cash']}
                  </div>
                </div>
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Status</span>
                  <div
                    className={`mt-0.5 font-semibold ${
                      detailPurchase.paymentStatus === 'unpaid'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-brand-700 dark:text-brand-500'
                    }`}
                  >
                    {detailPurchase.paymentStatus === 'unpaid' ? 'Belum Lunas' : 'Lunas'}
                  </div>
                </div>
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Jatuh Tempo</span>
                  <div className="mt-0.5 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                    {detailPurchase.dueDate || '-'}
                  </div>
                </div>
                <div>
                  <span className="text-zinc-500 dark:text-zinc-400">Total Faktur</span>
                  <div className="mt-0.5 font-mono font-bold text-brand-800 dark:text-brand-200">
                    {formatRupiah(detailPurchase.totalAmount)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-zinc-200/90 dark:border-zinc-800">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-zinc-500 dark:text-zinc-400">
                      <th className="px-3 py-2.5">SKU</th>
                      <th className="px-3 py-2.5">Nama Barang</th>
                      <th className="px-3 py-2.5 text-right">Qty Masuk</th>
                      <th className="px-3 py-2.5 text-right">Harga Beli</th>
                      <th className="px-3 py-2.5 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {detailPurchase.items.map((item, i) => (
                      <tr key={`${item.productId}_${i}`}>
                        <td className="px-3 py-2.5 font-mono text-zinc-600 dark:text-zinc-400">{item.sku}</td>
                        <td className="px-3 py-2.5 font-medium text-zinc-900 dark:text-zinc-100">
                          {item.productName}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-brand-700 dark:text-brand-500">
                          +{formatNumber(item.qty)} {item.unit || 'pcs'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {formatRupiah(item.unitCost)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {formatRupiah(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {detailPurchase.notes && (
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  <strong>Catatan:</strong> {detailPurchase.notes}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              {detailPurchase.paymentStatus === 'unpaid' && canAdjustStock && (
                <button
                  type="button"
                  disabled={payingId === detailPurchase.id}
                  onClick={() => handleMarkPaid(detailPurchase.id)}
                  className="rounded-lg bg-brand-700 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                >
                  Tandai Lunas
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportPurchaseInvoicePdf({
                    store,
                    operatorName,
                    purchase: detailPurchase,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                <FileText className="h-3.5 w-3.5 text-brand-700 dark:text-brand-500" />
                Unduh Faktur PDF
              </button>
              <button
                type="button"
                onClick={() => setDetailPurchase(null)}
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
