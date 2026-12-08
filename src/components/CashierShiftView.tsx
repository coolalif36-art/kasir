import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Play,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  AuthUser,
  BranchRecord,
  CASH_MOVEMENT_CATEGORY_LABELS,
  CASH_MOVEMENT_SOURCE_LABELS,
  CashMovementCategory,
  CashMovementRecord,
  CashMovementSource,
  CashMovementType,
  CashierShiftRecord,
  PAYMENT_METHOD_LABELS,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import {
  closeShiftApi,
  createCashMovementApi,
  deleteCashMovementApi,
  openShiftApi,
} from '../lib/apiClient';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import { exportShiftReportPdf } from '../lib/pdfReports';
import { printShiftClosingThermalWeb } from '../lib/webPrint';

interface CashierShiftViewProps {
  store: StoreConfig;
  currentUser: AuthUser;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  shifts: CashierShiftRecord[];
  transactions: TransactionRecord[];
  cashMovements: CashMovementRecord[];
  initialAction?: 'none' | 'close' | 'expense';
  onClearInitialAction?: () => void;
  onRefreshState: () => Promise<void>;
}

const EXPENSE_CATEGORIES: CashMovementCategory[] = [
  'operasional',
  'konsumsi',
  'transport',
  'belanja_kecil',
  'setor_pusat',
  'lainnya',
];

const CASH_IN_CATEGORIES: CashMovementCategory[] = ['tambah_modal', 'lainnya'];

function getShiftTransactions(
  shift: CashierShiftRecord,
  allTransactions: TransactionRecord[]
): TransactionRecord[] {
  const startTs = new Date(shift.openedAt).getTime();
  const endTs = new Date(shift.closedAt || new Date().toISOString()).getTime();
  return allTransactions.filter((tx) => {
    if (tx.status !== 'completed') return false;
    const txBranchId = tx.branchId || 'br_pusat';
    if (txBranchId !== shift.branchId) return false;
    if (tx.cashierId !== shift.cashierId) return false;
    const txTs = new Date(tx.createdAt).getTime();
    return txTs >= startTs && txTs <= endTs;
  });
}

function getShiftCashMovements(
  shift: CashierShiftRecord,
  allMovements: CashMovementRecord[]
): CashMovementRecord[] {
  const startTs = new Date(shift.openedAt).getTime();
  const endTs = new Date(shift.closedAt || new Date().toISOString()).getTime();
  return allMovements.filter((cm) => {
    if (cm.branchId !== shift.branchId) return false;
    if (cm.shiftId === shift.id) return true;
    if (!cm.shiftId && cm.actorId === shift.cashierId) {
      const cmTs = new Date(cm.createdAt).getTime();
      return cmTs >= startTs && cmTs <= endTs;
    }
    return false;
  });
}

