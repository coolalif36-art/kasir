import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  Distributor,
  Product,
  PurchasePaymentMethod,
} from '../types/pos';
import { formatNumber, formatRupiah } from '../lib/pricing';
import {
  BulkImportPurchaseInvoiceInput,
  bulkImportDistributorPurchasesApi,
} from '../lib/apiClient';
import {
  ParsedPurchaseExcelResult,
  ParsedPurchaseInvoiceGroup,
  ParsedPurchaseItemRow,
  downloadPurchaseExcelTemplate,
  parsePurchaseExcelFile,
} from '../lib/purchaseExcel';

interface PurchaseExcelImportModalProps {
  activeBranch: BranchRecord;
  products: Product[];
  distributors: Distributor[];
  canSeeCost: boolean;
  onClose: () => void;
  onCompleted: (summaryMessage: string) => Promise<void>;
}

interface EditableInvoiceDraft extends ParsedPurchaseInvoiceGroup {
  selected: boolean;
}

const PAYMENT_LABELS: Record<PurchasePaymentMethod, string> = {
  cash: 'Tunai / COD',
  transfer: 'Transfer Bank',
  credit: 'Tempo / Hutang',
};

export const PurchaseExcelImportModal: React.FC<PurchaseExcelImportModalProps> = ({
  activeBranch,
  products,
  distributors,
  canSeeCost,
  onClose,
  onCompleted,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parsedResult, setParsedResult] = useState<ParsedPurchaseExcelResult | null>(null);
  const [drafts, setDrafts] = useState<EditableInvoiceDraft[]>([]);
  const [updateCostPrice, setUpdateCostPrice] = useState(true);
  const [fallbackDistributorId, setFallbackDistributorId] = useState<string>(
    distributors.find((d) => d.active)?.id || ''
  );

  const activeProducts = useMemo(
    () =>
      products
        .filter((p) => p.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [products]
  );

  const activeDistributors = useMemo(
    () =>
      distributors
        .filter((d) => d.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [distributors]
  );

  const handleDownloadTemplate = async () => {
    setDownloadingTpl(true);
    setErrorMsg(null);
    try {
      await downloadPurchaseExcelTemplate(products, distributors);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membuat file template Excel.'
      );
    } finally {
      setDownloadingTpl(false);
    }
  };

  const handleFileChange = async (file: File | undefined | null) => {
    if (!file) return;
    setParsing(true);
    setErrorMsg(null);
    try {
      const res = await parsePurchaseExcelFile(file, products, distributors);
      setParsedResult(res);
      setDrafts(
        res.groups.map((g) => ({
          ...g,
          selected: g.matchedCount > 0,
        }))
      );
    } catch (err) {
      setParsedResult(null);
      setDrafts([]);
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV pembelian.'
      );
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const recalcDraft = (d: EditableInvoiceDraft): EditableInvoiceDraft => {
    const matchedCount = d.items.filter((it) => Boolean(it.matchedProductId)).length;
    const unmatchedCount = d.items.length - matchedCount;
    const subtotal = d.items.reduce(
      (sum, it) => sum + (it.matchedProductId ? it.lineTotal : 0),
      0
    );
    const safeDisc = Math.min(subtotal, Math.max(0, d.discountAmount));
    return {
      ...d,
      matchedCount,
      unmatchedCount,
      subtotal,
      discountAmount: safeDisc,
      totalAmount: Math.max(0, subtotal - safeDisc),
    };
  };

  const linkRowToProduct = (groupKey: string, itemId: string, productId: string) => {
    const prod = activeProducts.find((p) => p.id === productId);
    if (!prod) return;
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.key !== groupKey) return d;
        const nextItems: ParsedPurchaseItemRow[] = d.items.map((it) => {
          if (it.id !== itemId) return it;
          const hasPack = Boolean(prod.packUnit && (prod.packConversion || 1) > 1);
          const usePack =
            hasPack &&
            it.rawUnit.trim().toUpperCase() === (prod.packUnit || '').trim().toUpperCase();
          const conv = usePack ? prod.packConversion || 1 : 1;
          const baseQty = Math.max(1, it.rawQty) * conv;
          const baseUnitCost =
            it.rawUnitCost > 0
              ? Math.round(it.rawUnitCost / conv)
              : prod.costPrice || 0;
          return {
            ...it,
            matchedProductId: prod.id,
            matchedProductName: prod.name,
            matchedSku: prod.sku,
            matchedUnit: prod.unit,
            usedPackConversion: conv,
            baseQty,
            baseUnitCost,
            lineTotal: Math.round(baseQty * baseUnitCost),
            warning: undefined,
          };
        });
        const updated = recalcDraft({ ...d, items: nextItems });
        if (updated.matchedCount > 0 && !updated.selected) {
          updated.selected = true;
        }
        return updated;
      })
    );
  };

  const removeRowFromGroup = (groupKey: string, itemId: string) => {
    setDrafts((prev) =>
      prev
        .map((d) => {
          if (d.key !== groupKey) return d;
          return recalcDraft({ ...d, items: d.items.filter((it) => it.id !== itemId) });
        })
        .filter((d) => d.items.length > 0)
    );
  };

  const updateGroupDistributor = (groupKey: string, distributorId: string) => {
    const dist = activeDistributors.find((d) => d.id === distributorId);
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === groupKey
          ? {
              ...d,
              matchedDistributorId: dist?.id,
              matchedDistributorName: dist?.name,
            }
          : d
      )
    );
  };

  const updateGroupPaymentMethod = (groupKey: string, nextMethod: PurchasePaymentMethod) => {
    setDrafts((prev) =>
      prev.map((d) => (d.key === groupKey ? { ...d, paymentMethod: nextMethod } : d))
    );
  };

  const toggleGroupSelected = (groupKey: string) => {
    setDrafts((prev) =>
      prev.map((d) => (d.key === groupKey ? { ...d, selected: !d.selected } : d))
    );
  };

  const selectedSummary = useMemo(() => {
    let invoiceCount = 0;
    let itemCount = 0;
    let baseUnits = 0;
    let totalAmount = 0;
    let unmatchedInSelected = 0;
    let missingDistributor = 0;

    for (const d of drafts) {
      if (!d.selected) continue;
      if (d.matchedCount === 0) continue;
      invoiceCount += 1;
      itemCount += d.matchedCount;
      unmatchedInSelected += d.unmatchedCount;
      totalAmount += d.totalAmount;
      for (const it of d.items) {
        if (it.matchedProductId) baseUnits += it.baseQty;
      }
      if (!d.matchedDistributorId && !d.rawDistributor.trim() && !fallbackDistributorId) {
        missingDistributor += 1;
      }
    }

    return {
      invoiceCount,
      itemCount,
      baseUnits,
      totalAmount,
      unmatchedInSelected,
      missingDistributor,
    };
  }, [drafts, fallbackDistributorId]);

  const handleConfirmImport = async () => {
    const targets = drafts.filter((d) => d.selected && d.matchedCount > 0);
    if (targets.length === 0) {
      setErrorMsg('Pilih minimal 1 faktur pembelian yang memiliki barang cocok dengan Master Data.');
      return;
    }

    const payload: BulkImportPurchaseInvoiceInput[] = [];
    for (const d of targets) {
      const distId = d.matchedDistributorId || (!d.rawDistributor.trim() ? fallbackDistributorId : undefined);
      const distName = !distId ? d.rawDistributor.trim() : undefined;
      if (!distId && !distName) {
        setErrorMsg(
          `Faktur ${d.invoiceNumber} belum memiliki Distributor. Pilih Distributor terlebih dahulu.`
        );
        return;
      }

      payload.push({
        branchId: activeBranch.id,
        distributorId: distId,
        distributorName: distName,
        invoiceNumber: d.invoiceNumber,
        purchaseDate: d.purchaseDate,
        paymentMethod: d.paymentMethod,
        dueDate: d.dueDate,
        discountAmount: d.discountAmount,
        notes: d.notes,
        updateCostPrice: canSeeCost && updateCostPrice,
        items: d.items
          .filter((it) => Boolean(it.matchedProductId))
          .map((it) => ({
            productId: it.matchedProductId as string,
            qty: it.baseQty,
            unitCost: it.baseUnitCost,
          })),
      });
    }

    setImporting(true);
    setErrorMsg(null);
    try {
      const res = await bulkImportDistributorPurchasesApi(payload);
      const extraDist =
        res.createdDistributors > 0
          ? ` (${res.createdDistributors} distributor baru otomatis dibuat)`
          : '';
      await onCompleted(
        `Berhasil mengimpor ${formatNumber(res.createdCount)} faktur pembelian (${formatNumber(res.totalItemsCount)} item, +${formatNumber(res.totalBaseUnits)} unit masuk stok ${activeBranch.name})${extraDist}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengimpor data pembelian dari Excel.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-5xl rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-brand-700 dark:text-brand-400" />
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                Import Pembelian Barang dari Excel / CSV
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Stok barang otomatis masuk ke cabang <strong>{activeBranch.name}</strong> &amp; tercatat di Mutasi Stok.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={downloadingTpl}
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 px-3 py-1.5 text-xs font-semibold text-brand-800 dark:text-brand-200 hover:bg-brand-100 dark:hover:bg-brand-900/50 cursor-pointer disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {downloadingTpl ? 'Menyiapkan...' : 'Download Template Excel (.xlsx)'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Upload Dropzone */}
          <div className="rounded-xl border-2 border-dashed border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/40 p-5 text-center">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleFileChange(e.target.files?.[0])}
            />
            <div className="flex flex-col items-center gap-2">
              <Upload className="h-7 w-7 text-brand-700 dark:text-brand-400" />
              <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {parsedResult
                  ? `File dimuat: ${parsedResult.fileName} (${formatNumber(parsedResult.totalRows)} baris → ${formatNumber(drafts.length)} faktur)`
                  : 'Pilih file Excel (.xlsx / .xls) atau CSV daftar pembelian'}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-xl">
                Template sudah dilengkapi sheet <strong>Daftar_Barang_Master</strong> &amp; <strong>Daftar_Distributor</strong> sebagai referensi SKU/Nama Barang agar langsung cocok otomatis. Baris dengan No. Faktur sama otomatis digabung menjadi 1 faktur.
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {parsing
                    ? 'Membaca File...'
                    : parsedResult
                      ? 'Ganti File Excel / CSV'
                      : 'Pilih File Excel / CSV'}
                </button>
              </div>
            </div>
          </div>

          {/* Parsed Preview */}
          {parsedResult && drafts.length > 0 && (
            <div className="space-y-4">
              {/* Global Import Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-brand-800 dark:text-brand-300">
                    <Building2 className="h-3.5 w-3.5" />
                    Cabang: {activeBranch.name}
                  </span>
                  <span className="text-zinc-300 dark:text-zinc-700">|</span>
                  <label className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                    <span>Distributor Default (jika kolom kosong):</span>
                    <select
                      value={fallbackDistributorId}
                      onChange={(e) => setFallbackDistributorId(e.target.value)}
                      className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs"
                    >
                      <option value="">-- Pilih Default --</option>
                      {activeDistributors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {canSeeCost && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-zinc-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={updateCostPrice}
                      onChange={(e) => setUpdateCostPrice(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-zinc-300 text-brand-700"
                    />
                    Perbarui HPP Data Barang
                  </label>
                )}
              </div>

              {/* Invoice Group Cards */}
              {drafts.map((grp) => (
                <div
                  key={grp.key}
                  className={`rounded-xl border overflow-hidden transition-colors ${
                    grp.selected
                      ? 'border-brand-300 dark:border-brand-800 bg-white dark:bg-[#121620]'
                      : 'border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 opacity-75'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 dark:border-zinc-800 px-4 py-3 bg-zinc-50/70 dark:bg-zinc-900/50">
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={grp.selected}
                        onChange={() => toggleGroupSelected(grp.key)}
                        className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-brand-700 cursor-pointer"
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-zinc-900 dark:text-zinc-100">
                            {grp.invoiceNumber}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-500">
                            {grp.purchaseDate}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            {grp.matchedCount} cocok
                          </span>
                          {grp.unmatchedCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              {grp.unmatchedCount} perlu dipetakan
                            </span>
                          )}
                        </div>
                        {grp.notes && (
                          <p className="text-[11px] text-zinc-500 mt-0.5">{grp.notes}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <select
                        value={grp.matchedDistributorId || ''}
                        onChange={(e) => updateGroupDistributor(grp.key, e.target.value)}
                        className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1 text-xs text-zinc-800 dark:text-zinc-200"
                      >
                        <option value="">
                          {grp.rawDistributor
                            ? `Buat Otomatis: ${grp.rawDistributor}`
                            : '-- Pakai Distributor Default --'}
                        </option>
                        {activeDistributors.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.code})
                          </option>
                        ))}
                      </select>

                      <select
                        value={grp.paymentMethod}
                        onChange={(e) =>
                          updateGroupPaymentMethod(
                            grp.key,
                            e.target.value as PurchasePaymentMethod
                          )
                        }
                        className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1 text-xs text-zinc-800 dark:text-zinc-200"
                      >
                        {(['cash', 'transfer', 'credit'] as PurchasePaymentMethod[]).map((m) => (
                          <option key={m} value={m}>
                            {PAYMENT_LABELS[m]}
                          </option>
                        ))}
                      </select>

                      <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100 pl-1">
                        {formatRupiah(grp.totalAmount)}
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-zinc-100 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400">
                          <th className="px-4 py-2">Baris</th>
                          <th className="px-3 py-2">Barang (Master Data)</th>
                          <th className="px-3 py-2 text-right">Qty Masuk</th>
                          <th className="px-3 py-2 text-right">HPP / Satuan Dasar</th>
                          <th className="px-3 py-2 text-right">Subtotal</th>
                          <th className="px-3 py-2 w-8" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                        {grp.items.map((it) => (
                          <tr
                            key={it.id}
                            className={
                              it.matchedProductId
                                ? ''
                                : 'bg-amber-50/60 dark:bg-amber-950/20'
                            }
                          >
                            <td className="px-4 py-2 font-mono text-zinc-400">
                              #{it.rowNumber}
                            </td>
                            <td className="px-3 py-2">
                              {it.matchedProductId ? (
                                <div>
                                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                    {it.matchedProductName}
                                  </div>
                                  <div className="font-mono text-[11px] text-zinc-500">
                                    {it.matchedSku}
                                    {it.rawProductKey !== it.matchedSku &&
                                      it.rawProductKey !== it.matchedProductName && (
                                        <span className="ml-1.5 text-zinc-400">
                                          (Excel: {it.rawProductKey})
                                        </span>
                                      )}
                                  </div>
                                </div>
                              ) : (
                                <div className="space-y-1">
                                  <div className="text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                    <span>
                                      &ldquo;{it.rawProductKey}&rdquo; tidak ditemukan di Master Data
                                    </span>
                                  </div>
                                  <select
                                    value=""
                                    onChange={(e) => {
                                      if (e.target.value) {
                                        linkRowToProduct(grp.key, it.id, e.target.value);
                                      }
                                    }}
                                    className="w-full max-w-sm rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 px-2 py-1 text-xs"
                                  >
                                    <option value="">
                                      -- Pilih barang Master Data untuk menghubungkan --
                                    </option>
                                    {activeProducts.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.sku} — {p.name} ({p.unit})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              <div className="font-semibold text-brand-700 dark:text-brand-400">
                                +{formatNumber(it.baseQty)} {it.matchedUnit || it.rawUnit}
                              </div>
                              {it.usedPackConversion > 1 && (
                                <div className="text-[10px] text-zinc-500">
                                  ({formatNumber(it.rawQty)} {it.rawUnit} × {it.usedPackConversion})
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                              {formatRupiah(it.baseUnitCost)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                              {it.matchedProductId ? formatRupiah(it.lineTotal) : '-'}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => removeRowFromGroup(grp.key, it.id)}
                                className="p-1 text-zinc-400 hover:text-rose-600 cursor-pointer"
                                title="Hapus baris ini dari daftar impor"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-5 py-3.5 shrink-0">
          <div className="text-xs text-zinc-600 dark:text-zinc-400">
            {selectedSummary.invoiceCount > 0 ? (
              <span>
                Siap impor{' '}
                <strong className="text-zinc-900 dark:text-zinc-100">
                  {formatNumber(selectedSummary.invoiceCount)} faktur
                </strong>{' '}
                ({formatNumber(selectedSummary.itemCount)} item,{' '}
                <strong className="text-brand-700 dark:text-brand-400">
                  +{formatNumber(selectedSummary.baseUnits)} unit
                </strong>
                , total{' '}
                <strong className="font-mono text-zinc-900 dark:text-zinc-100">
                  {formatRupiah(selectedSummary.totalAmount)}
                </strong>
                )
                {selectedSummary.unmatchedInSelected > 0 && (
                  <span className="ml-1.5 text-amber-600 dark:text-amber-400">
                    · {selectedSummary.unmatchedInSelected} baris belum cocok akan dilewati
                  </span>
                )}
              </span>
            ) : (
              <span>Upload file Excel/CSV terlebih dahulu untuk pratinjau data pembelian.</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={importing}
              onClick={onClose}
              className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121620] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={importing || selectedSummary.invoiceCount === 0}
              onClick={handleConfirmImport}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              {importing
                ? 'Mengimpor...'
                : `Import ${selectedSummary.invoiceCount} Faktur & Tambah Stok`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
