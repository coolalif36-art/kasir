import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  FileText,
  Landmark,
  Search,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  MEMBER_TIER_LABELS,
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import { payReceivableApi } from '../lib/apiClient';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import { exportReceivableInvoicePdf } from '../lib/pdfReports';

interface ReceivablesViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  operatorName: string;
  transactions: TransactionRecord[];
  canManage: boolean;
  onRefreshState: () => Promise<void>;
}

function getRemaining(tx: TransactionRecord): number {
  if (typeof tx.remainingBalance === 'number') return Math.max(0, tx.remainingBalance);
  return Math.max(0, tx.grandTotal - tx.amountPaid);
}

export const ReceivablesView: React.FC<ReceivablesViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  operatorName,
  transactions,
  canManage,
  onRefreshState,
}) => {
  const [branchFilter, setBranchFilter] = useState<string>(isBranchLocked ? activeBranch.id : 'all');
  const [statusFilter, setStatusFilter] = useState<'outstanding' | 'overdue' | 'paid' | 'all'>('outstanding');
  const [searchQuery, setSearchQuery] = useState('');

  const [payTarget, setPayTarget] = useState<TransactionRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<Exclude<PaymentMethod, 'credit'>>('transfer');
  const [payNote, setPayNote] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const todayIso = new Date().toISOString().slice(0, 10);

  const creditTransactions = useMemo(
    () =>
      transactions.filter(
        (tx) => tx.status === 'completed' && tx.paymentMethod === 'credit'
      ),
    [transactions]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const effectiveBranch = isBranchLocked ? activeBranch.id : branchFilter;
    return creditTransactions.filter((tx) => {
      if (effectiveBranch !== 'all' && (tx.branchId || 'br_pusat') !== effectiveBranch) {
        return false;
      }
      const rem = getRemaining(tx);
      const isOverdue = rem > 0 && Boolean(tx.dueDate && tx.dueDate < todayIso);
      if (statusFilter === 'outstanding' && rem <= 0) return false;
      if (statusFilter === 'overdue' && !isOverdue) return false;
      if (statusFilter === 'paid' && rem > 0) return false;
      if (q) {
        const matchInv = tx.invoiceNumber.toLowerCase().includes(q);
        const matchMember = tx.memberName.toLowerCase().includes(q);
        const matchItems = tx.itemsSummary.toLowerCase().includes(q);
        if (!matchInv && !matchMember && !matchItems) return false;
      }
      return true;
    });
  }, [creditTransactions, isBranchLocked, activeBranch.id, branchFilter, statusFilter, searchQuery, todayIso]);

  const kpi = useMemo(() => {
    const effectiveBranch = isBranchLocked ? activeBranch.id : branchFilter;
    const scoped = creditTransactions.filter(
      (tx) => effectiveBranch === 'all' || (tx.branchId || 'br_pusat') === effectiveBranch
    );
    let totalOutstanding = 0;
    let totalPaid = 0;
    let overdueCount = 0;
    let overdueAmount = 0;
    for (const tx of scoped) {
      const rem = getRemaining(tx);
      totalOutstanding += rem;
      totalPaid += Math.min(tx.grandTotal, tx.amountPaid || 0);
      if (rem > 0 && tx.dueDate && tx.dueDate < todayIso) {
        overdueCount += 1;
        overdueAmount += rem;
      }
    }
    return {
      totalInvoices: scoped.length,
      totalOutstanding,
      totalPaid,
      overdueCount,
      overdueAmount,
    };
  }, [creditTransactions, isBranchLocked, activeBranch.id, branchFilter, todayIso]);

  const openPayModal = (tx: TransactionRecord) => {
    const rem = getRemaining(tx);
    setPayTarget(tx);
    setPayAmount(String(rem));
    setPayMethod('transfer');
    setPayNote('');
    setPayError(null);
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setPaying(true);
    setPayError(null);
    try {
      const res = await payReceivableApi(payTarget.id, {
        amount: Math.round(Number(payAmount) || 0),
        paymentMethod: payMethod,
        note: payNote.trim() || 'Pembayaran piutang B2B',
      });
      await onRefreshState();
      setPayTarget(null);
      setNotice(
        `Pembayaran ${formatRupiah(res.payment.amount)} untuk ${payTarget.invoiceNumber} tercatat (${res.payment.receiptNumber}).`
      );
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal mencatat pembayaran piutang.');
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Piutang Instansi &amp; Nota Tempo (B2B)
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Kelola tagihan sekolah, kantor, dan reseller tempo beserta cicilan dan cetak kwitansi PDF
          </p>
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

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">Total Piutang Belum Lunas</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {formatRupiah(kpi.totalOutstanding)}
          </div>
          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Dari {formatNumber(kpi.totalInvoices)} nota tempo
          </div>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">Lewat Jatuh Tempo</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
            {formatRupiah(kpi.overdueAmount)}
          </div>
          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {kpi.overdueCount} nota perlu ditagih
          </div>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">Total DP &amp; Cicilan Masuk</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatRupiah(kpi.totalPaid)}
          </div>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620]">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">Cara Buat Nota Tempo</div>
          <div className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            Di <strong>Terminal Kasir</strong>, pilih pelanggan instansi/sekolah lalu pilih metode bayar{' '}
            <strong>Tempo / Piutang B2B</strong> saat pembayaran.
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-[#121620]">
        <div className="relative flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari instansi, sekolah, atau no nota..."
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-brand-600 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isBranchLocked && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            >
              <option value="all">Semua Cabang</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'outstanding' | 'overdue' | 'paid' | 'all')
            }
            className="rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs font-medium text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          >
            <option value="outstanding">Belum Lunas</option>
            <option value="overdue">Lewat Jatuh Tempo</option>
            <option value="paid">Sudah Lunas</option>
            <option value="all">Semua Nota Tempo</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
        <div className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <Landmark className="h-4 w-4 text-zinc-500" />
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
            Daftar Tagihan Tempo ({filtered.length})
          </h2>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
            Tidak ada data piutang yang cocok dengan filter saat ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Nota &amp; Tanggal</th>
                  <th className="px-4 py-3 font-semibold">Instansi / Pelanggan</th>
                  <th className="px-4 py-3 font-semibold">Jatuh Tempo</th>
                  <th className="px-4 py-3 text-right font-semibold">Total Tagihan</th>
                  <th className="px-4 py-3 text-right font-semibold">Sudah Dibayar</th>
                  <th className="px-4 py-3 text-right font-semibold">Sisa Piutang</th>
                  <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {filtered.map((tx) => {
                  const rem = getRemaining(tx);
                  const isOverdue = rem > 0 && Boolean(tx.dueDate && tx.dueDate < todayIso);
                  const payCount = tx.receivablePayments?.length || 0;
                  return (
                    <tr key={tx.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {tx.invoiceNumber}
                        </div>
                        <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(tx.createdAt)} · {tx.branchName || 'Toko Pusat'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {tx.memberName}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {MEMBER_TIER_LABELS[tx.memberTier]}
                          {payCount > 0 ? ` · ${payCount}x pembayaran` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div
                          className={`font-mono font-semibold ${
                            rem === 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : isOverdue
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-zinc-800 dark:text-zinc-200'
                          }`}
                        >
                          {tx.dueDate || '-'}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {rem === 0 ? 'Lunas' : isOverdue ? 'Lewat jatuh tempo' : 'Berjalan'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatRupiah(tx.grandTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatRupiah(Math.min(tx.grandTotal, tx.amountPaid || 0))}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                        <span className={rem > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}>
                          {formatRupiah(rem)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              exportReceivableInvoicePdf({
                                store,
                                operatorName,
                                transaction: tx,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Kwitansi PDF
                          </button>
                          {canManage && rem > 0 && (
                            <button
                              type="button"
                              onClick={() => openPayModal(tx)}
                              className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-700"
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              Bayar / Cicil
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

      {/* Installment Payment Modal */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmPayment}
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-[#121620] space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Catat Pembayaran Piutang
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {payTarget.invoiceNumber} · {payTarget.memberName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {payError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {payError}
              </div>
            )}

            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs space-y-1 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
                <span>Total Tagihan</span>
                <span className="font-mono tabular-nums">{formatRupiah(payTarget.grandTotal)}</span>
              </div>
              <div className="flex justify-between font-bold text-amber-700 dark:text-amber-400">
                <span>Sisa Piutang</span>
                <span className="font-mono tabular-nums">{formatRupiah(getRemaining(payTarget))}</span>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Nominal Pembayaran (Rp)
                </label>
                <button
                  type="button"
                  onClick={() => setPayAmount(String(getRemaining(payTarget)))}
                  className="text-[11px] font-semibold text-brand-700 hover:underline dark:text-brand-400"
                >
                  Lunasi Penuh
                </button>
              </div>
              <input
                type="number"
                min={1}
                max={getRemaining(payTarget)}
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 font-mono text-sm font-bold tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Metode Pembayaran
              </label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as Exclude<PaymentMethod, 'credit'>)}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              >
                {(['transfer', 'cash', 'qris', 'card'] as const).map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Keterangan / No. Referensi Transfer
              </label>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="Contoh: Transfer BCA Dana BOS Tahap 1"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={paying}
                className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {paying ? 'Menyimpan...' : 'Simpan Pembayaran'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