export const CashierShiftView: React.FC<CashierShiftViewProps> = ({
  store,
  currentUser,
  branches,
  activeBranch,
  isBranchLocked,
  shifts,
  transactions,
  cashMovements,
  initialAction = 'none',
  onClearInitialAction,
  onRefreshState,
}) => {
  const [subTab, setSubTab] = useState<'shifts' | 'expenses' | 'sales'>('shifts');
  const [branchFilter, setBranchFilter] = useState<string>(isBranchLocked ? activeBranch.id : 'all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');

  // Cash movement filter state
  const [movSourceFilter, setMovSourceFilter] = useState<'all' | CashMovementSource>('all');
  const [movTypeFilter, setMovTypeFilter] = useState<'all' | CashMovementType>('all');
  const [movSearch, setMovSearch] = useState('');

  // Open shift modal
  const [openModal, setOpenModal] = useState(false);
  const [openingCash, setOpeningCash] = useState<string>('500000');
  const [openingNotes, setOpeningNotes] = useState('');
  const [submittingOpen, setSubmittingOpen] = useState(false);

  // Close shift + auto-print modal
  const [closeTarget, setCloseTarget] = useState<CashierShiftRecord | null>(null);
  const [actualCash, setActualCash] = useState<string>('');
  const [closingNotes, setClosingNotes] = useState('');
  const [autoPrintMode, setAutoPrintMode] = useState<'thermal' | 'pdf' | 'none'>('thermal');
  const [submittingClose, setSubmittingClose] = useState(false);

  // Cash movement modal (Pengeluaran / Saldo Keluar & Kas Masuk)
  const [expenseModal, setExpenseModal] = useState(false);
  const [movType, setMovType] = useState<CashMovementType>('expense');
  const [movSource, setMovSource] = useState<CashMovementSource>('drawer');
  const [movCategory, setMovCategory] = useState<CashMovementCategory>('operasional');
  const [movAmount, setMovAmount] = useState<string>('');
  const [movDescription, setMovDescription] = useState('');
  const [movRecipient, setMovRecipient] = useState('');
  const [submittingMov, setSubmittingMov] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const myOpenShift = useMemo(
    () =>
      shifts.find(
        (s) =>
          s.status === 'open' &&
          s.cashierId === currentUser.id &&
          s.branchId === activeBranch.id
      ) || null,
    [shifts, currentUser.id, activeBranch.id]
  );

  // Handle direct action shortcut from Terminal Kasir ("Kas Keluar" or "Tutup Kasir")
  useEffect(() => {
    if (initialAction === 'expense') {
      setErrorMsg(null);
      setMovType('expense');
      setMovSource(myOpenShift ? 'drawer' : 'petty_cash');
      setMovCategory('operasional');
      setMovAmount('');
      setMovDescription('');
      setMovRecipient('');
      setExpenseModal(true);
      onClearInitialAction?.();
    } else if (initialAction === 'close') {
      if (myOpenShift) {
        setCloseTarget(myOpenShift);
        setActualCash(String(myOpenShift.expectedCash));
        setClosingNotes('');
        setAutoPrintMode('thermal');
        setErrorMsg(null);
      } else {
        setOpenModal(true);
      }
      onClearInitialAction?.();
    }
  }, [initialAction, myOpenShift, onClearInitialAction]);

  const canCloseOthers = currentUser.role === 'owner' || currentUser.role === 'manager';

  const filteredShifts = useMemo(() => {
    const effectiveBranch = isBranchLocked ? activeBranch.id : branchFilter;
    return shifts.filter((s) => {
      if (effectiveBranch !== 'all' && s.branchId !== effectiveBranch) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      return true;
    });
  }, [shifts, isBranchLocked, activeBranch.id, branchFilter, statusFilter]);

  const filteredMovements = useMemo(() => {
    const effectiveBranch = isBranchLocked ? activeBranch.id : branchFilter;
    const q = movSearch.trim().toLowerCase();
    return cashMovements.filter((m) => {
      if (effectiveBranch !== 'all' && m.branchId !== effectiveBranch) return false;
      if (movSourceFilter !== 'all' && m.source !== movSourceFilter) return false;
      if (movTypeFilter !== 'all' && m.type !== movTypeFilter) return false;
      if (!q) return true;
      return (
        m.description.toLowerCase().includes(q) ||
        (m.recipient || '').toLowerCase().includes(q) ||
        m.actorName.toLowerCase().includes(q) ||
        (m.shiftNumber || '').toLowerCase().includes(q) ||
        CASH_MOVEMENT_CATEGORY_LABELS[m.category].toLowerCase().includes(q)
      );
    });
  }, [cashMovements, isBranchLocked, activeBranch.id, branchFilter, movSourceFilter, movTypeFilter, movSearch]);

  const activeShiftTransactions = useMemo(
    () => (myOpenShift ? getShiftTransactions(myOpenShift, transactions) : []),
    [myOpenShift, transactions]
  );

  const activeShiftMovements = useMemo(
    () => (myOpenShift ? getShiftCashMovements(myOpenShift, cashMovements) : []),
    [myOpenShift, cashMovements]
  );

  const movementSummary = useMemo(() => {
    let drawerOut = 0;
    let nonDrawerOut = 0;
    let drawerIn = 0;
    for (const m of filteredMovements) {
      if (m.type === 'expense') {
        if (m.source === 'drawer') drawerOut += m.amount;
        else nonDrawerOut += m.amount;
      } else if (m.source === 'drawer') {
        drawerIn += m.amount;
      }
    }
    return { drawerOut, nonDrawerOut, drawerIn, totalOut: drawerOut + nonDrawerOut };
  }, [filteredMovements]);

  const summary = useMemo(() => {
    const openCount = filteredShifts.filter((s) => s.status === 'open').length;
    const closed = filteredShifts.filter((s) => s.status === 'closed');
    const totalVariance = closed.reduce((sum, s) => sum + (s.variance || 0), 0);
    const totalCashSales = filteredShifts.reduce((sum, s) => sum + s.cashSalesTotal, 0);
    const totalNonCash = filteredShifts.reduce((sum, s) => sum + s.nonCashSalesTotal, 0);
    const totalDrawerOut = filteredShifts.reduce((sum, s) => sum + (s.drawerExpenseTotal || 0), 0);
    return {
      openCount,
      closedCount: closed.length,
      totalVariance,
      totalCashSales,
      totalNonCash,
      totalDrawerOut,
    };
  }, [filteredShifts]);

  const handleOpenExpenseModal = (defaultType: CashMovementType = 'expense') => {
    setErrorMsg(null);
    setMovType(defaultType);
    setMovSource(myOpenShift ? 'drawer' : 'petty_cash');
    setMovCategory(defaultType === 'cash_in' ? 'tambah_modal' : 'operasional');
    setMovAmount('');
    setMovDescription('');
    setMovRecipient('');
    setExpenseModal(true);
  };

  const handleCreateCashMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingMov(true);
    setErrorMsg(null);
    try {
      const amount = Math.round(Number(movAmount) || 0);
      if (amount <= 0) {
        throw new Error('Nominal harus lebih dari Rp 0.');
      }
      if (movDescription.trim().length < 3) {
        throw new Error('Isi keterangan peruntukan minimal 3 karakter.');
      }
      const res = await createCashMovementApi({
        branchId: activeBranch.id,
        shiftId: myOpenShift?.id,
        type: movType,
        source: movSource,
        category: movCategory,
        amount,
        description: movDescription.trim(),
        recipient: movRecipient.trim() || undefined,
      });
      await onRefreshState();
      setExpenseModal(false);
      setNotice(
        `${res.movement.type === 'expense' ? 'Pengeluaran' : 'Kas Masuk'} ${formatRupiah(
          res.movement.amount
        )} (${CASH_MOVEMENT_SOURCE_LABELS[res.movement.source]}) berhasil dicatat untuk "${
          res.movement.description
        }".`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mencatat pengeluaran / mutasi kas.');
    } finally {
      setSubmittingMov(false);
    }
  };

  const handleDeleteMovement = async (movement: CashMovementRecord) => {
    setErrorMsg(null);
    try {
      await deleteCashMovementApi(movement.id);
      await onRefreshState();
      setNotice(`Catatan "${movement.description}" (${formatRupiah(movement.amount)}) dihapus.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus catatan mutasi.');
    }
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingOpen(true);
    setErrorMsg(null);
    try {
      const res = await openShiftApi({
        branchId: activeBranch.id,
        openingCash: Math.max(0, Number(openingCash) || 0),
        openingNotes: openingNotes.trim(),
      });
      await onRefreshState();
      setOpenModal(false);
      setOpeningNotes('');
      setNotice(`Shift ${res.shift.shiftNumber} berhasil dibuka di ${res.shift.branchName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuka shift kasir.');
    } finally {
      setSubmittingOpen(false);
    }
  };

  const handleStartClose = (shift: CashierShiftRecord) => {
    setCloseTarget(shift);
    setActualCash(String(shift.expectedCash));
    setClosingNotes('');
    setAutoPrintMode('thermal');
    setErrorMsg(null);
  };

  const handlePrintShiftThermal = (shift: CashierShiftRecord) => {
    const movs = getShiftCashMovements(shift, cashMovements);
    void printShiftClosingThermalWeb({
      store,
      shift,
      cashMovements: movs,
    });
  };

  const handlePrintShiftPdf = (shift: CashierShiftRecord) => {
    const txs = getShiftTransactions(shift, transactions);
    const movs = getShiftCashMovements(shift, cashMovements);
    exportShiftReportPdf({
      store,
      operatorName: currentUser.displayName,
      shift,
      transactions: txs,
      cashMovements: movs,
    });
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closeTarget) return;
    setSubmittingClose(true);
    setErrorMsg(null);
    try {
      const res = await closeShiftApi(closeTarget.id, {
        actualCash: Math.max(0, Number(actualCash) || 0),
        closingNotes: closingNotes.trim(),
      });
      const closedShift = res.shift;
      const shiftTxs = getShiftTransactions(closedShift, transactions);
      const shiftMovs = getShiftCashMovements(closedShift, cashMovements);

      await onRefreshState();
      setCloseTarget(null);
      setNotice(
        `Kasir ${closedShift.cashierName} berhasil tutup shift (${closedShift.shiftNumber}). Selisih kas: ${
          (closedShift.variance || 0) === 0
            ? 'Rp 0 (Sesuai)'
            : `${(closedShift.variance || 0) > 0 ? '+' : '-'}${formatRupiah(
                Math.abs(closedShift.variance || 0)
              )}`
        }.`
      );

      if (autoPrintMode === 'thermal') {
        void printShiftClosingThermalWeb({
          store,
          shift: closedShift,
          cashMovements: shiftMovs,
        });
      } else if (autoPrintMode === 'pdf') {
        exportShiftReportPdf({
          store,
          operatorName: currentUser.displayName,
          shift: closedShift,
          transactions: shiftTxs,
          cashMovements: shiftMovs,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menutup shift kasir.');
    } finally {
      setSubmittingClose(false);
    }
  };

  const liveVariancePreview = closeTarget
    ? Math.round(Number(actualCash) || 0) - closeTarget.expectedCash
    : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Shift, Tutup Kasir &amp; Pengeluaran Kas
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Cabang aktif: {activeBranch.name} · Catat kas keluar/masuk, cek penjualan kasir, lalu tutup shift &amp; cetak laporan sekaligus
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleOpenExpenseModal('expense')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/50 whitespace-nowrap"
          >
            <ArrowUpCircle className="h-3.5 w-3.5" />
            Catat Kas Keluar
          </button>

          {myOpenShift ? (
            <button
              type="button"
              onClick={() => handleStartClose(myOpenShift)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5" />
              Tutup Kasir &amp; Cetak
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setOpenModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Buka Shift Kasir
            </button>
          )}
        </div>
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

      {errorMsg && !openModal && !closeTarget && !expenseModal && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} aria-label="Tutup">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Active Shift Command Card */}
      {myOpenShift ? (
        <div className="rounded-2xl border border-brand-200 bg-brand-50/40 p-5 dark:border-brand-900/60 dark:bg-brand-950/20 space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-400">
                Shift Kasir Sedang Aktif · {myOpenShift.shiftNumber}
              </div>
              <div className="mt-0.5 text-sm font-bold text-zinc-900 dark:text-white">
                {myOpenShift.cashierName} · {myOpenShift.branchName}
              </div>
              <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                Dibuka: {formatDateTime(myOpenShift.openedAt)} · {formatNumber(myOpenShift.transactionCount)} nota penjualan · {formatNumber(activeShiftMovements.length)} mutasi kas
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleOpenExpenseModal('cash_in')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-zinc-900 dark:text-emerald-300 dark:hover:bg-emerald-950/30 whitespace-nowrap"
              >
                <ArrowDownCircle className="h-3.5 w-3.5" />
                Kas Masuk
              </button>
              <button
                type="button"
                onClick={() => handlePrintShiftThermal(myOpenShift)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5" />
                Struk Shift
              </button>
              <button
                type="button"
                onClick={() => handlePrintShiftPdf(myOpenShift)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5" />
                Laporan PDF
              </button>
              <button
                type="button"
                onClick={() => handleStartClose(myOpenShift)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5" />
                Tutup Kasir &amp; Cetak
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-xl border border-zinc-200/80 bg-white p-3.5 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Modal Awal Laci</div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatRupiah(myOpenShift.openingCash)}
              </div>
              {(myOpenShift.drawerCashInTotal || 0) > 0 && (
                <div className="mt-0.5 text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                  + Kas Masuk {formatRupiah(myOpenShift.drawerCashInTotal || 0)}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-white p-3.5 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Penjualan Tunai</div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                +{formatRupiah(myOpenShift.cashSalesTotal)}
              </div>
              {myOpenShift.receivableCashTotal > 0 && (
                <div className="mt-0.5 text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                  + DP/Piutang {formatRupiah(myOpenShift.receivableCashTotal)}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-white p-3.5 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Pengeluaran Laci</div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums text-rose-600 dark:text-rose-400">
                -{formatRupiah((myOpenShift.drawerExpenseTotal || 0) + myOpenShift.cashRefundTotal)}
              </div>
              <div className="mt-0.5 text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                Kas Keluar {formatRupiah(myOpenShift.drawerExpenseTotal || 0)}
                {myOpenShift.cashRefundTotal > 0
                  ? ` · Retur ${formatRupiah(myOpenShift.cashRefundTotal)}`
                  : ''}
              </div>
            </div>

            <div className="rounded-xl border border-brand-300 bg-white p-3.5 dark:border-brand-700 dark:bg-[#121620]">
              <div className="text-[11px] font-semibold text-brand-700 dark:text-brand-400">
                Kas Seharusnya di Laci
              </div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums text-brand-700 dark:text-brand-400">
                {formatRupiah(myOpenShift.expectedCash)}
              </div>
              <div className="mt-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                Acuan hitung fisik tutup kasir
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-white p-3.5 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Non-Tunai &amp; Tempo</div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatRupiah(myOpenShift.nonCashSalesTotal + (myOpenShift.creditSalesTotal || 0))}
              </div>
              <div className="mt-0.5 text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                Non-Laci Out: {formatRupiah(myOpenShift.nonDrawerExpenseTotal || 0)}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-dashed border-zinc-300 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-700 dark:bg-[#121620]">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Belum Ada Shift Kasir Aktif di {activeBranch.name}
              </div>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Buka shift dengan modal awal laci sebelum mulai transaksi agar rekap penjualan kasir, kas keluar laci, dan tutup kasir terhitung otomatis.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setOpenModal(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            Buka Shift Sekarang
          </button>
        </div>
      )}

      {/* Sub-Tabs Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('shifts')}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === 'shifts'
                ? 'border-brand-700 bg-brand-700 text-white'
                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-[#121620] dark:text-zinc-300'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            Riwayat Shift &amp; Tutup Kasir ({filteredShifts.length})
          </button>

          <button
            type="button"
            onClick={() => setSubTab('expenses')}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === 'expenses'
                ? 'border-brand-700 bg-brand-700 text-white'
                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-[#121620] dark:text-zinc-300'
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            Pengeluaran &amp; Mutasi Kas ({filteredMovements.length})
          </button>

          {myOpenShift && (
            <button
              type="button"
              onClick={() => setSubTab('sales')}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                subTab === 'sales'
                  ? 'border-brand-700 bg-brand-700 text-white'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-[#121620] dark:text-zinc-300'
              }`}
            >
              <ReceiptText className="h-3.5 w-3.5" />
              Penjualan Shift Aktif ({activeShiftTransactions.length})
            </button>
          )}
        </div>

        {!isBranchLocked && (
          <select
            aria-label="Filter cabang"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-800 dark:border-zinc-800 dark:bg-[#121620] dark:text-zinc-200"
          >
            <option value="all">Semua Cabang</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* ================================================================= */}
      {/* SUB-TAB 1: RIWAYAT SHIFT & TUTUP KASIR                            */}
      {/* ================================================================= */}
      {subTab === 'shifts' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Shift Aktif / Selesai</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {summary.openCount} / {summary.closedCount}
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Total Penjualan Tunai</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatRupiah(summary.totalCashSales)}
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Total Kas Keluar Laci</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {formatRupiah(summary.totalDrawerOut)}
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Akumulasi Selisih Kas</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  summary.totalVariance === 0
                    ? 'text-zinc-900 dark:text-zinc-100'
                    : summary.totalVariance > 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {summary.totalVariance > 0 ? '+' : ''}
                {formatRupiah(summary.totalVariance)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Daftar Shift &amp; Berita Acara Tutup Kasir
              </div>
              <select
                aria-label="Filter status shift"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'open' | 'closed')}
                className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              >
                <option value="all">Semua Status</option>
                <option value="open">Sedang Aktif</option>
                <option value="closed">Sudah Ditutup</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Shift &amp; Waktu</th>
                    <th className="px-4 py-3">Kasir &amp; Cabang</th>
                    <th className="px-4 py-3 text-right">Omzet Shift</th>
                    <th className="px-4 py-3 text-right">Kas Keluar Laci</th>
                    <th className="px-4 py-3 text-right">Kas Sistem</th>
                    <th className="px-4 py-3 text-right">Kas Fisik &amp; Selisih</th>
                    <th className="px-4 py-3 text-right">Aksi / Cetak</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                  {filteredShifts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                        Belum ada data shift kasir.
                      </td>
                    </tr>
                  ) : (
                    filteredShifts.map((s) => {
                      const canClose =
                        s.status === 'open' && (s.cashierId === currentUser.id || canCloseOthers);
                      const gross =
                        s.grossSalesTotal ??
                        s.cashSalesTotal + s.nonCashSalesTotal + (s.creditSalesTotal || 0);
                      return (
                        <tr key={s.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/30">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                              {s.shiftNumber}
                            </div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
                              {formatDateTime(s.openedAt)}
                              {s.closedAt ? ` → ${formatDateTime(s.closedAt)}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                              {s.cashierName}
                            </div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {s.branchName} ·{' '}
                              <span
                                className={
                                  s.status === 'open'
                                    ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                    : 'text-zinc-500'
                                }
                              >
                                {s.status === 'open' ? 'Aktif' : 'Ditutup'}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                              {formatRupiah(gross)}
                            </div>
                            <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                              {formatNumber(s.transactionCount)} nota · Tunai {formatRupiah(s.cashSalesTotal)}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap text-rose-600 dark:text-rose-400">
                            {(s.drawerExpenseTotal || 0) > 0
                              ? `-${formatRupiah(s.drawerExpenseTotal || 0)}`
                              : 'Rp 0'}
                            {(s.nonDrawerExpenseTotal || 0) > 0 && (
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                Non-laci {formatRupiah(s.nonDrawerExpenseTotal || 0)}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-zinc-900 dark:text-zinc-100">
                            {formatRupiah(s.expectedCash)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div>
                              {s.actualCash !== null ? formatRupiah(s.actualCash) : '—'}
                            </div>
                            {s.variance !== null && (
                              <div
                                className={`text-[11px] font-semibold ${
                                  s.variance === 0
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : s.variance > 0
                                      ? 'text-sky-700 dark:text-sky-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {s.variance === 0
                                  ? 'Pas (Rp 0)'
                                  : `${s.variance > 0 ? '+' : '-'}${formatRupiah(Math.abs(s.variance))}`}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handlePrintShiftThermal(s)}
                                title="Cetak Struk Thermal Tutup Kasir"
                                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                              >
                                <Printer className="h-3.5 w-3.5" />
                                Struk
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePrintShiftPdf(s)}
                                title="Pratinjau & Cetak Laporan PDF A4 Lengkap"
                                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                PDF
                              </button>
                              {canClose && (
                                <button
                                  type="button"
                                  onClick={() => handleStartClose(s)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-700"
                                >
                                  <Lock className="h-3 w-3" />
                                  Tutup
                                </button>
                              )}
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
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: PENGELUARAN & MUTASI KAS (KAS LACI / BANK / KAS KECIL) */}
      {/* ================================================================= */}
      {subTab === 'expenses' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Pengeluaran dari Kas Laci</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {formatRupiah(movementSummary.drawerOut)}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                Otomatis memotong saldo laci kasir
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Pengeluaran Bank / Brankas</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {formatRupiah(movementSummary.nonDrawerOut)}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                Tidak mengurangi uang fisik di laci
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Total Semua Pengeluaran</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatRupiah(movementSummary.totalOut)}
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Kas Masuk / Tambah Modal</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                +{formatRupiah(movementSummary.drawerIn)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-zinc-200 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={movSearch}
                  onChange={(e) => setMovSearch(e.target.value)}
                  placeholder="Cari keterangan, penerima, atau kasir..."
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-1.5 pl-8 pr-3 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter tipe mutasi"
                  value={movTypeFilter}
                  onChange={(e) => setMovTypeFilter(e.target.value as 'all' | CashMovementType)}
                  className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="all">Semua Tipe</option>
                  <option value="expense">Pengeluaran / Kas Keluar</option>
                  <option value="cash_in">Kas Masuk / Tambah Modal</option>
                </select>
                <select
                  aria-label="Filter sumber dana"
                  value={movSourceFilter}
                  onChange={(e) => setMovSourceFilter(e.target.value as 'all' | CashMovementSource)}
                  className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="all">Semua Sumber Dana</option>
                  <option value="drawer">Kas Laci Kasir</option>
                  <option value="bank_transfer">Rekening Bank / Transfer</option>
                  <option value="petty_cash">Kas Kecil / Brankas Toko</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleOpenExpenseModal('expense')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Catat Baru
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Waktu</th>
                    <th className="px-4 py-3">Tipe &amp; Sumber Dana</th>
                    <th className="px-4 py-3">Kategori &amp; Peruntukan (Untuk Apa)</th>
                    <th className="px-4 py-3">Kasir / Shift</th>
                    <th className="px-4 py-3 text-right">Nominal</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                  {filteredMovements.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                        Belum ada catatan pengeluaran atau mutasi kas. Klik &ldquo;Catat Kas Keluar&rdquo; untuk menambahkan.
                      </td>
                    </tr>
                  ) : (
                    filteredMovements.map((m) => {
                      const linkedShift = m.shiftId ? shifts.find((s) => s.id === m.shiftId) : undefined;
                      const isLockedClosed = linkedShift?.status === 'closed';
                      const canDelete =
                        !isLockedClosed && (m.actorId === currentUser.id || canCloseOthers);
                      return (
                        <tr key={m.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/30">
                          <td className="px-4 py-3 font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                            {formatDateTime(m.createdAt)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div
                              className={`font-semibold ${
                                m.type === 'expense'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {m.type === 'expense' ? 'Kas Keluar' : 'Kas Masuk'}
                            </div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {CASH_MOVEMENT_SOURCE_LABELS[m.source]}
                            </div>
                          </td>
                          <td className="px-4 py-3 max-w-md">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                              {m.description}
                            </div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {CASH_MOVEMENT_CATEGORY_LABELS[m.category].split(' (')[0]}
                              {m.recipient ? ` · Pihak: ${m.recipient}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-medium text-zinc-800 dark:text-zinc-200">
                              {m.actorName}
                            </div>
                            <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                              {m.shiftNumber ? `${m.shiftNumber} · ` : ''}
                              {m.branchName}
                            </div>
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              m.type === 'expense'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {m.type === 'expense' ? '-' : '+'}
                            {formatRupiah(m.amount)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {canDelete ? (
                              <button
                                type="button"
                                onClick={() => handleDeleteMovement(m)}
                                title="Hapus catatan"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : (
                              <span className="text-[10px] text-zinc-400">Terkunci</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: PENJUALAN SHIFT AKTIF KASIR                            */}
      {/* ================================================================= */}
      {subTab === 'sales' && myOpenShift && (
        <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <div>
              <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Daftar Penjualan Kasir — {myOpenShift.shiftNumber}
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Semua transaksi selesai milik {myOpenShift.cashierName} sejak {formatDateTime(myOpenShift.openedAt)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePrintShiftThermal(myOpenShift)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Struk
              </button>
              <button
                type="button"
                onClick={() => handlePrintShiftPdf(myOpenShift)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800"
              >
                <FileText className="h-3.5 w-3.5" />
                Laporan PDF
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200 bg-zinc-50 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-3">No Nota</th>
                  <th className="px-4 py-3">Waktu</th>
                  <th className="px-4 py-3">Pelanggan</th>
                  <th className="px-4 py-3">Metode Bayar</th>
                  <th className="px-4 py-3 text-right">Item</th>
                  <th className="px-4 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                {activeShiftTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                      Belum ada transaksi penjualan pada shift ini.
                    </td>
                  </tr>
                ) : (
                  activeShiftTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/30">
                      <td className="px-4 py-3 font-mono font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                        {tx.invoiceNumber}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                        {formatDateTime(tx.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-zinc-800 dark:text-zinc-200">{tx.memberName}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-zinc-700 dark:text-zinc-300">
                        {PAYMENT_METHOD_LABELS[tx.paymentMethod]}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                        {formatNumber(tx.itemCount)} pcs
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                        {formatRupiah(tx.grandTotal)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 1: BUKA SHIFT KASIR                                         */}
      {/* ================================================================= */}
      {openModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  Buka Shift Kasir Baru
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {currentUser.displayName} · {activeBranch.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpenModal(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleOpenShift} className="space-y-4 p-5">
              {errorMsg && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Modal Awal di Laci Kas (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  required
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2.5 font-mono text-base font-bold text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Uang tunai pecahan kembalian yang diletakkan di laci sebelum mulai transaksi.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Catatan Pembukaan (Opsional)
                </label>
                <input
                  type="text"
                  value={openingNotes}
                  onChange={(e) => setOpeningNotes(e.target.value)}
                  placeholder="Contoh: Shift Pagi, pecahan lengkap"
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setOpenModal(false)}
                  className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingOpen}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                >
                  <Play className="h-3.5 w-3.5" />
                  {submittingOpen ? 'Membuka...' : 'Buka Shift Sekarang'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 2: CATAT PENGELUARAN / SALDO KELUAR & KAS MASUK             */}
      {/* ================================================================= */}
      {expenseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  Catat Pengeluaran / Mutasi Kas
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {activeBranch.name}
                  {myOpenShift ? ` · Terhubung otomatis ke ${myOpenShift.shiftNumber}` : ' · Tanpa shift aktif'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpenseModal(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCashMovement} className="space-y-4 p-5">
              {errorMsg && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              {/* Type Switcher */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMovType('expense');
                    setMovCategory('operasional');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                    movType === 'expense'
                      ? 'border-rose-600 bg-rose-600 text-white'
                      : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                  }`}
                >
                  <ArrowUpCircle className="h-4 w-4" />
                  Pengeluaran / Kas Keluar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMovType('cash_in');
                    setMovSource('drawer');
                    setMovCategory('tambah_modal');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                    movType === 'cash_in'
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                  }`}
                >
                  <ArrowDownCircle className="h-4 w-4" />
                  Kas Masuk / Tambah Modal
                </button>
              </div>

              {/* Source of Funds */}
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  {movType === 'expense' ? 'Sumber Saldo / Uang Diambil Dari' : 'Tujuan Kas Masuk'}
                </label>
                <select
                  value={movSource}
                  onChange={(e) => setMovSource(e.target.value as CashMovementSource)}
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-medium text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  <option value="drawer">
                    Kas Laci Kasir (Otomatis mengubah hitung fisik laci shift)
                  </option>
                  {movType === 'expense' && (
                    <>
                      <option value="bank_transfer">
                        Rekening Bank / Transfer (Tidak mengurangi uang fisik laci)
                      </option>
                      <option value="petty_cash">
                        Kas Kecil / Brankas Toko (Tidak mengurangi uang fisik laci)
                      </option>
                    </>
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Kategori
                  </label>
                  <select
                    value={movCategory}
                    onChange={(e) => setMovCategory(e.target.value as CashMovementCategory)}
                    className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {(movType === 'expense' ? EXPENSE_CATEGORIES : CASH_IN_CATEGORIES).map((cat) => (
                      <option key={cat} value={cat}>
                        {CASH_MOVEMENT_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Nominal (Rp)
                  </label>
                  <input
                    type="number"
                    min={100}
                    step={500}
                    required
                    placeholder="Contoh: 50000"
                    value={movAmount}
                    onChange={(e) => setMovAmount(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 px-3 py-2 font-mono text-sm font-bold text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Keterangan / Peruntukan (Untuk Apa) *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  placeholder={
                    movType === 'expense'
                      ? 'Contoh: Beli 3 rol kertas struk 80mm / Bayar kurir antar buku SDN 02'
                      : 'Contoh: Tambah uang receh Rp 5.000 & Rp 10.000 dari brankas'
                  }
                  value={movDescription}
                  onChange={(e) => setMovDescription(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Penerima / Pihak Terkait (Opsional)
                </label>
                <input
                  type="text"
                  placeholder="Contoh: Pak Budi (Kurir) / Toko Plastik Makmur"
                  value={movRecipient}
                  onChange={(e) => setMovRecipient(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setExpenseModal(false)}
                  className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingMov}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-60 ${
                    movType === 'expense'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  <Wallet className="h-3.5 w-3.5" />
                  {submittingMov
                    ? 'Menyimpan...'
                    : movType === 'expense'
                      ? 'Simpan Pengeluaran'
                      : 'Simpan Kas Masuk'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 3: TUTUP KASIR & CETAK LAPORAN SEKALIGUS                    */}
      {/* ================================================================= */}
      {closeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] my-auto">
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  Tutup Kasir &amp; Cetak Laporan — {closeTarget.shiftNumber}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {closeTarget.cashierName} · {closeTarget.branchName} · {formatNumber(closeTarget.transactionCount)} transaksi
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCloseTarget(null)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCloseShift} className="space-y-4 p-5">
              {errorMsg && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              {/* Breakdown Box */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 text-xs space-y-1.5 dark:border-zinc-800 dark:bg-zinc-900/60">
                <div className="flex justify-between">
                  <span className="text-zinc-500 dark:text-zinc-400">Modal Awal Laci</span>
                  <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatRupiah(closeTarget.openingCash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500 dark:text-zinc-400">(+) Penjualan Tunai</span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    +{formatRupiah(closeTarget.cashSalesTotal)}
                  </span>
                </div>
                {closeTarget.receivableCashTotal > 0 && (
                  <div className="flex justify-between">
                    <span className="text-zinc-500 dark:text-zinc-400">(+) DP / Cicilan Piutang Tunai</span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      +{formatRupiah(closeTarget.receivableCashTotal)}
                    </span>
                  </div>
                )}
                {(closeTarget.drawerCashInTotal || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-zinc-500 dark:text-zinc-400">(+) Kas Masuk / Tambah Modal Laci</span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      +{formatRupiah(closeTarget.drawerCashInTotal || 0)}
                    </span>
                  </div>
                )}
                {(closeTarget.drawerExpenseTotal || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-zinc-500 dark:text-zinc-400">(-) Pengeluaran dari Kas Laci</span>
                    <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                      -{formatRupiah(closeTarget.drawerExpenseTotal || 0)}
                    </span>
                  </div>
                )}
                {closeTarget.cashRefundTotal > 0 && (
                  <div className="flex justify-between">
                    <span className="text-zinc-500 dark:text-zinc-400">(-) Refund Retur Tunai</span>
                    <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                      -{formatRupiah(closeTarget.cashRefundTotal)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between border-t border-zinc-200 pt-2 font-bold dark:border-zinc-700">
                  <span className="text-zinc-900 dark:text-zinc-100">Kas Fisik Seharusnya di Laci</span>
                  <span className="font-mono tabular-nums text-brand-700 dark:text-brand-400">
                    {formatRupiah(closeTarget.expectedCash)}
                  </span>
                </div>
                <div className="flex justify-between text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
                  <span>Non-Tunai (QRIS/Transfer/Kartu)</span>
                  <span className="font-mono tabular-nums">{formatRupiah(closeTarget.nonCashSalesTotal)}</span>
                </div>
                {(closeTarget.nonDrawerExpenseTotal || 0) > 0 && (
                  <div className="flex justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                    <span>Pengeluaran Non-Laci (Bank/Brankas)</span>
                    <span className="font-mono tabular-nums">
                      {formatRupiah(closeTarget.nonDrawerExpenseTotal || 0)}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Hitung Uang Fisik Aktual di Laci (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  required
                  value={actualCash}
                  onChange={(e) => setActualCash(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2.5 font-mono text-base font-bold text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <div
                  className={`mt-1.5 text-xs font-semibold font-mono tabular-nums ${
                    liveVariancePreview === 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : liveVariancePreview > 0
                        ? 'text-sky-700 dark:text-sky-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  Selisih Kas:{' '}
                  {liveVariancePreview === 0
                    ? 'Rp 0 (Sesuai / Pas)'
                    : `${liveVariancePreview > 0 ? '+' : '-'}${formatRupiah(
                        Math.abs(liveVariancePreview)
                      )} (${liveVariancePreview > 0 ? 'Lebih' : 'Kurang'})`}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Catatan Penutupan / Keterangan Selisih (Opsional)
                </label>
                <input
                  type="text"
                  value={closingNotes}
                  onChange={(e) => setClosingNotes(e.target.value)}
                  placeholder="Contoh: Setoran tunai diserahkan ke manajer"
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>

              {/* Auto-print selector */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Cetak Laporan Penjualan &amp; Tutup Kasir Otomatis
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setAutoPrintMode('thermal')}
                    className={`rounded-xl border px-2.5 py-2 text-center text-[11px] font-semibold transition-colors ${
                      autoPrintMode === 'thermal'
                        ? 'border-brand-700 bg-brand-700 text-white'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                    }`}
                  >
                    Struk Thermal
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoPrintMode('pdf')}
                    className={`rounded-xl border px-2.5 py-2 text-center text-[11px] font-semibold transition-colors ${
                      autoPrintMode === 'pdf'
                        ? 'border-brand-700 bg-brand-700 text-white'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                    }`}
                  >
                    Laporan PDF A4
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoPrintMode('none')}
                    className={`rounded-xl border px-2.5 py-2 text-center text-[11px] font-semibold transition-colors ${
                      autoPrintMode === 'none'
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                    }`}
                  >
                    Tanpa Cetak
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setCloseTarget(null)}
                  className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingClose}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {submittingClose
                    ? 'Menutup Shift...'
                    : autoPrintMode === 'none'
                      ? 'Konfirmasi Tutup Kasir'
                      : 'Tutup Kasir & Cetak Laporan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
