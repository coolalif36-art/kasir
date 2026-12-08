import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  Distributor,
  DistributorReturnCondition,
  DistributorReturnRecord,
  DistributorReturnSettlement,
  Product,
  SalesRefundMethod,
  SalesReturnCondition,
  SalesReturnRecord,
  SalesReturnType,
  TransactionRecord,
  getProductBranchStock,
} from '../types/pos';
import { createDistributorReturnApi, createSalesReturnApi } from '../lib/apiClient';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';

interface ReturnsViewProps {
  activeBranch: BranchRecord;
  products: Product[];
  distributors: Distributor[];
  transactions: TransactionRecord[];
  salesReturns: SalesReturnRecord[];
  distributorReturns: DistributorReturnRecord[];
  canManageReturns: boolean;
  onRefreshState: () => Promise<void>;
}

const REFUND_METHOD_LABELS: Record<SalesRefundMethod, string> = {
  cash: 'Refund Tunai (Laci Kas)',
  qris: 'Refund QRIS / E-Wallet',
  transfer: 'Transfer Bank',
  store_credit: 'Voucher / Saldo Belanja',
};

const DIST_CONDITION_LABELS: Record<DistributorReturnCondition, string> = {
  damaged: 'Rusak / Cacat Cetak',
  expired: 'Kedaluwarsa / Kering',
  wrong_item: 'Salah Kirim',
  overstock: 'Kelebihan Stok / Konsinyasi',
};

const DIST_SETTLEMENT_LABELS: Record<DistributorReturnSettlement, string> = {
  credit_note: 'Potong Tagihan (Credit Note)',
  cash_refund: 'Refund Tunai / Transfer',
  replacement: 'Tukar Barang Baru',
};

