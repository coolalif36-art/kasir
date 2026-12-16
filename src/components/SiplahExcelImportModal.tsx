import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  Member,
  Product,
  SiplahMarketplace,
  SiplahOrderRecord,
  StoreConfig,
  getProductBranchStock,
} from '../types/pos';
import {
  ParsedSiplahExcelResult,
  ParsedSiplahExcelSchoolGroup,
  normalizePoKey,
} from '../lib/siplahExcelImporter';
import { formatNumber, formatRupiah } from '../lib/pricing';
import { SiplahOrderPayload, saveSiplahOrderApi } from '../lib/apiClient';
import { exportSiplahInvoicePdf } from '../lib/siplahPdf';

export interface ExcelDraftGoodsRow {
  id: string;
  productId?: string;
  sku?: string;
  name: string;
  qty: number;
  unit: string;
  baseQtyMultiplier: number;
  unitPrice: number;
  deductStock: boolean;
}

interface SchoolImportDraft {
  key: string;
  group: ParsedSiplahExcelSchoolGroup;
  selected: boolean;
  serviceFeePercent: number;
  picName: string;
  goodsItems: ExcelDraftGoodsRow[];
  expandedGoods: boolean;
}

interface SiplahExcelImportModalProps {
  parsedResult: ParsedSiplahExcelResult;
  store: StoreConfig;
  activeBranch: BranchRecord;
  branches: BranchRecord[];
  isBranchLocked: boolean;
  products: Product[];
  members: Member[];
  existingOrders: SiplahOrderRecord[];
  defaultPic: string;
  knownSiplahAccounts?: string[];
  defaultMarketing: string;
  defaultAccounting: string;
  marketplaces: SiplahMarketplace[];
  generateInvoiceNo: (seqOffset: number) => string;
  onClose: () => void;
  onOpenFullFormForGroup: (prefill: {
    school: string;
    marketplace: SiplahMarketplace;
    invoiceDate: string;
    pos: Array<{
      id: string;
      keterangan: string;
      serviceFeePercent: number;
      invoiceAmount: number;
      receivedAmount: number;
      picName: string;
    }>;
    goods: ExcelDraftGoodsRow[];
  }) => void;
  onCompleted: (summaryText: string) => Promise<void>;
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export const SiplahExcelImportModal: React.FC<SiplahExcelImportModalProps> = ({
  parsedResult,
  store,
  activeBranch,
  branches,
  isBranchLocked,
  products,
  members,
  existingOrders,
  defaultPic,
  knownSiplahAccounts = [],
  defaultMarketing,
  defaultAccounting,
  marketplaces,
  generateInvoiceNo,
  onClose,
  onOpenFullFormForGroup,
  onCompleted,
}) => {
  const [globalFeePercent, setGlobalFeePercent] = useState<number>(5);
  const [globalMarketplace, setGlobalMarketplace] = useState<SiplahMarketplace>(
    parsedResult.detectedMarketplace || 'SIPLah Blibli'
  );
  const [globalBranchId, setGlobalBranchId] = useState<string>(activeBranch.id);
  const [globalPic, setGlobalPic] = useState<string>(defaultPic);
  const [filterMode, setFilterMode] = useState<'all' | 'settled' | 'actionable'>('all');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Per-school inline product search state
  const [searchBySchool, setSearchBySchool] = useState<Record<string, string>>({});
  const [pickerOpenSchool, setPickerOpenSchool] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<SchoolImportDraft[]>(() =>
    parsedResult.groups.map((group) => ({
      key: group.key,
      group,
      selected: group.newCount > 0 || group.updateCount > 0,
      serviceFeePercent: 5,
      picName: group.pos[0]?.picName || defaultPic,
      goodsItems: [],
      expandedGoods: false,
    }))
  );

  const activeProducts = useMemo(
    () =>
      products
        .filter((p) => p.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [products]
  );

  const activeBranches = useMemo(() => branches.filter((b) => b.active), [branches]);

  const visibleDrafts = useMemo(() => {
    return drafts.filter((d) => {
      if (filterMode === 'settled') return d.group.totalReceivedAmount > 0;
      if (filterMode === 'actionable') return d.group.newCount > 0 || d.group.updateCount > 0;
      return true;
    });
  }, [drafts, filterMode]);

  const selectedDrafts = useMemo(() => drafts.filter((d) => d.selected), [drafts]);

  const summaryStats = useMemo(() => {
    let newInvoices = 0;
    let syncInvoices = 0;
    let totalPoCount = 0;
    let totalGoodsCount = 0;
    let totalReceived = 0;
    for (const d of selectedDrafts) {
      totalPoCount += d.group.pos.length;
      totalGoodsCount += d.goodsItems.filter((g) => g.name.trim() && g.qty > 0).length;
      totalReceived += d.group.totalReceivedAmount;
      if (d.group.matchedExistingOrderId && d.group.newCount === 0 && d.group.updateCount > 0) {
        syncInvoices += 1;
      } else {
        newInvoices += 1;
      }
    }
    return {
      schoolCount: selectedDrafts.length,
      newInvoices,
      syncInvoices,
      totalPoCount,
      totalGoodsCount,
      totalReceived,
    };
  }, [selectedDrafts]);

  const applyGlobalFeeToAll = (nextFee: number) => {
    const cleanFee = Math.max(0, Math.min(100, Number(nextFee) || 0));
    setGlobalFeePercent(cleanFee);
    setDrafts((prev) => prev.map((d) => ({ ...d, serviceFeePercent: cleanFee })));
  };

  const applyGlobalPicToAll = (nextPic: string) => {
    const upper = nextPic.toUpperCase();
    setGlobalPic(upper);
    setDrafts((prev) => prev.map((d) => ({ ...d, picName: upper })));
  };

  const selectOnlySettled = () => {
    setDrafts((prev) =>
      prev.map((d) => ({
        ...d,
        selected:
          d.group.totalReceivedAmount > 0 && (d.group.newCount > 0 || d.group.updateCount > 0),
      }))
    );
  };

  const selectAllActionable = () => {
    setDrafts((prev) =>
      prev.map((d) => ({
        ...d,
        selected: d.group.newCount > 0 || d.group.updateCount > 0,
      }))
    );
  };

  const toggleSelectSchool = (key: string) => {
    const target = drafts.find((d) => d.key === key);
    if (!target) return;
    const isAllDuplicate = target.group.newCount === 0 && target.group.updateCount === 0;
    if (isAllDuplicate && !target.selected) {
      const samplePo = target.group.pos.map((p) => p.poNumber).slice(0, 2).join(', ');
      setErrorMsg(
        `Nomor PO ${samplePo || target.group.schoolName} ini sudah diinput sebelumnya (${target.group.matchedExistingInvoiceNumber || 'Invoice tersimpan'}) dan tidak bisa diinput lagi.`
      );
      return;
    }
    setErrorMsg(null);
    setDrafts((prev) =>
      prev.map((d) => (d.key === key ? { ...d, selected: !d.selected } : d))
    );
  };

  const toggleExpandGoods = (key: string) => {
    setDrafts((prev) =>
      prev.map((d) => (d.key === key ? { ...d, expandedGoods: !d.expandedGoods } : d))
    );
  };

  const addMasterProductToSchool = (schoolKey: string, prod: Product) => {
    const defaultPrice = prod.priceGold > 0 ? prod.priceGold : prod.priceRetail;
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.key !== schoolKey) return d;
        const existingIdx = d.goodsItems.findIndex(
          (g) => g.productId === prod.id && g.unit.toLowerCase() === (prod.unit || 'PCS').toLowerCase()
        );
        if (existingIdx >= 0) {
          return {
            ...d,
            selected: true,
            expandedGoods: true,
            goodsItems: d.goodsItems.map((g, idx) =>
              idx === existingIdx ? { ...g, qty: g.qty + 1 } : g
            ),
          };
        }
        return {
          ...d,
          selected: true,
          expandedGoods: true,
          goodsItems: [
            ...d.goodsItems,
            {
              id: makeLocalId('gd'),
              productId: prod.id,
              sku: prod.sku,
              name: prod.name,
              qty: 1,
              unit: (prod.unit || 'PCS').toUpperCase(),
              baseQtyMultiplier: 1,
              unitPrice: defaultPrice,
              deductStock: true,
            },
          ],
        };
      })
    );
    setSearchBySchool((prev) => ({ ...prev, [schoolKey]: '' }));
    setPickerOpenSchool(null);
  };

  const addOptionalManualItemToSchool = (schoolKey: string) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === schoolKey
          ? {
              ...d,
              selected: true,
              expandedGoods: true,
              goodsItems: [
                ...d.goodsItems,
                {
                  id: makeLocalId('gd'),
                  name: '',
                  qty: 1,
                  unit: 'PAKET',
                  baseQtyMultiplier: 1,
                  unitPrice: 0,
                  deductStock: false,
                },
              ],
            }
          : d
      )
    );
  };

  const updateSchoolGoodsRow = (
    schoolKey: string,
    rowId: string,
    updater: (row: ExcelDraftGoodsRow) => ExcelDraftGoodsRow
  ) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === schoolKey
          ? {
              ...d,
              goodsItems: d.goodsItems.map((g) => (g.id === rowId ? updater(g) : g)),
            }
          : d
      )
    );
  };

  const removeSchoolGoodsRow = (schoolKey: string, rowId: string) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === schoolKey
          ? { ...d, goodsItems: d.goodsItems.filter((g) => g.id !== rowId) }
          : d
      )
    );
  };

  const getFilteredProductsForSchool = (schoolKey: string): Product[] => {
    const q = (searchBySchool[schoolKey] || '').trim().toLowerCase();
    if (!q) return activeProducts.slice(0, 8);
    return activeProducts
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q)
      )
      .slice(0, 10);
  };

  const handleBatchCreateInvoices = async (printSingleIfOne: boolean) => {
    if (selectedDrafts.length === 0) {
      setErrorMsg('Pilih minimal 1 sekolah untuk dibuatkan atau disinkronkan invoicenya.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    let createdCount = 0;
    let syncedCount = 0;
    let totalStockGoods = 0;
    let lastSavedOrder: SiplahOrderRecord | null = null;

    try {
      const targetBranchId = isBranchLocked ? activeBranch.id : globalBranchId;
      let seqOffset = 1;

      for (const draft of selectedDrafts) {
        const { group } = draft;
        const matchedMember = members.find(
          (m) => m.name.toLowerCase() === group.schoolName.toLowerCase()
        );

        const validNewGoods = draft.goodsItems
          .filter((g) => g.name.trim() && Number(g.qty) > 0)
          .map((g) => ({
            id: g.id,
            productId: g.productId,
            sku: g.sku,
            name: g.name.trim(),
            qty: Number(g.qty) || 1,
            unit: g.unit || 'PCS',
            baseQtyMultiplier: g.baseQtyMultiplier || 1,
            unitPrice: Number(g.unitPrice) || 0,
            deductStock: g.deductStock,
          }));

        totalStockGoods += validNewGoods.filter((g) => g.productId && g.deductStock).length;

        // Check if we should sync into an existing order (matching PO already exists & needs receivedAmount update)
        const existingOrder = group.matchedExistingOrderId
          ? existingOrders.find((o) => o.id === group.matchedExistingOrderId)
          : undefined;

        if (existingOrder && group.updateCount > 0) {
          // Merge updated receivedAmount + any newly added POs for this school into existing order
          const excelPoByKey = new Map(
            group.pos.map((po) => [normalizePoKey(po.poNumber), po])
          );
          const mergedPoEntries = existingOrder.poEntries.map((existingPo) => {
            const matchedExcel = excelPoByKey.get(normalizePoKey(existingPo.keterangan));
            if (matchedExcel) {
              excelPoByKey.delete(normalizePoKey(existingPo.keterangan));
              return {
                id: existingPo.id,
                keterangan: existingPo.keterangan,
                serviceFeePercent: existingPo.serviceFeePercent,
                invoiceAmount: matchedExcel.invoiceAmount || existingPo.invoiceAmount,
                receivedAmount: matchedExcel.receivedAmount,
                picName: existingPo.picName || draft.picName,
              };
            }
            return {
              id: existingPo.id,
              keterangan: existingPo.keterangan,
              serviceFeePercent: existingPo.serviceFeePercent,
              invoiceAmount: existingPo.invoiceAmount,
              receivedAmount: existingPo.receivedAmount,
              picName: existingPo.picName,
            };
          });

          // Append any brand-new POs for the same school
          for (const extraPo of excelPoByKey.values()) {
            mergedPoEntries.push({
              id: makeLocalId('po'),
              keterangan: extraPo.poNumber,
              serviceFeePercent: draft.serviceFeePercent,
              invoiceAmount: extraPo.invoiceAmount,
              receivedAmount: extraPo.receivedAmount,
              picName: draft.picName || extraPo.picName,
            });
          }

          const mergedGoods = [
            ...existingOrder.goodsItems.map((g) => ({
              id: g.id,
              productId: g.productId,
              sku: g.sku,
              name: g.name,
              qty: g.qty,
              unit: g.unit,
              baseQtyMultiplier: g.baseQtyMultiplier || 1,
              unitPrice: g.unitPrice,
              deductStock: g.deductStock,
            })),
            ...validNewGoods,
          ];

          const allSettled = mergedPoEntries.every((p) => p.receivedAmount > 0);
          const payload: SiplahOrderPayload = {
            branchId: existingOrder.branchId || targetBranchId,
            invoiceNumber: existingOrder.invoiceNumber,
            invoiceDate: existingOrder.invoiceDate,
            marketplace: existingOrder.marketplace,
            schoolName: existingOrder.schoolName,
            schoolMemberId: existingOrder.schoolMemberId || matchedMember?.id,
            poEntries: mergedPoEntries,
            servicePpn: existingOrder.servicePpn,
            goodsItems: mergedGoods,
            goodsPpn: existingOrder.goodsPpn,
            marketingName: existingOrder.marketingName || defaultMarketing,
            accountingName: existingOrder.accountingName || defaultAccounting,
            notes: existingOrder.notes,
            status:
              existingOrder.status === 'completed'
                ? 'completed'
                : allSettled
                  ? 'paid'
                  : existingOrder.status,
          };

          const { order } = await saveSiplahOrderApi(payload, existingOrder.id);
          lastSavedOrder = order;
          syncedCount += 1;
          continue;
        }

        // Otherwise create a brand new SIPLah invoice for this school (strictly exclude already-inputted duplicate POs)
        const posToUse = group.pos.filter((p) => p.syncAction !== 'duplicate');
        if (posToUse.length === 0) {
          const samplePo = group.pos.map((p) => p.poNumber).slice(0, 2).join(', ');
          throw new Error(
            `Nomor PO ${samplePo} (${group.schoolName}) ini sudah diinput sebelumnya dan tidak bisa diinput lagi.`
          );
        }

        const allSettled = posToUse.every((p) => p.receivedAmount > 0);
        const invoiceNumber = generateInvoiceNo(seqOffset);
        seqOffset += 1;

        const payload: SiplahOrderPayload = {
          branchId: targetBranchId,
          invoiceNumber,
          invoiceDate: group.latestDate,
          marketplace: globalMarketplace,
          schoolName: group.schoolName,
          schoolMemberId: matchedMember?.id,
          poEntries: posToUse.map((po) => ({
            id: makeLocalId('po'),
            keterangan: po.poNumber,
            serviceFeePercent: draft.serviceFeePercent,
            invoiceAmount: po.invoiceAmount,
            receivedAmount: po.receivedAmount,
            picName: draft.picName || po.picName,
          })),
          servicePpn: 0,
          goodsItems: validNewGoods,
          goodsPpn: 0,
          marketingName: defaultMarketing,
          accountingName: defaultAccounting,
          notes: group.city ? `Wilayah: ${group.city}` : '',
          status: allSettled ? 'paid' : 'sent',
        };

        const { order } = await saveSiplahOrderApi(payload);
        lastSavedOrder = order;
        createdCount += 1;
      }

      const parts: string[] = [];
      if (createdCount > 0) parts.push(`${createdCount} invoice SIPLah baru dibuat otomatis`);
      if (syncedCount > 0) parts.push(`${syncedCount} invoice disinkronkan dana cairnya`);
      if (totalStockGoods > 0) {
        parts.push(`${totalStockGoods} barang Master Data otomatis memotong stok toko`);
      }

      await onCompleted(
        `Impor Excel selesai: ${parts.join(', ')}. Klik "+ Isi Barang" atau "PDF" pada tabel untuk melengkapi/mencetak.`
      );

      if (printSingleIfOne && lastSavedOrder) {
        exportSiplahInvoicePdf(store, lastSavedOrder);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal membuat invoice SIPLah otomatis dari file Excel.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-6xl my-auto overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 shrink-0">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 font-[var(--font-display)]">
                Impor Rekap Excel SIPLah — Otomatis Jadi Invoice
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                File <strong className="text-zinc-700 dark:text-zinc-300">{parsedResult.fileName}</strong>:{' '}
                <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                  {parsedResult.totalRows} baris PO
                </span>{' '}
                otomatis dikelompokkan ke{' '}
                <span className="font-mono font-semibold text-brand-700 dark:text-brand-400">
                  {parsedResult.groups.length} sekolah
                </span>
                . Tidak perlu ketik ulang — langsung simpan jadi invoice atau tambah barang toko di bawah.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Global Quick Controls */}
        <div className="px-5 py-3 bg-zinc-50/90 dark:bg-zinc-900/60 border-b border-zinc-200/90 dark:border-zinc-800 shrink-0 space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                Jasa SIPLah Default (%) — Opsional
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={100}
                  value={globalFeePercent}
                  onChange={(e) => applyGlobalFeeToAll(Number(e.target.value))}
                  className="w-20 px-2.5 py-1.5 text-xs font-mono text-center bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
                />
                <span className="text-[11px] text-zinc-500">Isi 0 jika tanpa jasa</span>
              </div>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                Mitra SIPLah
              </span>
              <select
                value={globalMarketplace}
                onChange={(e) => setGlobalMarketplace(e.target.value as SiplahMarketplace)}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
              >
                {marketplaces.map((mp) => (
                  <option key={mp} value={mp}>
                    {mp}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                Cabang Stok Keluar
              </span>
              <select
                disabled={isBranchLocked}
                value={globalBranchId}
                onChange={(e) => setGlobalBranchId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600 disabled:opacity-60"
              >
                {activeBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                Akun SIPLah Penyedia Default
              </span>
              <input
                list="siplah-excel-known-accounts"
                value={globalPic}
                onChange={(e) => applyGlobalPicToAll(e.target.value)}
                placeholder="Mis. CV DANUR / RIZKI"
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
              />
              <datalist id="siplah-excel-known-accounts">
                {knownSiplahAccounts.map((acc) => (
                  <option key={acc} value={acc} />
                ))}
              </datalist>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="inline-flex items-center gap-1 p-0.5 bg-zinc-200/70 dark:bg-zinc-800 rounded-lg text-xs">
              {(
                [
                  ['all', `Semua Sekolah (${drafts.length})`],
                  [
                    'settled',
                    `Sudah Cair (${drafts.filter((d) => d.group.totalReceivedAmount > 0).length})`,
                  ],
                  [
                    'actionable',
                    `Baru / Sinkron (${drafts.filter((d) => d.group.newCount > 0 || d.group.updateCount > 0).length})`,
                  ],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    filterMode === mode
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={selectOnlySettled}
                className="px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium cursor-pointer"
              >
                Centang Hanya yg Sudah Cair
              </button>
              <button
                type="button"
                onClick={selectAllActionable}
                className="px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium cursor-pointer"
              >
                Centang Semua Baru
              </button>
            </div>
          </div>
        </div>

        {/* School Groups List */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {visibleDrafts.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              Tidak ada sekolah yang cocok dengan filter ini.
            </div>
          ) : (
            visibleDrafts.map((draft) => {
              const { group } = draft;
              const isAllDuplicate = group.newCount === 0 && group.updateCount === 0;
              const isSyncUpdate = Boolean(group.matchedExistingOrderId && group.updateCount > 0);
              const isUnsettled = group.totalReceivedAmount <= 0;

              const schoolServiceFee = group.pos.reduce(
                (sum, po) =>
                  sum + Math.round((po.receivedAmount * (Number(draft.serviceFeePercent) || 0)) / 100),
                0
              );
              const schoolGoodsTotal = draft.goodsItems.reduce(
                (sum, g) => sum + Math.round((Number(g.qty) || 0) * (Number(g.unitPrice) || 0)),
                0
              );
              const schoolRefund = group.totalReceivedAmount - schoolGoodsTotal - schoolServiceFee;
              const matchedProducts = getFilteredProductsForSchool(draft.key);

              return (
                <div
                  key={draft.key}
                  className={`rounded-2xl border transition-colors ${
                    draft.selected
                      ? 'border-brand-300 dark:border-brand-700 bg-white dark:bg-[#121620]'
                      : 'border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 opacity-75'
                  }`}
                >
                  {/* School Card Header */}
                  <div className="px-4 py-3 border-b border-zinc-100 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={draft.selected}
                        onChange={() => toggleSelectSchool(draft.key)}
                        className="mt-1 h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                            {group.schoolName}
                          </h3>
                          {isSyncUpdate ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300">
                              <RefreshCw className="w-3 h-3" />
                              Sinkron Dana Cair ke {group.matchedExistingInvoiceNumber}
                            </span>
                          ) : isAllDuplicate ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
                              <CheckCircle2 className="w-3 h-3" />
                              Nomor PO Sudah Diinput ({group.matchedExistingInvoiceNumber})
                            </span>
                          ) : isUnsettled ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                              Menunggu Cair (Terima Rp 0)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
                              <Sparkles className="w-3 h-3" />
                              Siap Buat Invoice Baru ({group.pos.length} PO)
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                          {[group.city, `Tgl terbaru: ${group.latestDate}`, `${group.pos.length} Nomor Pesanan`]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                        <span>Akun:</span>
                        <input
                          list="siplah-excel-known-accounts"
                          value={draft.picName}
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase();
                            setDrafts((prev) =>
                              prev.map((d) => (d.key === draft.key ? { ...d, picName: val } : d))
                            );
                          }}
                          placeholder="Akun SIPLah"
                          className="w-28 px-2 py-1 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md focus:outline-none focus:border-brand-600"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                        <span>Jasa %:</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={100}
                          value={draft.serviceFeePercent}
                          onChange={(e) => {
                            const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                            setDrafts((prev) =>
                              prev.map((d) =>
                                d.key === draft.key ? { ...d, serviceFeePercent: val } : d
                              )
                            );
                          }}
                          className="w-16 px-2 py-1 text-center font-mono text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md focus:outline-none focus:border-brand-600"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          if (isAllDuplicate) {
                            const samplePo = group.pos.map((p) => p.poNumber).slice(0, 2).join(', ');
                            setErrorMsg(
                              `Nomor PO ${samplePo} ini sudah diinput sebelumnya (${group.matchedExistingInvoiceNumber || 'Invoice tersimpan'}) dan tidak bisa diinput lagi.`
                            );
                            return;
                          }
                          const usablePos = group.pos.filter((p) => p.syncAction !== 'duplicate');
                          onOpenFullFormForGroup({
                            school: group.schoolName,
                            marketplace: globalMarketplace,
                            invoiceDate: group.latestDate,
                            pos: usablePos.map((po) => ({
                              id: makeLocalId('po'),
                              keterangan: po.poNumber,
                              serviceFeePercent: draft.serviceFeePercent,
                              invoiceAmount: po.invoiceAmount,
                              receivedAmount: po.receivedAmount,
                              picName: draft.picName || po.picName,
                            })),
                            goods: draft.goodsItems,
                          });
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Buka Form Lengkap
                      </button>
                    </div>
                  </div>

                  {/* PO Rows Preview Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-zinc-50/70 dark:bg-zinc-900/50 border-b border-zinc-100 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400">
                          <th className="py-2 px-3">Nomor Pesanan (PO)</th>
                          <th className="py-2 px-2">Tanggal</th>
                          <th className="py-2 px-2 text-right">Nilai Pesanan</th>
                          <th className="py-2 px-2 text-right">PPN + PPh22 + Admin</th>
                          <th className="py-2 px-2 text-right">Uang Diterima Penyedia</th>
                          <th className="py-2 px-3 text-right">Jasa ({draft.serviceFeePercent}%)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                        {group.pos.map((po) => {
                          const totalCut = po.ppnAmount + po.pph22Amount + po.adminFee;
                          const feeRp = Math.round(
                            (po.receivedAmount * (Number(draft.serviceFeePercent) || 0)) / 100
                          );
                          return (
                            <tr key={po.id}>
                              <td className="py-2 px-3 font-mono font-medium text-zinc-800 dark:text-zinc-200">
                                <span>{po.poNumber}</span>
                                {po.syncAction === 'update_received' && (
                                  <span className="ml-1.5 text-[10px] font-sans font-semibold text-amber-600 dark:text-amber-400">
                                    (Cair baru)
                                  </span>
                                )}
                                {po.syncAction === 'duplicate' && (
                                  <span className="ml-1.5 text-[10px] font-sans font-semibold text-rose-600 dark:text-rose-400">
                                    (Nomor PO sudah diinput)
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-2 font-mono text-zinc-500">{po.date}</td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                                {formatNumber(po.invoiceAmount)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-500">
                                {totalCut > 0 ? `-${formatNumber(totalCut)}` : '-'}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold">
                                {po.receivedAmount > 0 ? (
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    {formatNumber(po.receivedAmount)}
                                  </span>
                                ) : (
                                  <span className="text-zinc-400">0 (Belum cair)</span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                                {formatNumber(feeRp)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Optional Inline Master Data Goods Picker */}
                  <div className="px-4 py-2.5 bg-zinc-50/60 dark:bg-zinc-900/40 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleExpandGoods(draft.key)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 text-brand-800 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-900/40 cursor-pointer"
                        >
                          <Package className="w-3.5 h-3.5" />
                          Pilih Barang dari Data Toko ({draft.goodsItems.length})
                          {draft.expandedGoods ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => addOptionalManualItemToSchool(draft.key)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Jasa Tambahan (Opsional)
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
                        <span className="text-zinc-500">
                          Terima: <strong className="text-zinc-900 dark:text-zinc-100">{formatRupiah(group.totalReceivedAmount)}</strong>
                        </span>
                        <span className="text-zinc-500">
                          Barang: <strong className="text-brand-700 dark:text-brand-400">{formatRupiah(schoolGoodsTotal)}</strong>
                        </span>
                        <span className="text-zinc-500">
                          Jasa: <strong className="text-emerald-700 dark:text-emerald-400">{formatRupiah(schoolServiceFee)}</strong>
                        </span>
                        <span className="text-zinc-500">
                          Kembali:{' '}
                          <strong
                            className={
                              schoolRefund >= 0
                                ? 'text-zinc-900 dark:text-zinc-100'
                                : 'text-rose-600 dark:text-rose-400'
                            }
                          >
                            {formatRupiah(schoolRefund)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    {draft.expandedGoods && (
                      <div className="space-y-2.5 pt-1">
                        {/* Inline Master Data Product Search */}
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={searchBySchool[draft.key] || ''}
                            onFocus={() => setPickerOpenSchool(draft.key)}
                            onBlur={() => {
                              window.setTimeout(() => {
                                setPickerOpenSchool((cur) => (cur === draft.key ? null : cur));
                              }, 160);
                            }}
                            onChange={(e) => {
                              setSearchBySchool((prev) => ({
                                ...prev,
                                [draft.key]: e.target.value,
                              }));
                              setPickerOpenSchool(draft.key);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && matchedProducts.length > 0) {
                                e.preventDefault();
                                addMasterProductToSchool(draft.key, matchedProducts[0]);
                              }
                            }}
                            placeholder="Ketik / pilih nama barang, SKU, atau barcode dari Master Data (harga & potong stok otomatis)..."
                            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
                          />
                          {pickerOpenSchool === draft.key && (
                            <div className="absolute left-0 right-0 top-full mt-1 z-30 max-h-52 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121620] shadow-lg divide-y divide-zinc-100 dark:divide-zinc-800">
                              {matchedProducts.length === 0 ? (
                                <div className="px-3 py-2.5 text-xs text-zinc-500">
                                  Barang tidak ditemukan di Master Data.
                                </div>
                              ) : (
                                matchedProducts.map((p) => {
                                  const branchStock = getProductBranchStock(
                                    p,
                                    isBranchLocked ? activeBranch.id : globalBranchId
                                  );
                                  const instPrice = p.priceGold > 0 ? p.priceGold : p.priceRetail;
                                  return (
                                    <button
                                      key={p.id}
                                      type="button"
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        addMasterProductToSchool(draft.key, p);
                                      }}
                                      className="w-full px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/70 flex items-center justify-between gap-2 cursor-pointer"
                                    >
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                          {p.name}
                                        </div>
                                        <div className="text-[11px] font-mono text-zinc-500">
                                          {p.sku} · Stok: {formatNumber(branchStock)} {p.unit}
                                        </div>
                                      </div>
                                      <span className="text-xs font-mono font-semibold text-brand-700 dark:text-brand-400 shrink-0">
                                        {formatRupiah(instPrice)}/{p.unit}
                                      </span>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          )}
                        </div>

                        {draft.goodsItems.length > 0 && (
                          <div className="overflow-x-auto rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#121620]">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] text-zinc-500">
                                  <th className="py-1.5 px-2.5">Nama Barang / Jasa</th>
                                  <th className="py-1.5 px-2 w-16 text-center">Qty</th>
                                  <th className="py-1.5 px-2 w-20">Satuan</th>
                                  <th className="py-1.5 px-2 w-28 text-right">Harga</th>
                                  <th className="py-1.5 px-2 w-24 text-right">Jumlah</th>
                                  <th className="py-1.5 px-2 w-20 text-center">Stok</th>
                                  <th className="py-1.5 px-2 w-8" />
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                {draft.goodsItems.map((item) => (
                                  <tr key={item.id}>
                                    <td className="py-1.5 px-2.5">
                                      <input
                                        value={item.name}
                                        onChange={(e) =>
                                          updateSchoolGoodsRow(draft.key, item.id, (r) => ({
                                            ...r,
                                            name: e.target.value,
                                          }))
                                        }
                                        placeholder="Mis. Jasa Fotokopi / Print / Pengiriman"
                                        className="w-full px-2 py-1 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md focus:outline-none focus:border-brand-600"
                                      />
                                    </td>
                                    <td className="py-1.5 px-2">
                                      <input
                                        type="number"
                                        min={1}
                                        value={item.qty}
                                        onChange={(e) =>
                                          updateSchoolGoodsRow(draft.key, item.id, (r) => ({
                                            ...r,
                                            qty: Math.max(1, Number(e.target.value) || 1),
                                          }))
                                        }
                                        className="w-full px-1.5 py-1 text-center font-mono text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md"
                                      />
                                    </td>
                                    <td className="py-1.5 px-2">
                                      <input
                                        value={item.unit}
                                        onChange={(e) =>
                                          updateSchoolGoodsRow(draft.key, item.id, (r) => ({
                                            ...r,
                                            unit: e.target.value.toUpperCase(),
                                          }))
                                        }
                                        className="w-full px-1.5 py-1 font-mono text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md"
                                      />
                                    </td>
                                    <td className="py-1.5 px-2">
                                      <input
                                        type="number"
                                        min={0}
                                        value={item.unitPrice || ''}
                                        onChange={(e) =>
                                          updateSchoolGoodsRow(draft.key, item.id, (r) => ({
                                            ...r,
                                            unitPrice: Math.max(0, Number(e.target.value) || 0),
                                          }))
                                        }
                                        className="w-full px-2 py-1 text-right font-mono text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md"
                                      />
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                                      {formatNumber(Math.round(item.qty * item.unitPrice))}
                                    </td>
                                    <td className="py-1.5 px-2 text-center font-mono text-[11px]">
                                      {item.productId ? (
                                        <span className="text-brand-700 dark:text-brand-400 font-semibold">
                                          -{formatNumber(item.qty * item.baseQtyMultiplier)}
                                        </span>
                                      ) : (
                                        <span className="text-zinc-400">Jasa</span>
                                      )}
                                    </td>
                                    <td className="py-1.5 px-2 text-center">
                                      <button
                                        type="button"
                                        onClick={() => removeSchoolGoodsRow(draft.key, item.id)}
                                        className="p-1 text-zinc-400 hover:text-rose-600 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-zinc-600 dark:text-zinc-400">
            <strong className="text-zinc-900 dark:text-zinc-100 font-mono">
              {summaryStats.schoolCount} sekolah
            </strong>{' '}
            dipilih ({summaryStats.totalPoCount} PO
            {summaryStats.totalGoodsCount > 0
              ? ` · ${summaryStats.totalGoodsCount} barang toko`
              : ''}
            ) · Total Terima:{' '}
            <strong className="font-mono text-emerald-700 dark:text-emerald-400">
              {formatRupiah(summaryStats.totalReceived)}
            </strong>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-3.5 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            {summaryStats.schoolCount === 1 && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleBatchCreateInvoices(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-brand-800 dark:text-brand-200 border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-xl cursor-pointer disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                {saving ? 'Menyimpan...' : 'Buat Invoice & Cetak PDF'}
              </button>
            )}
            <button
              type="button"
              disabled={saving || summaryStats.schoolCount === 0}
              onClick={() => handleBatchCreateInvoices(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-xl cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {saving
                ? 'Membuat Invoice...'
                : `Otomatis Buat & Sinkron (${summaryStats.schoolCount} Invoice)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
