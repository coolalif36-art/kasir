import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Building2,
  Calendar,
  CheckCircle2,
  Eye,
  FileText,
  Minus,
  Pencil,
  Plus,
  ReceiptText,
  RotateCcw,
  Save,
  Search,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AuthUser,
  BranchRecord,
  MEMBER_TIER_LABELS,
  Member,
  PAYMENT_METHOD_LABELS,
  PRICE_MODE_LABELS,
  PaymentMethod,
  PriceMode,
  Product,
  StoreConfig,
  TransactionMemberTier,
  TransactionRecord,
  getProductBranchStock,
} from '../types/pos';
import { updateTransactionApi, voidTransactionApi } from '../lib/apiClient';
import { formatDateTime, formatNumber, formatRupiah, resolveItemPrice } from '../lib/pricing';
import { exportLargeInvoicePdf, exportReceiptPdf, exportSalesReportPdf } from '../lib/pdfReports';
import { ReceiptModal } from './ReceiptModal';

interface SalesDataViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  operatorName: string;
  users: AuthUser[];
  products: Product[];
  members: Member[];
  transactions: TransactionRecord[];
  canViewProfit: boolean;
  canEdit: boolean;
  canVoid: boolean;
  onRefreshState: () => Promise<void>;
}

interface EditLineItem {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  qty: number;
  unitPrice: number;
  customPrice: boolean;
}

type QuickDatePreset = 'today' | 'yesterday' | '7d' | 'month' | 'all' | 'custom';

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPresetRange(preset: Exclude<QuickDatePreset, 'custom'>): { start: string; end: string } {
  const now = new Date();
  const todayStr = toLocalDateInput(now);
  if (preset === 'today') return { start: todayStr, end: todayStr };
  if (preset === 'yesterday') {
    const yest = new Date(now);
    yest.setDate(yest.getDate() - 1);
    const s = toLocalDateInput(yest);
    return { start: s, end: s };
  }
  if (preset === '7d') {
    const past = new Date(now);
    past.setDate(past.getDate() - 6);
    return { start: toLocalDateInput(past), end: todayStr };
  }
  if (preset === 'month') {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    return { start: toLocalDateInput(first), end: todayStr };
  }
  return { start: '', end: '' };
}