export const ReturnsView: React.FC<ReturnsViewProps> = ({
  activeBranch,
  products,
  distributors,
  transactions,
  salesReturns,
  distributorReturns,
  canManageReturns,
  onRefreshState,
}) => {
  const [subTab, setSubTab] = useState<'sales' | 'distributor'>('sales');
  const [notice, setNotice] = useState<string | null>(null);

  // Sales return modal
  const [salesModalOpen, setSalesModalOpen] = useState(false);
  const [txSearch, setTxSearch] = useState('');
  const [selectedTxId, setSelectedTxId] = useState('');
  const [returnType, setReturnType] = useState<SalesReturnType>('refund');
  const [refundMethod, setRefundMethod] = useState<SalesRefundMethod>('cash');
  const [returnDraft, setReturnDraft] = useState<
    Record<string, { qty: number; condition: SalesReturnCondition }>
  >({});
  const [exchangeSearch, setExchangeSearch] = useState('');
  const [exchangeDraft, setExchangeDraft] = useState<Array<{ product: Product; qty: number }>>([]);
  const [salesReason, setSalesReason] = useState('');
  const [savingSales, setSavingSales] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);

  // Distributor return modal
  const [distModalOpen, setDistModalOpen] = useState(false);
  const [distId, setDistId] = useState('');
  const [distInvoice, setDistInvoice] = useState('');
  const [distSettlement, setDistSettlement] = useState<DistributorReturnSettlement>('credit_note');
  const [distNotes, setDistNotes] = useState('');
  const [distProdSearch, setDistProdSearch] = useState('');
  const [distItems, setDistItems] = useState<
    Array<{ product: Product; qty: number; unitCost: number; condition: DistributorReturnCondition }>
  >([]);
  const [savingDist, setSavingDist] = useState(false);
  const [distError, setDistError] = useState<string | null>(null);

  const completedTransactions = useMemo(
    () =>
      transactions.filter(
        (t) => t.status === 'completed' && (t.branchId || 'br_pusat') === activeBranch.id
      ),
    [transactions, activeBranch.id]
  );

  const filteredTxChoices = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return completedTransactions
      .filter(
        (t) =>
          !q ||
          t.invoiceNumber.toLowerCase().includes(q) ||
          t.memberName.toLowerCase().includes(q) ||
          t.itemsSummary.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [completedTransactions, txSearch]);

  const selectedTx = useMemo(
    () => completedTransactions.find((t) => t.id === selectedTxId) || null,
    [completedTransactions, selectedTxId]
  );

  // Already returned qty map for selectedTx
  const alreadyReturnedMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!selectedTx) return map;
    for (const r of salesReturns) {
      if (r.transactionId !== selectedTx.id) continue;
      for (const it of r.items) {
        map.set(it.productId, (map.get(it.productId) || 0) + it.qty);
      }
    }
    return map;
  }, [selectedTx, salesReturns]);

  const exchangeSuggestions = useMemo(() => {
    const q = exchangeSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [products, exchangeSearch]);

  const distProductSuggestions = useMemo(() => {
    const q = distProdSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [products, distProdSearch]);

  const salesPreview = useMemo(() => {
    if (!selectedTx) return { returnTotal: 0, exchangeTotal: 0, netRefund: 0 };
    let returnTotal = 0;
    for (const item of selectedTx.items) {
      const entry = returnDraft[item.productId];
      if (entry && entry.qty > 0) {
        returnTotal += item.unitPrice * entry.qty;
      }
    }
    const exchangeTotal =
      returnType === 'exchange'
        ? exchangeDraft.reduce((s, e) => s + e.product.priceRetail * e.qty, 0)
        : 0;
    return { returnTotal, exchangeTotal, netRefund: returnTotal - exchangeTotal };
  }, [selectedTx, returnDraft, returnType, exchangeDraft]);

  const openSalesReturnModal = () => {
    setSalesModalOpen(true);
    setSelectedTxId('');
    setTxSearch('');
    setReturnType('refund');
    setRefundMethod('cash');
    setReturnDraft({});
    setExchangeDraft([]);
    setExchangeSearch('');
    setSalesReason('');
    setSalesError(null);
  };

  const handleSelectTx = (tx: TransactionRecord) => {
    setSelectedTxId(tx.id);
    setReturnDraft({});
    setSalesError(null);
  };

  const handleSubmitSalesReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTx) return;
    const items = Object.entries(returnDraft)
      .filter(([, v]) => v.qty > 0)
      .map(([productId, v]) => ({
        productId,
        qty: v.qty,
        condition: v.condition,
      }));
    if (items.length === 0) {
      setSalesError('Pilih minimal 1 barang dengan jumlah retur > 0.');
      return;
    }
    setSavingSales(true);
    setSalesError(null);
    try {
      const res = await createSalesReturnApi({
        transactionId: selectedTx.id,
        returnType,
        refundMethod,
        items,
        exchangeItems:
          returnType === 'exchange'
            ? exchangeDraft.map((ex) => ({ productId: ex.product.id, qty: ex.qty }))
            : undefined,
        reason: salesReason.trim() || (returnType === 'exchange' ? 'Tukar barang' : 'Retur pelanggan'),
      });
      await onRefreshState();
      setSalesModalOpen(false);
      setNotice(`Retur ${res.salesReturn.returnNumber} berhasil diproses.`);
    } catch (err) {
      setSalesError(err instanceof Error ? err.message : 'Gagal memproses retur penjualan.');
    } finally {
      setSavingSales(false);
    }
  };

  const openDistReturnModal = () => {
    setDistModalOpen(true);
    setDistId(distributors[0]?.id || '');
    setDistInvoice('');
    setDistSettlement('credit_note');
    setDistNotes('');
    setDistProdSearch('');
    setDistItems([]);
    setDistError(null);
  };

  const handleAddDistProduct = (prod: Product) => {
    const avail = getProductBranchStock(prod, activeBranch.id);
    if (avail <= 0) {
      setDistError(`Stok "${prod.name}" di ${activeBranch.name} sedang 0.`);
      return;
    }
    setDistItems((prev) => {
      if (prev.some((i) => i.product.id === prod.id)) return prev;
      return [
        ...prev,
        {
          product: prod,
          qty: 1,
          unitCost: prod.costPrice || prod.priceWholesale || prod.priceRetail,
          condition: 'damaged',
        },
      ];
    });
    setDistProdSearch('');
    setDistError(null);
  };

  const handleSubmitDistReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!distId || distItems.length === 0) {
      setDistError('Pilih distributor dan minimal 1 barang yang diretur.');
      return;
    }
    setSavingDist(true);
    setDistError(null);
    try {
      const res = await createDistributorReturnApi({
        branchId: activeBranch.id,
        distributorId: distId,
        purchaseInvoice: distInvoice.trim(),
        settlement: distSettlement,
        notes: distNotes.trim(),
        items: distItems.map((it) => ({
          productId: it.product.id,
          qty: it.qty,
          unitCost: it.unitCost,
          condition: it.condition,
        })),
      });
      await onRefreshState();
      setDistModalOpen(false);
      setNotice(`Retur distributor ${res.distributorReturn.returnNumber} berhasil dicatat.`);
    } catch (err) {
      setDistError(err instanceof Error ? err.message : 'Gagal mencatat retur distributor.');
    } finally {
      setSavingDist(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Retur &amp; Tukar Barang
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Cabang aktif: {activeBranch.name} · Retur sebagian/tukar buku pelanggan &amp; retur barang cacat ke distributor
          </p>
        </div>

        {canManageReturns && (
          <div className="flex items-center gap-2">
            {subTab === 'sales' ? (
              <button
                type="button"
                onClick={openSalesReturnModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                Proses Retur / Tukar Pelanggan
              </button>
            ) : (
              <button
                type="button"
                onClick={openDistReturnModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                Buat Retur ke Distributor
              </button>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} aria-label="Tutup">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="inline-flex rounded-xl border border-zinc-200 bg-zinc-100 p-1 dark:border-zinc-800 dark:bg-zinc-900">
        <button
          type="button"
          onClick={() => setSubTab('sales')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            subTab === 'sales'
              ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
              : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
          }`}
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
          Retur &amp; Tukar Penjualan ({salesReturns.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('distributor')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            subTab === 'distributor'
              ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
              : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
          }`}
        >
          <Truck className="h-3.5 w-3.5" />
          Retur ke Distributor ({distributorReturns.length})
        </button>
      </div>

      {/* Tab 1: Sales Returns History */}
      {subTab === 'sales' && (
        <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
          <div className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <RotateCcw className="h-4 w-4 text-zinc-500" />
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Riwayat Retur &amp; Tukar Barang Pelanggan
            </h2>
          </div>

          {salesReturns.length === 0 ? (
            <div className="p-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Belum ada retur atau penukaran barang pelanggan.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold">No Retur &amp; Nota Asal</th>
                    <th className="px-4 py-3 font-semibold">Jenis &amp; Pelanggan</th>
                    <th className="px-4 py-3 font-semibold">Item Diretur</th>
                    <th className="px-4 py-3 font-semibold">Alasan &amp; Petugas</th>
                    <th className="px-4 py-3 text-right font-semibold">Nilai / Selisih</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {salesReturns.map((r) => (
                    <tr key={r.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {r.returnNumber}
                        </div>
                        <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          Nota: {r.invoiceNumber} · {formatDateTime(r.createdAt)}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {r.returnType === 'exchange' ? 'Tukar Barang' : 'Refund Retur'}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {r.memberName} · {r.branchName}
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        {r.items.map((it) => (
                          <div key={it.productId} className="text-zinc-800 dark:text-zinc-200">
                            {it.productName} ({it.qty} {it.unit}) —{' '}
                            <span
                              className={
                                it.condition === 'good'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }
                            >
                              {it.condition === 'good' ? 'Layak (Masuk Stok)' : 'Rusak'}
                            </span>
                          </div>
                        ))}
                        {r.exchangeItems.length > 0 && (
                          <div className="mt-1 text-[11px] text-brand-700 dark:text-brand-400">
                            Ditukar: {r.exchangeItems.map((e) => `${e.productName} (${e.qty})`).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-zinc-800 dark:text-zinc-200">{r.reason}</div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {r.actorName} · {REFUND_METHOD_LABELS[r.refundMethod]}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {r.netRefund >= 0 ? (
                          <span className="text-rose-600 dark:text-rose-400">
                            Refund {formatRupiah(r.netRefund)}
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            Tambah Bayar {formatRupiah(Math.abs(r.netRefund))}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Distributor Returns History */}
      {subTab === 'distributor' && (
        <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
          <div className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <Truck className="h-4 w-4 text-zinc-500" />
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Riwayat Retur Barang ke Distributor
            </h2>
          </div>

          {distributorReturns.length === 0 ? (
            <div className="p-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Belum ada catatan retur barang ke distributor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold">No Retur &amp; Waktu</th>
                    <th className="px-4 py-3 font-semibold">Distributor &amp; Cabang</th>
                    <th className="px-4 py-3 font-semibold">Item Diretur</th>
                    <th className="px-4 py-3 font-semibold">Penyelesaian</th>
                    <th className="px-4 py-3 text-right font-semibold">Total Nilai</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {distributorReturns.map((dr) => (
                    <tr key={dr.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {dr.returnNumber}
                        </div>
                        <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(dr.createdAt)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {dr.distributorName}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {dr.branchName}
                          {dr.purchaseInvoice ? ` · Ref PO: ${dr.purchaseInvoice}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        {dr.items.map((it) => (
                          <div key={it.productId} className="text-zinc-800 dark:text-zinc-200">
                            {it.productName} ({it.qty} {it.unit}) · {DIST_CONDITION_LABELS[it.condition]}
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-zinc-800 dark:text-zinc-200">
                          {DIST_SETTLEMENT_LABELS[dr.settlement]}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Oleh {dr.actorName}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                        {formatRupiah(dr.totalAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal: Sales Return / Exchange */}
      {salesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitSalesReturn}
            className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620]"
          >
            <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Proses Retur / Tukar Barang Pelanggan
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Cabang {activeBranch.name} · Pilih nota asal, item yang dikembalikan, dan kondisi barang
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSalesModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {salesError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {salesError}
                </div>
              )}

              {/* Step 1: Pick Invoice */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  1. Pilih Nota Penjualan Asal
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={txSearch}
                    onChange={(e) => setTxSearch(e.target.value)}
                    placeholder="Cari nomor nota atau nama pelanggan..."
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-8 pr-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <select
                  value={selectedTxId}
                  onChange={(e) => {
                    const found = completedTransactions.find((t) => t.id === e.target.value);
                    if (found) handleSelectTx(found);
                  }}
                  required
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  <option value="">-- Pilih Nota Penjualan ({filteredTxChoices.length}) --</option>
                  {filteredTxChoices.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.invoiceNumber} · {t.memberName} · {formatRupiah(t.grandTotal)} ({formatDateTime(t.createdAt)})
                    </option>
                  ))}
                </select>
              </div>

              {selectedTx && (
                <>
                  {/* Step 2: Select Return Items */}
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      2. Tentukan Jumlah &amp; Kondisi Barang yang Diretur
                    </label>
                    <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Barang</th>
                            <th className="px-3 py-2 text-right font-semibold">Bisa Diretur</th>
                            <th className="px-3 py-2 text-center font-semibold">Qty Retur</th>
                            <th className="px-3 py-2 font-semibold">Kondisi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {selectedTx.items.map((item) => {
                            const prev = alreadyReturnedMap.get(item.productId) || 0;
                            const maxRet = Math.max(0, item.qty - prev);
                            const draft = returnDraft[item.productId] || { qty: 0, condition: 'good' as SalesReturnCondition };
                            return (
                              <tr key={item.productId}>
                                <td className="px-3 py-2">
                                  <div className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {item.productName}
                                  </div>
                                  <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                    {formatRupiah(item.unitPrice)}/{item.unit}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                                  {maxRet} / {item.qty}
                                </td>
                                <td className="px-3 py-2 text-center">
                                  <input
                                    type="number"
                                    min={0}
                                    max={maxRet}
                                    disabled={maxRet === 0}
                                    value={draft.qty}
                                    onChange={(e) => {
                                      const val = Math.min(maxRet, Math.max(0, Math.round(Number(e.target.value) || 0)));
                                      setReturnDraft((p) => ({
                                        ...p,
                                        [item.productId]: { ...draft, qty: val },
                                      }));
                                    }}
                                    className="w-16 rounded-lg border border-zinc-200 bg-zinc-50 py-1 text-center font-mono text-xs font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <select
                                    value={draft.condition}
                                    onChange={(e) =>
                                      setReturnDraft((p) => ({
                                        ...p,
                                        [item.productId]: {
                                          ...draft,
                                          condition: e.target.value as SalesReturnCondition,
                                        },
                                      }))
                                    }
                                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                                  >
                                    <option value="good">Layak Jual (Restok)</option>
                                    <option value="damaged">Rusak / Cacat (Tidak Restok)</option>
                                  </select>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Step 3: Refund or Exchange */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Jenis Penyelesaian
                      </label>
                      <div className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-700 dark:bg-zinc-900">
                        <button
                          type="button"
                          onClick={() => setReturnType('refund')}
                          className={`rounded-lg py-1.5 text-xs font-semibold ${
                            returnType === 'refund'
                              ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                              : 'text-zinc-500'
                          }`}
                        >
                          Refund Uang
                        </button>
                        <button
                          type="button"
                          onClick={() => setReturnType('exchange')}
                          className={`rounded-lg py-1.5 text-xs font-semibold ${
                            returnType === 'exchange'
                              ? 'bg-brand-600 text-white'
                              : 'text-zinc-500'
                          }`}
                        >
                          Tukar Barang
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Metode Refund / Selisih
                      </label>
                      <select
                        value={refundMethod}
                        onChange={(e) => setRefundMethod(e.target.value as SalesRefundMethod)}
                        className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      >
                        {(Object.keys(REFUND_METHOD_LABELS) as SalesRefundMethod[]).map((k) => (
                          <option key={k} value={k}>
                            {REFUND_METHOD_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {returnType === 'exchange' && (
                    <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/40">
                      <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        Pilih Barang Pengganti
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={exchangeSearch}
                          onChange={(e) => setExchangeSearch(e.target.value)}
                          placeholder="Cari buku / ATK pengganti..."
                          className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                        {exchangeSuggestions.length > 0 && (
                          <div className="absolute z-20 mt-1 w-full rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                            {exchangeSuggestions.map((prod) => (
                              <button
                                key={prod.id}
                                type="button"
                                onClick={() => {
                                  setExchangeDraft((prev) => {
                                    const ex = prev.find((i) => i.product.id === prod.id);
                                    if (ex) {
                                      return prev.map((i) =>
                                        i.product.id === prod.id ? { ...i, qty: i.qty + 1 } : i
                                      );
                                    }
                                    return [...prev, { product: prod, qty: 1 }];
                                  });
                                  setExchangeSearch('');
                                }}
                                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800"
                              >
                                <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                  {prod.name} (Stok: {getProductBranchStock(prod, activeBranch.id)})
                                </span>
                                <span className="font-mono font-semibold text-brand-700 dark:text-brand-400">
                                  {formatRupiah(prod.priceRetail)}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {exchangeDraft.length > 0 && (
                        <div className="space-y-1.5">
                          {exchangeDraft.map((ex) => (
                            <div
                              key={ex.product.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-[#121620]"
                            >
                              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                {ex.product.name} ({formatRupiah(ex.product.priceRetail)})
                              </span>
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  min={1}
                                  max={Math.max(1, getProductBranchStock(ex.product, activeBranch.id))}
                                  value={ex.qty}
                                  onChange={(e) => {
                                    const q = Math.max(1, Math.round(Number(e.target.value) || 1));
                                    setExchangeDraft((prev) =>
                                      prev.map((i) =>
                                        i.product.id === ex.product.id ? { ...i, qty: q } : i
                                      )
                                    );
                                  }}
                                  className="w-14 rounded-lg border border-zinc-200 bg-zinc-50 py-1 text-center font-mono text-xs dark:border-zinc-700 dark:bg-zinc-900"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExchangeDraft((prev) =>
                                      prev.filter((i) => i.product.id !== ex.product.id)
                                    )
                                  }
                                  className="text-zinc-400 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Alasan Retur / Penukaran
                    </label>
                    <input
                      type="text"
                      value={salesReason}
                      onChange={(e) => setSalesReason(e.target.value)}
                      placeholder="Contoh: Salah beli kelas buku paket / halaman sobek"
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                  </div>

                  {/* Preview Summary */}
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 text-xs space-y-1 dark:border-zinc-800 dark:bg-zinc-900/60">
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Total Barang Diretur</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatRupiah(salesPreview.returnTotal)}
                      </span>
                    </div>
                    {returnType === 'exchange' && (
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Total Barang Pengganti</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatRupiah(salesPreview.exchangeTotal)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-zinc-200 pt-1.5 font-bold dark:border-zinc-700">
                      <span>
                        {salesPreview.netRefund >= 0
                          ? 'Uang Dikembalikan ke Pelanggan'
                          : 'Pelanggan Tambah Bayar'}
                      </span>
                      <span className="font-mono tabular-nums text-brand-700 dark:text-brand-400">
                        {formatRupiah(Math.abs(salesPreview.netRefund))}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setSalesModalOpen(false)}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingSales || !selectedTx}
                className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {savingSales ? 'Memproses...' : 'Simpan Retur'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Distributor Return */}
      {distModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitDistReturn}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620]"
          >
            <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Retur Barang ke Distributor / Penerbit
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Stok di cabang {activeBranch.name} akan otomatis dikurangi saat retur disimpan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDistModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {distError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {distError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Distributor Tujuan
                  </label>
                  <select
                    value={distId}
                    onChange={(e) => setDistId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    <option value="">-- Pilih Distributor --</option>
                    {distributors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Penyelesaian Retur
                  </label>
                  <select
                    value={distSettlement}
                    onChange={(e) => setDistSettlement(e.target.value as DistributorReturnSettlement)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {(Object.keys(DIST_SETTLEMENT_LABELS) as DistributorReturnSettlement[]).map(
                      (k) => (
                        <option key={k} value={k}>
                          {DIST_SETTLEMENT_LABELS[k]}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div className="relative">
                <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Tambah Barang yang Diretur
                </label>
                <input
                  type="text"
                  value={distProdSearch}
                  onChange={(e) => setDistProdSearch(e.target.value)}
                  placeholder="Cari nama barang, SKU, atau barcode..."
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                {distProductSuggestions.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                    {distProductSuggestions.map((prod) => (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => handleAddDistProduct(prod)}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800"
                      >
                        <span className="font-medium text-zinc-900 dark:text-zinc-100">
                          {prod.name} ({prod.sku})
                        </span>
                        <span className="font-mono text-zinc-500">
                          Stok: {formatNumber(getProductBranchStock(prod, activeBranch.id))} {prod.unit}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {distItems.length > 0 && (
                <div className="space-y-2">
                  {distItems.map((it) => {
                    const maxStock = getProductBranchStock(it.product, activeBranch.id);
                    return (
                      <div
                        key={it.product.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/40"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {it.product.name}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-500">
                            Maks {maxStock} {it.product.unit} · {formatRupiah(it.unitCost)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            value={it.condition}
                            onChange={(e) =>
                              setDistItems((prev) =>
                                prev.map((row) =>
                                  row.product.id === it.product.id
                                    ? {
                                        ...row,
                                        condition: e.target.value as DistributorReturnCondition,
                                      }
                                    : row
                                )
                              )
                            }
                            className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                          >
                            {(Object.keys(DIST_CONDITION_LABELS) as DistributorReturnCondition[]).map(
                              (c) => (
                                <option key={c} value={c}>
                                  {DIST_CONDITION_LABELS[c]}
                                </option>
                              )
                            )}
                          </select>
                          <input
                            type="number"
                            min={1}
                            max={Math.max(1, maxStock)}
                            value={it.qty}
                            onChange={(e) => {
                              const q = Math.min(maxStock, Math.max(1, Math.round(Number(e.target.value) || 1)));
                              setDistItems((prev) =>
                                prev.map((row) =>
                                  row.product.id === it.product.id ? { ...row, qty: q } : row
                                )
                              );
                            }}
                            className="w-16 rounded-lg border border-zinc-200 bg-white py-1 text-center font-mono text-xs dark:border-zinc-700 dark:bg-zinc-900"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setDistItems((prev) =>
                                prev.filter((row) => row.product.id !== it.product.id)
                              )
                            }
                            className="text-zinc-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    No. Faktur Pembelian (Opsional)
                  </label>
                  <input
                    type="text"
                    value={distInvoice}
                    onChange={(e) => setDistInvoice(e.target.value)}
                    placeholder="Contoh: PO-2026-001"
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Catatan
                  </label>
                  <input
                    type="text"
                    value={distNotes}
                    onChange={(e) => setDistNotes(e.target.value)}
                    placeholder="Keterangan pengiriman retur..."
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setDistModalOpen(false)}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingDist || distItems.length === 0}
                className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {savingDist ? 'Menyimpan...' : 'Catat Retur Distributor'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