export const SalesDataView: React.FC<SalesDataViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  operatorName,
  users,
  products,
  members,
  transactions,
  canViewProfit,
  canEdit,
  canVoid,
  onRefreshState,
}) => {
  const [datePreset, setDatePreset] = useState<QuickDatePreset>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [cashierFilter, setCashierFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState<string>(() =>
    isBranchLocked ? activeBranch.id : 'all'
  );
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'voided'>('all');
  const [taxFilter, setTaxFilter] = useState<'all' | 'ppn' | 'non_ppn'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedReceiptTx, setSelectedReceiptTx] = useState<TransactionRecord | null>(null);
  const [voidTarget, setVoidTarget] = useState<TransactionRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);

  // Edit transaction modal state
  const [editTarget, setEditTarget] = useState<TransactionRecord | null>(null);
  const [editItems, setEditItems] = useState<EditLineItem[]>([]);
  const [editMemberId, setEditMemberId] = useState('');
  const [editPriceMode, setEditPriceMode] = useState<PriceMode>('auto');
  const [editExtraDiscount, setEditExtraDiscount] = useState<number>(0);
  const [editApplyPpn, setEditApplyPpn] = useState<boolean>(false);
  const [editPaymentMethod, setEditPaymentMethod] = useState<PaymentMethod>('cash');
  const [editAmountPaid, setEditAmountPaid] = useState<number>(0);
  const [editNotes, setEditNotes] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editProductSearch, setEditProductSearch] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isBranchLocked) {
      setBranchFilter(activeBranch.id);
    }
  }, [isBranchLocked, activeBranch.id]);

  const applyPreset = (preset: Exclude<QuickDatePreset, 'custom'>) => {
    const range = getPresetRange(preset);
    setDatePreset(preset);
    setStartDate(range.start);
    setEndDate(range.end);
  };

  // Build unified list of cashiers from registered users + historical transaction records
  const cashierOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const u of users) {
      map.set(u.id, { id: u.id, name: u.displayName });
    }
    for (const tx of transactions) {
      if (tx.cashierId && !map.has(tx.cashierId)) {
        map.set(tx.cashierId, { id: tx.cashierId, name: tx.cashierName || tx.cashierId });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [users, transactions]);

  const effectiveBranchFilter = isBranchLocked ? activeBranch.id : branchFilter;
  const activeBranchLabel =
    effectiveBranchFilter === 'all'
      ? 'Semua Cabang'
      : branches.find((b) => b.id === effectiveBranchFilter)?.name || activeBranch.name;
  const activeCashierLabel =
    cashierFilter === 'all'
      ? 'Semua Kasir'
      : cashierOptions.find((c) => c.id === cashierFilter)?.name || 'Kasir';

  // Filter transactions by date, branch, payment, status, tax, search (BEFORE cashier filter for cashier breakdown)
  const baseFilteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const startTs = startDate ? new Date(`${startDate}T00:00:00`).getTime() : null;
    const endTs = endDate ? new Date(`${endDate}T23:59:59.999`).getTime() : null;

    return transactions.filter((tx) => {
      if (effectiveBranchFilter !== 'all') {
        const txBranch = tx.branchId || 'br_pusat';
        if (txBranch !== effectiveBranchFilter) return false;
      }
      const createdTs = new Date(tx.createdAt).getTime();
      if (startTs !== null && createdTs < startTs) return false;
      if (endTs !== null && createdTs > endTs) return false;
      if (paymentFilter !== 'all' && tx.paymentMethod !== paymentFilter) return false;
      if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
      if (taxFilter === 'ppn' && !(tx.taxAmount > 0)) return false;
      if (taxFilter === 'non_ppn' && tx.taxAmount > 0) return false;
      if (q) {
        const matchInvoice = tx.invoiceNumber.toLowerCase().includes(q);
        const matchMember = tx.memberName.toLowerCase().includes(q);
        const matchCashier = tx.cashierName.toLowerCase().includes(q);
        const matchSummary = tx.itemsSummary.toLowerCase().includes(q);
        const matchItems = tx.items.some(
          (i) => i.productName.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q)
        );
        if (!matchInvoice && !matchMember && !matchCashier && !matchSummary && !matchItems) {
          return false;
        }
      }
      return true;
    });
  }, [
    transactions,
    effectiveBranchFilter,
    startDate,
    endDate,
    paymentFilter,
    statusFilter,
    taxFilter,
    searchQuery,
  ]);

  // Final filtered list including cashier filter
  const filteredTransactions = useMemo(() => {
    if (cashierFilter === 'all') return baseFilteredTransactions;
    return baseFilteredTransactions.filter((tx) => tx.cashierId === cashierFilter);
  }, [baseFilteredTransactions, cashierFilter]);

  // Cashier Shift Breakdown (calculated from baseFilteredTransactions so user can click any cashier to filter)
  const cashierSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        cashierId: string;
        cashierName: string;
        txCount: number;
        voidCount: number;
        itemCount: number;
        cashTotal: number;
        nonCashTotal: number;
        grandTotal: number;
      }
    >();

    for (const tx of baseFilteredTransactions) {
      const key = tx.cashierId || tx.cashierName || 'unknown';
      const entry = map.get(key) || {
        cashierId: tx.cashierId || key,
        cashierName: tx.cashierName || 'Kasir',
        txCount: 0,
        voidCount: 0,
        itemCount: 0,
        cashTotal: 0,
        nonCashTotal: 0,
        grandTotal: 0,
      };
      if (tx.status === 'voided') {
        entry.voidCount += 1;
      } else {
        entry.txCount += 1;
        entry.itemCount += tx.itemCount;
        entry.grandTotal += tx.grandTotal;
        if (tx.paymentMethod === 'cash') {
          entry.cashTotal += tx.grandTotal;
        } else {
          entry.nonCashTotal += tx.grandTotal;
        }
      }
      map.set(key, entry);
    }

    return Array.from(map.values()).sort((a, b) => b.grandTotal - a.grandTotal);
  }, [baseFilteredTransactions]);

  const summary = useMemo(() => {
    const completed = filteredTransactions.filter((tx) => tx.status === 'completed');
    const voidedCount = filteredTransactions.length - completed.length;
    const totalRevenue = completed.reduce((s, t) => s + t.grandTotal, 0);
    const totalItems = completed.reduce((s, t) => s + t.itemCount, 0);
    const totalTax = completed.reduce((s, t) => s + t.taxAmount, 0);
    const totalDiscount = completed.reduce((s, t) => s + t.discountAmount, 0);
    const totalProfit = completed.reduce((s, t) => s + t.grossProfit, 0);
    const cashRevenue = completed
      .filter((t) => t.paymentMethod === 'cash')
      .reduce((s, t) => s + t.grandTotal, 0);
    const nonCashRevenue = totalRevenue - cashRevenue;
    return {
      completedCount: completed.length,
      voidedCount,
      totalRevenue,
      totalItems,
      totalTax,
      totalDiscount,
      totalProfit,
      cashRevenue,
      nonCashRevenue,
    };
  }, [filteredTransactions]);

  const periodLabel = useMemo(() => {
    if (startDate && endDate) {
      return startDate === endDate ? startDate : `${startDate} s/d ${endDate}`;
    }
    if (startDate) return `Mulai ${startDate}`;
    if (endDate) return `Sampai ${endDate}`;
    return 'Semua Tanggal';
  }, [startDate, endDate]);

  const handleResetFilters = () => {
    setDatePreset('all');
    setStartDate('');
    setEndDate('');
    setCashierFilter('all');
    if (!isBranchLocked) setBranchFilter('all');
    setPaymentFilter('all');
    setStatusFilter('all');
    setTaxFilter('all');
    setSearchQuery('');
  };

  const handlePreviewSalesPdf = () => {
    exportSalesReportPdf({
      store,
      operatorName,
      periodLabel,
      branchLabel: activeBranchLabel,
      cashierLabel: activeCashierLabel,
      taxFilterLabel:
        taxFilter === 'ppn' ? 'PPN' : taxFilter === 'non_ppn' ? 'Non PPN' : 'Semua',
      transactions: filteredTransactions,
      includeProfit: canViewProfit,
    });
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget) return;
    setVoiding(true);
    setVoidError(null);
    try {
      await voidTransactionApi(
        voidTarget.id,
        voidReason.trim() || 'Dibatalkan melalui menu Data Penjualan'
      );
      await onRefreshState();
      setVoidTarget(null);
      setVoidReason('');
      setActionNotice(`Transaksi ${voidTarget.invoiceNumber} berhasil dibatalkan (Void).`);
    } catch (err) {
      setVoidError(err instanceof Error ? err.message : 'Gagal membatalkan transaksi.');
    } finally {
      setVoiding(false);
    }
  };

  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const editBranchId = editTarget?.branchId || 'br_pusat';

  const editOriginalQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!editTarget) return map;
    for (const it of editTarget.items) {
      map.set(it.productId, (map.get(it.productId) || 0) + it.qty);
    }
    return map;
  }, [editTarget]);

  const getMemberTierById = (memberId: string): TransactionMemberTier => {
    if (!memberId) return 'walkin';
    const found = members.find((m) => m.id === memberId);
    return found ? found.tier : 'walkin';
  };

  const getMaxAvailableStock = (productId: string): number => {
    const prod = productMap.get(productId);
    const originalQty = editOriginalQtyMap.get(productId) || 0;
    if (!prod) return originalQty;
    return getProductBranchStock(prod, editBranchId) + originalQty;
  };

  const repriceItems = (
    items: EditLineItem[],
    memberId: string,
    mode: PriceMode
  ): EditLineItem[] => {
    const tier = getMemberTierById(memberId);
    return items.map((line) => {
      if (line.customPrice) return line;
      const prod = productMap.get(line.productId);
      if (!prod) return line;
      const resolved = resolveItemPrice(prod, line.qty, tier, mode);
      return { ...line, unitPrice: resolved.unitPrice };
    });
  };

  const openEditModal = (tx: TransactionRecord) => {
    const mode: PriceMode = tx.priceMode || 'auto';
    const tier: TransactionMemberTier = tx.memberTier || 'walkin';
    const taxableBase = Math.max(0, tx.grandTotal - tx.taxAmount);
    const initialExtraDiscount = Math.max(0, tx.subtotal - taxableBase);
    const initialApplyPpn = Boolean(tx.isPpn ?? tx.taxAmount > 0);

    const mappedItems: EditLineItem[] = tx.items.map((it) => {
      const prod = productMap.get(it.productId);
      const resolvedPrice = prod ? resolveItemPrice(prod, it.qty, tier, mode).unitPrice : it.unitPrice;
      return {
        productId: it.productId,
        productName: it.productName,
        sku: it.sku,
        unit: it.unit,
        qty: it.qty,
        unitPrice: it.unitPrice,
        customPrice: !prod || resolvedPrice !== it.unitPrice,
      };
    });

    setEditTarget(tx);
    setEditItems(mappedItems);
    setEditMemberId(tx.memberId || '');
    setEditPriceMode(mode);
    setEditExtraDiscount(initialExtraDiscount);
    setEditApplyPpn(initialApplyPpn);
    setEditPaymentMethod(tx.paymentMethod);
    setEditAmountPaid(tx.amountPaid || tx.grandTotal);
    setEditNotes(tx.notes || '');
    setEditReason('');
    setEditProductSearch('');
    setEditError(null);
  };

  const editProductSuggestions = useMemo(() => {
    const q = editProductSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [products, editProductSearch]);

  const handleAddEditProduct = (prod: Product) => {
    const maxAvail = getMaxAvailableStock(prod.id);
    const tier = getMemberTierById(editMemberId);
    setEditItems((prev) => {
      const existing = prev.find((l) => l.productId === prod.id);
      if (existing) {
        if (existing.qty >= maxAvail) {
          setEditError(`Stok "${prod.name}" di cabang ini maksimal ${maxAvail} ${prod.unit}.`);
          return prev;
        }
        const nextQty = existing.qty + 1;
        const resolved = resolveItemPrice(prod, nextQty, tier, editPriceMode);
        return prev.map((l) =>
          l.productId === prod.id
            ? {
                ...l,
                qty: nextQty,
                unitPrice: l.customPrice ? l.unitPrice : resolved.unitPrice,
              }
            : l
        );
      }
      if (maxAvail < 1) {
        setEditError(`Stok "${prod.name}" di cabang ini sedang habis (0 ${prod.unit}).`);
        return prev;
      }
      const resolved = resolveItemPrice(prod, 1, tier, editPriceMode);
      return [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          qty: 1,
          unitPrice: resolved.unitPrice,
          customPrice: false,
        },
      ];
    });
    setEditProductSearch('');
    setEditError(null);
  };

  const handleUpdateEditQty = (productId: string, nextQty: number) => {
    const safeQty = Math.max(1, Math.round(nextQty || 1));
    const maxAvail = getMaxAvailableStock(productId);
    const cappedQty = maxAvail > 0 ? Math.min(safeQty, maxAvail) : safeQty;
    const tier = getMemberTierById(editMemberId);
    const prod = productMap.get(productId);

    setEditItems((prev) =>
      prev.map((line) => {
        if (line.productId !== productId) return line;
        const resolved = prod ? resolveItemPrice(prod, cappedQty, tier, editPriceMode) : null;
        return {
          ...line,
          qty: cappedQty,
          unitPrice: !line.customPrice && resolved ? resolved.unitPrice : line.unitPrice,
        };
      })
    );
  };

  const handleUpdateEditUnitPrice = (productId: string, price: number) => {
    const safePrice = Math.max(0, Math.round(price || 0));
    setEditItems((prev) =>
      prev.map((line) =>
        line.productId === productId
          ? { ...line, unitPrice: safePrice, customPrice: true }
          : line
      )
    );
  };

  const handleRemoveEditItem = (productId: string) => {
    setEditItems((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.productId !== productId)));
  };

  const editPreview = useMemo(() => {
    const subtotal = editItems.reduce((sum, l) => sum + Math.round(l.unitPrice * l.qty), 0);
    const safeExtraDiscount = Math.min(subtotal, Math.max(0, Math.round(editExtraDiscount || 0)));
    const taxableBase = Math.max(0, subtotal - safeExtraDiscount);
    const ppnRate = editApplyPpn ? (store.taxRate > 0 ? store.taxRate : 11) : 0;
    const taxAmount = editApplyPpn ? Math.round((taxableBase * ppnRate) / 100) : 0;
    const grandTotal = taxableBase + taxAmount;
    const prevGrandTotal = editTarget?.grandTotal || 0;
    const diffFromPrev = grandTotal - prevGrandTotal;
    const effectivePaid = editPaymentMethod === 'cash' ? Math.max(0, Math.round(editAmountPaid || 0)) : grandTotal;
    const changeAmount = Math.max(0, effectivePaid - grandTotal);
    const isCashUnderpaid = editPaymentMethod === 'cash' && effectivePaid < grandTotal;
    return {
      subtotal,
      safeExtraDiscount,
      ppnRate,
      taxAmount,
      grandTotal,
      prevGrandTotal,
      diffFromPrev,
      effectivePaid,
      changeAmount,
      isCashUnderpaid,
    };
  }, [editItems, editExtraDiscount, editApplyPpn, store.taxRate, editTarget, editPaymentMethod, editAmountPaid]);

  const handleSaveEdit = async () => {
    if (!editTarget || editItems.length === 0) return;
    if (editPreview.isCashUnderpaid) {
      setEditError('Nominal tunai yang dibayarkan masih kurang dari total tagihan baru.');
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      const updated = await updateTransactionApi(editTarget.id, {
        items: editItems.map((l) => ({
          productId: l.productId,
          qty: l.qty,
          unitPrice: l.unitPrice,
        })),
        memberId: editMemberId,
        priceMode: editPriceMode,
        extraDiscount: editPreview.safeExtraDiscount,
        applyPpn: editApplyPpn,
        paymentMethod: editPaymentMethod,
        amountPaid: editPreview.effectivePaid,
        notes: editNotes.trim(),
        editReason: editReason.trim(),
      });
      await onRefreshState();
      setEditTarget(null);
      setActionNotice(
        `Perubahan nota ${updated.transaction.invoiceNumber} berhasil disimpan (${formatRupiah(updated.transaction.grandTotal)}).`
      );
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan transaksi.');
    } finally {
      setEditSaving(false);
    }
  };

  useEffect(() => {
    if (!actionNotice) return;
    const timer = window.setTimeout(() => setActionNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [actionNotice]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Data Penjualan
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Periode {periodLabel} · {activeCashierLabel} · {activeBranchLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 whitespace-nowrap transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Filter
          </button>
          <button
            type="button"
            onClick={handlePreviewSalesPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-brand-700"
          >
            <FileText className="h-4 w-4" />
            Pratinjau Laporan PDF
          </button>
        </div>
      </div>

      {actionNotice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{actionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label="Tutup notifikasi"
            className="rounded p-0.5 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Filter Panel */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620] space-y-3.5">
        {/* Quick Date Presets + Custom Date Range */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-800 dark:bg-zinc-900">
            {(
              [
                ['today', 'Hari Ini'],
                ['yesterday', 'Kemarin'],
                ['7d', '7 Hari'],
                ['month', 'Bulan Ini'],
                ['all', 'Semua Tanggal'],
              ] as Array<[Exclude<QuickDatePreset, 'custom'>, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyPreset(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  datePreset === key
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
              <Calendar className="h-3.5 w-3.5 text-zinc-400" />
              <input
                type="date"
                aria-label="Tanggal mulai"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setDatePreset('custom');
                }}
                className="bg-transparent font-mono text-xs text-zinc-800 focus:outline-none dark:text-zinc-100"
              />
              <span className="text-xs text-zinc-400">s/d</span>
              <input
                type="date"
                aria-label="Tanggal akhir"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setDatePreset('custom');
                }}
                className="bg-transparent font-mono text-xs text-zinc-800 focus:outline-none dark:text-zinc-100"
              />
            </div>
          </div>
        </div>

        {/* Search + Cashier + Branch + Payment + Status + Tax Filters */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <div className="relative lg:col-span-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nota, pelanggan, kasir, barang..."
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-brand-600 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-950"
            />
          </div>

          <div className="relative lg:col-span-3">
            <UserCheck className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-brand-700 dark:text-brand-500" />
            <select
              aria-label="Filter berdasarkan kasir"
              value={cashierFilter}
              onChange={(e) => setCashierFilter(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-8 pr-3 text-xs font-semibold text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
            >
              <option value="all">Semua Kasir ({cashierOptions.length})</option>
              {cashierOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  Kasir: {c.name}
                </option>
              ))}
            </select>
          </div>

          {!isBranchLocked && (
            <div className="relative lg:col-span-2">
              <Building2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <select
                aria-label="Filter berdasarkan cabang"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-8 pr-2.5 text-xs font-medium text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
              >
                <option value="all">Semua Cabang</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <select
            aria-label="Filter metode pembayaran"
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value as 'all' | PaymentMethod)}
            className={`${isBranchLocked ? 'lg:col-span-2' : 'lg:col-span-2'} rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100`}
          >
            <option value="all">Semua Metode</option>
            <option value="cash">Tunai</option>
            <option value="qris">QRIS</option>
            <option value="transfer">Transfer Bank</option>
            <option value="card">Kartu</option>
            <option value="credit">Tempo / Piutang B2B</option>
          </select>

          <select
            aria-label="Filter status & pajak"
            value={`${statusFilter}|${taxFilter}`}
            onChange={(e) => {
              const [st, tx] = e.target.value.split('|');
              setStatusFilter(st as 'all' | 'completed' | 'voided');
              setTaxFilter(tx as 'all' | 'ppn' | 'non_ppn');
            }}
            className={`${isBranchLocked ? 'lg:col-span-4' : 'lg:col-span-2'} rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100`}
          >
            <option value="all|all">Semua Status &amp; Pajak</option>
            <option value="completed|all">Selesai Saja</option>
            <option value="voided|all">Void / Batal Saja</option>
            <option value="completed|ppn">Selesai · PPN</option>
            <option value="completed|non_ppn">Selesai · Non PPN</option>
          </select>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Transaksi Selesai
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatNumber(summary.completedCount)}
          </div>
          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            {formatNumber(summary.totalItems)} item terjual
            {summary.voidedCount > 0 ? ` · ${summary.voidedCount} void` : ''}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Total Omzet Penjualan
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-brand-700 dark:text-brand-500">
            {formatRupiah(summary.totalRevenue)}
          </div>
          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            PPN {formatRupiah(summary.totalTax)} · Diskon {formatRupiah(summary.totalDiscount)}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Tunai vs Non-Tunai
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatRupiah(summary.cashRevenue)}
          </div>
          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            Non-Tunai: {formatRupiah(summary.nonCashRevenue)}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            {canViewProfit ? 'Laba Kotor' : 'Rata-rata per Nota'}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {canViewProfit
              ? formatRupiah(summary.totalProfit)
              : formatRupiah(
                  summary.completedCount > 0
                    ? Math.round(summary.totalRevenue / summary.completedCount)
                    : 0
                )}
          </div>
          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {canViewProfit ? 'Otomatis dihitung dari HPP' : 'Nilai rata-rata belanja'}
          </div>
        </div>
      </div>

      {/* Cashier Breakdown / Setoran Per Kasir */}
      {cashierSummary.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <div>
              <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Rekap Penjualan per Kasir
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Klik baris kasir untuk memfilter daftar transaksi di bawah.
              </p>
            </div>
            {cashierFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setCashierFilter('all')}
                className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-500 whitespace-nowrap"
              >
                Tampilkan Semua Kasir
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Nama Kasir</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Nota</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Item</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Tunai (Laci)</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Non-Tunai</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Total Omzet</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {cashierSummary.map((row) => {
                  const selected = cashierFilter === row.cashierId;
                  return (
                    <tr
                      key={row.cashierId}
                      onClick={() =>
                        setCashierFilter((prev) => (prev === row.cashierId ? 'all' : row.cashierId))
                      }
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? 'bg-brand-50/70 dark:bg-brand-900/25'
                          : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/40'
                      }`}
                    >
                      <td className="px-4 py-2.5 font-semibold text-zinc-900 dark:text-zinc-100">
                        {row.cashierName}
                        {selected && (
                          <span className="ml-2 text-[11px] font-medium text-brand-700 dark:text-brand-500">
                            (Aktif)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                        {formatNumber(row.txCount)}
                        {row.voidCount > 0 ? ` (${row.voidCount} void)` : ''}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                        {formatNumber(row.itemCount)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                        {formatRupiah(row.cashTotal)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                        {formatRupiah(row.nonCashTotal)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatRupiah(row.grandTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sales Transactions Table */}
      <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <ReceiptText className="h-4 w-4 text-zinc-500" />
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Daftar Transaksi Penjualan ({formatNumber(filteredTransactions.length)})
            </h2>
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
            Belum ada data penjualan yang cocok dengan filter tanggal, kasir, atau cabang yang dipilih.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Nota &amp; Waktu</th>
                  <th className="px-4 py-3 font-semibold">Cabang</th>
                  <th className="px-4 py-3 font-semibold">Kasir</th>
                  <th className="px-4 py-3 font-semibold">Pelanggan</th>
                  <th className="px-4 py-3 font-semibold">Item Dibeli</th>
                  <th className="px-4 py-3 font-semibold">Bayar &amp; Pajak</th>
                  <th className="px-4 py-3 text-right font-semibold">Total</th>
                  <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {filteredTransactions.map((tx) => {
                  const isVoid = tx.status === 'voided';
                  return (
                    <tr
                      key={tx.id}
                      className={`transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-900/40 ${
                        isVoid ? 'opacity-60' : ''
                      }`}
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {tx.invoiceNumber}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(tx.createdAt)}
                        </div>
                        {tx.editedBy && (
                          <div
                            className="text-[11px] text-amber-700 dark:text-amber-400"
                            title={tx.editedAt ? `Diedit pada ${formatDateTime(tx.editedAt)}` : undefined}
                          >
                            Diedit · {tx.editedBy}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-zinc-700 dark:text-zinc-300">
                        {tx.branchName || 'Toko Pusat'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-medium text-zinc-900 dark:text-zinc-100">
                        {tx.cashierName}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100">
                          {tx.memberName}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {MEMBER_TIER_LABELS[tx.memberTier]}
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <div className="truncate text-zinc-800 dark:text-zinc-200" title={tx.itemsSummary}>
                          {tx.itemsSummary}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                          {formatNumber(tx.itemCount)} item
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-zinc-800 dark:text-zinc-200">
                          {PAYMENT_METHOD_LABELS[tx.paymentMethod]}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {isVoid
                            ? 'Dibatalkan (Void)'
                            : tx.taxAmount > 0
                              ? `PPN ${tx.taxRate}%`
                              : 'Non PPN'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            isVoid
                              ? 'line-through text-rose-600 dark:text-rose-400'
                              : 'text-zinc-900 dark:text-zinc-100'
                          }`}
                        >
                          {formatRupiah(tx.grandTotal)}
                        </div>
                        {canViewProfit && !isVoid && (
                          <div className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            Laba {formatRupiah(tx.grossProfit)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedReceiptTx(tx)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Nota
                          </button>
                          <button
                            type="button"
                            title="Pratinjau Struk Thermal PDF"
                            onClick={() => exportReceiptPdf(store, tx)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Struk
                          </button>
                          <button
                            type="button"
                            title="Cetak Nota Besar (A4)"
                            onClick={() => exportLargeInvoicePdf(store, tx, 'a4')}
                            className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-brand-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-brand-800 hover:bg-brand-100 dark:border-brand-900 dark:bg-brand-950/40 dark:text-brand-300 dark:hover:bg-brand-900/50 cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Nota Besar
                          </button>
                          {canEdit && !isVoid && (
                            <button
                              type="button"
                              title="Edit Transaksi Penjualan"
                              onClick={() => openEditModal(tx)}
                              className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-brand-700 hover:bg-brand-50 dark:border-brand-900 dark:bg-zinc-900 dark:text-brand-400 dark:hover:bg-brand-950/40"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>
                          )}
                          {canVoid && !isVoid && (
                            <button
                              type="button"
                              title="Batalkan Transaksi (Void)"
                              onClick={() => {
                                setVoidTarget(tx);
                                setVoidReason('');
                                setVoidError(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:bg-zinc-900 dark:text-rose-400 dark:hover:bg-rose-950/30"
                            >
                              <Ban className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Receipt Preview & Thermal Print Modal */}
      {selectedReceiptTx && (
        <ReceiptModal
          store={store}
          transaction={selectedReceiptTx}
          onClose={() => setSelectedReceiptTx(null)}
        />
      )}

      {/* Void Confirmation Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-[#121620] space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Batalkan Transaksi (Void)
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Nota <span className="font-mono font-semibold">{voidTarget.invoiceNumber}</span> ·{' '}
                  {formatRupiah(voidTarget.grandTotal)}. Stok barang akan otomatis dikembalikan ke cabang{' '}
                  {voidTarget.branchName || 'asal'}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                aria-label="Tutup dialog"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {voidError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {voidError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Alasan Pembatalan
              </label>
              <input
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Contoh: Salah input item / batal beli"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmVoid}
                disabled={voiding}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {voiding ? 'Memproses...' : 'Konfirmasi Void'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Transaction Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620]">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Edit Transaksi ·{' '}
                  <span className="font-mono text-brand-700 dark:text-brand-400">
                    {editTarget.invoiceNumber}
                  </span>
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {editTarget.branchName || 'Toko Pusat'} · Kasir {editTarget.cashierName} ·{' '}
                  {formatDateTime(editTarget.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Tutup editor transaksi"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {editError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {editError}
                </div>
              )}

              {/* Member & Price Mode */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Pelanggan / Member
                  </label>
                  <select
                    value={editMemberId}
                    onChange={(e) => {
                      const nextMemberId = e.target.value;
                      setEditMemberId(nextMemberId);
                      setEditItems((prev) => repriceItems(prev, nextMemberId, editPriceMode));
                    }}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    <option value="">Pelanggan Umum (Walk-in)</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({MEMBER_TIER_LABELS[m.tier]})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Mode Harga
                  </label>
                  <select
                    value={editPriceMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as PriceMode;
                      setEditPriceMode(nextMode);
                      setEditItems((prev) => repriceItems(prev, editMemberId, nextMode));
                    }}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {(Object.keys(PRICE_MODE_LABELS) as PriceMode[]).map((mode) => (
                      <option key={mode} value={mode}>
                        {PRICE_MODE_LABELS[mode]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Quick Add Product */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Daftar Barang ({editItems.length} baris)
                  </label>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Stok cabang otomatis menyesuaikan selisih qty
                  </span>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={editProductSearch}
                    onChange={(e) => setEditProductSearch(e.target.value)}
                    placeholder="Tambah barang ke nota (cari nama, SKU, atau barcode)..."
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-8 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-brand-600 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-950"
                  />
                  {editProductSuggestions.length > 0 && (
                    <div className="absolute z-20 mt-1 w-full rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900 overflow-hidden">
                      {editProductSuggestions.map((prod) => {
                        const avail = getMaxAvailableStock(prod.id);
                        return (
                          <button
                            key={prod.id}
                            type="button"
                            onClick={() => handleAddEditProduct(prod)}
                            className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800 border-b border-zinc-100 last:border-b-0 dark:border-zinc-800"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                                {prod.name}
                              </div>
                              <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                {prod.sku} · Maks stok cabang: {formatNumber(avail)} {prod.unit}
                              </div>
                            </div>
                            <div className="shrink-0 font-mono font-semibold text-brand-700 dark:text-brand-400">
                              + {formatRupiah(prod.priceRetail)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Editable Line Items Table */}
                <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Barang</th>
                        <th className="px-3 py-2 text-center font-semibold">Qty</th>
                        <th className="px-3 py-2 text-right font-semibold">Harga Satuan</th>
                        <th className="px-3 py-2 text-right font-semibold">Subtotal</th>
                        <th className="px-2 py-2 text-right font-semibold"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                      {editItems.map((line) => {
                        const maxAvail = getMaxAvailableStock(line.productId);
                        return (
                          <tr key={line.productId} className="bg-white dark:bg-[#121620]">
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-zinc-900 dark:text-zinc-100">
                                {line.productName}
                              </div>
                              <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                {line.sku} · Maks {formatNumber(maxAvail)} {line.unit}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="mx-auto flex w-24 items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleUpdateEditQty(line.productId, line.qty - 1)}
                                  disabled={line.qty <= 1}
                                  className="rounded-lg border border-zinc-200 p-1 text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  max={Math.max(1, maxAvail)}
                                  value={line.qty}
                                  onChange={(e) =>
                                    handleUpdateEditQty(line.productId, Number(e.target.value))
                                  }
                                  className="w-11 rounded-lg border border-zinc-200 bg-zinc-50 py-1 text-center font-mono text-xs font-semibold tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleUpdateEditQty(line.productId, line.qty + 1)}
                                  disabled={line.qty >= maxAvail}
                                  className="rounded-lg border border-zinc-200 p-1 text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <input
                                type="number"
                                min={0}
                                step={100}
                                value={line.unitPrice}
                                onChange={(e) =>
                                  handleUpdateEditUnitPrice(line.productId, Number(e.target.value))
                                }
                                className="w-28 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-right font-mono text-xs font-semibold tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                              {formatRupiah(line.unitPrice * line.qty)}
                            </td>
                            <td className="px-2 py-2.5 text-right">
                              <button
                                type="button"
                                title="Hapus item"
                                disabled={editItems.length <= 1}
                                onClick={() => handleRemoveEditItem(line.productId)}
                                className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-rose-950/30 dark:hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Payment, Tax, Discount, Notes & Live Summary */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="space-y-3 lg:col-span-7">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Status Pajak
                      </label>
                      <div className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-700 dark:bg-zinc-900">
                        <button
                          type="button"
                          onClick={() => setEditApplyPpn(false)}
                          className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                            !editApplyPpn
                              ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                          }`}
                        >
                          Non PPN
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditApplyPpn(true)}
                          className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                            editApplyPpn
                              ? 'bg-brand-600 text-white'
                              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                          }`}
                        >
                          PPN {store.taxRate > 0 ? store.taxRate : 11}%
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Diskon Tambahan (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={editExtraDiscount}
                        onChange={(e) => setEditExtraDiscount(Math.max(0, Number(e.target.value)))}
                        className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Metode Pembayaran
                      </label>
                      <select
                        value={editPaymentMethod}
                        onChange={(e) => {
                          const nextMethod = e.target.value as PaymentMethod;
                          setEditPaymentMethod(nextMethod);
                          if (nextMethod === 'cash' && editAmountPaid < editPreview.grandTotal) {
                            setEditAmountPaid(editPreview.grandTotal);
                          }
                        }}
                        className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      >
                        <option value="cash">Tunai</option>
                        <option value="qris">QRIS</option>
                        <option value="transfer">Transfer Bank</option>
                        <option value="card">Kartu Debit/Kredit</option>
                      </select>
                    </div>

                    {editPaymentMethod === 'cash' && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                            Nominal Tunai (Rp)
                          </label>
                          <button
                            type="button"
                            onClick={() => setEditAmountPaid(editPreview.grandTotal)}
                            className="text-[11px] font-semibold text-brand-700 hover:underline dark:text-brand-400"
                          >
                            Uang Pas
                          </button>
                        </div>
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={editAmountPaid}
                          onChange={(e) => setEditAmountPaid(Math.max(0, Number(e.target.value)))}
                          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Alasan Perubahan (Tercatat di Riwayat Stok)
                    </label>
                    <input
                      type="text"
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      placeholder="Contoh: Koreksi jumlah buku / ganti metode bayar ke QRIS"
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Catatan Nota
                    </label>
                    <input
                      type="text"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Catatan tambahan pada struk..."
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>

                {/* Live Recalculated Summary */}
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900/60 lg:col-span-5 flex flex-col justify-between space-y-3">
                  <div className="space-y-2 text-xs">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                      Ringkasan Perubahan
                    </div>
                    <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
                      <span>Subtotal Barang</span>
                      <span className="font-mono tabular-nums">
                        {formatRupiah(editPreview.subtotal)}
                      </span>
                    </div>
                    {editPreview.safeExtraDiscount > 0 && (
                      <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                        <span>Diskon Tambahan</span>
                        <span className="font-mono tabular-nums">
                          -{formatRupiah(editPreview.safeExtraDiscount)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
                      <span>
                        {editApplyPpn ? `PPN (${editPreview.ppnRate}%)` : 'Pajak (Non PPN)'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatRupiah(editPreview.taxAmount)}
                      </span>
                    </div>

                    <div className="border-t border-zinc-200 pt-2 dark:border-zinc-700">
                      <div className="flex items-baseline justify-between">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          Total Baru
                        </span>
                        <span className="font-mono text-lg font-bold tabular-nums text-brand-700 dark:text-brand-400">
                          {formatRupiah(editPreview.grandTotal)}
                        </span>
                      </div>
                      <div className="mt-1 flex justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                        <span>Total Sebelumnya</span>
                        <span className="font-mono tabular-nums">
                          {formatRupiah(editPreview.prevGrandTotal)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex justify-between text-[11px]">
                        <span className="text-zinc-500 dark:text-zinc-400">Selisih</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            editPreview.diffFromPrev > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : editPreview.diffFromPrev < 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {editPreview.diffFromPrev > 0
                            ? `+${formatRupiah(editPreview.diffFromPrev)}`
                            : editPreview.diffFromPrev < 0
                              ? `-${formatRupiah(Math.abs(editPreview.diffFromPrev))}`
                              : 'Tetap (Rp 0)'}
                        </span>
                      </div>
                    </div>

                    {editPaymentMethod === 'cash' && (
                      <div className="border-t border-zinc-200 pt-2 dark:border-zinc-700">
                        {editPreview.isCashUnderpaid ? (
                          <div className="text-rose-600 dark:text-rose-400 font-medium">
                            Tunai kurang{' '}
                            <span className="font-mono font-bold tabular-nums">
                              {formatRupiah(editPreview.grandTotal - editPreview.effectivePaid)}
                            </span>
                          </div>
                        ) : (
                          <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
                            <span>Kembalian</span>
                            <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                              {formatRupiah(editPreview.changeAmount)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    Stok cabang {editTarget.branchName || 'Toko Pusat'}, total belanja, dan poin
                    member akan otomatis dikoreksi saat perubahan disimpan.
                  </p>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={editSaving || editItems.length === 0 || editPreview.isCashUnderpaid}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {editSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
