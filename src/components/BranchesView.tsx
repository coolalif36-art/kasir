import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  Edit3,
  MapPin,
  Phone,
  Plus,
  Save,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AuthUser,
  BranchRecord,
  Product,
  TransactionRecord,
  getProductBranchStock,
} from '../types/pos';
import { formatNumber, formatRupiah } from '../lib/pricing';
import {
  bulkDeleteBranchesApi,
  deleteBranchApi,
  saveBranchApi,
  transferBranchStockApi,
} from '../lib/apiClient';
import {
  BulkDeleteConfirmModal,
  BulkSelectionBar,
  DEFAULT_PAGE_SIZE,
  TablePagination,
} from './TablePagination';

interface BranchesViewProps {
  branches: BranchRecord[];
  products: Product[];
  transactions: TransactionRecord[];
  users: AuthUser[];
  activeBranchId: string;
  isBranchLocked: boolean;
  canManage: boolean;
  canTransferStock: boolean;
  onSelectBranch: (branchId: string) => void;
  onRefreshState: () => Promise<void>;
}

interface BranchFormState {
  code: string;
  name: string;
  address: string;
  phone: string;
  notes: string;
  active: boolean;
}

const EMPTY_BRANCH_FORM: BranchFormState = {
  code: '',
  name: '',
  address: '',
  phone: '',
  notes: '',
  active: true,
};

export const BranchesView: React.FC<BranchesViewProps> = ({
  branches,
  products,
  transactions,
  users,
  activeBranchId,
  isBranchLocked,
  canManage,
  canTransferStock,
  onSelectBranch,
  onRefreshState,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<BranchRecord | null>(null);
  const [form, setForm] = useState<BranchFormState>(EMPTY_BRANCH_FORM);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inter-branch stock transfer modal
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferProductId, setTransferProductId] = useState('');
  const [transferFromId, setTransferFromId] = useState('');
  const [transferToId, setTransferToId] = useState('');
  const [transferQty, setTransferQty] = useState('1');
  const [transferNote, setTransferNote] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const activeBranches = useMemo(
    () => branches.filter((b) => b.active),
    [branches]
  );

  const deletableBranches = useMemo(
    () => branches.filter((b) => !b.isMain),
    [branches]
  );

  useEffect(() => {
    const validIds = new Set(deletableBranches.map((b) => b.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [deletableBranches]);

  const totalPages = Math.max(
    1,
    Math.ceil(branches.length / DEFAULT_PAGE_SIZE)
  );
  const safePage = Math.min(currentPage, totalPages);
  const paginatedBranches = useMemo(() => {
    const start = (safePage - 1) * DEFAULT_PAGE_SIZE;
    return branches.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [branches, safePage]);

  const deletableOnPage = useMemo(
    () => paginatedBranches.filter((b) => !b.isMain),
    [paginatedBranches]
  );
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allOnPageSelected =
    deletableOnPage.length > 0 &&
    deletableOnPage.every((b) => selectedSet.has(b.id));
  const someOnPageSelected =
    !allOnPageSelected && deletableOnPage.some((b) => selectedSet.has(b.id));

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectPage = () => {
    const pageIds = deletableOnPage.map((b) => b.id);
    if (allOnPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleSelectAllDeletable = () => {
    setSelectedIds(deletableBranches.map((b) => b.id));
  };

  const handleBulkDeleteBranches = async () => {
    if (selectedIds.length === 0) return;
    setBulkDeleting(true);
    setNotice(null);
    try {
      const res = await bulkDeleteBranchesApi(selectedIds);
      setSelectedIds([]);
      setBulkConfirmOpen(false);
      await onRefreshState();
      setNotice({
        type: 'ok',
        text: `${formatNumber(res.deletedCount)} cabang berhasil dihapus.`,
      });
    } catch (err) {
      setBulkConfirmOpen(false);
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus cabang terpilih.',
      });
    } finally {
      setBulkDeleting(false);
    }
  };

  const branchMetrics = useMemo(() => {
    const map: Record<
      string,
      {
        totalUnits: number;
        availableSkus: number;
        lowStockSkus: number;
        salesCount: number;
        revenue: number;
        staffCount: number;
      }
    > = {};

    branches.forEach((b) => {
      map[b.id] = {
        totalUnits: 0,
        availableSkus: 0,
        lowStockSkus: 0,
        salesCount: 0,
        revenue: 0,
        staffCount: 0,
      };
    });

    products.forEach((p) => {
      if (!p.active) return;
      branches.forEach((b) => {
        const qty = getProductBranchStock(p, b.id);
        map[b.id].totalUnits += qty;
        if (qty > 0) map[b.id].availableSkus += 1;
        if (qty <= p.minStock) map[b.id].lowStockSkus += 1;
      });
    });

    transactions.forEach((tx) => {
      if (tx.status !== 'completed') return;
      const bid = tx.branchId || branches.find((b) => b.isMain)?.id || branches[0]?.id;
      if (bid && map[bid]) {
        map[bid].salesCount += 1;
        map[bid].revenue += tx.grandTotal;
      }
    });

    users.forEach((u) => {
      if (!u.active) return;
      if (u.branchId && map[u.branchId]) {
        map[u.branchId].staffCount += 1;
      }
    });

    return map;
  }, [branches, products, transactions, users]);

  const totalCombinedUnits = useMemo(
    () => products.filter((p) => p.active).reduce((sum, p) => sum + p.stock, 0),
    [products]
  );

  const topBranch = useMemo(() => {
    let best: { branch: BranchRecord; revenue: number } | null = null;
    for (const b of branches) {
      const rev = branchMetrics[b.id]?.revenue || 0;
      if (!best || rev > best.revenue) {
        best = { branch: b, revenue: rev };
      }
    }
    return best;
  }, [branches, branchMetrics]);

  const openAddModal = () => {
    setEditingBranch(null);
    const nextCode = `CBG${branches.length + 1}`;
    setForm({
      ...EMPTY_BRANCH_FORM,
      code: nextCode,
    });
    setNotice(null);
    setModalOpen(true);
  };

  const openEditModal = (branch: BranchRecord) => {
    setEditingBranch(branch);
    setForm({
      code: branch.code,
      name: branch.name,
      address: branch.address,
      phone: branch.phone,
      notes: branch.notes,
      active: branch.active,
    });
    setNotice(null);
    setModalOpen(true);
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await saveBranchApi(
        {
          code: form.code.trim().toUpperCase(),
          name: form.name.trim(),
          address: form.address.trim(),
          phone: form.phone.trim(),
          notes: form.notes.trim(),
          active: editingBranch?.isMain ? true : form.active,
        },
        editingBranch?.id
      );
      await onRefreshState();
      setModalOpen(false);
      setNotice({
        type: 'ok',
        text: editingBranch
          ? `Cabang "${form.name.trim()}" berhasil diperbarui.`
          : `Cabang baru "${form.name.trim()}" berhasil ditambahkan dan siap beroperasi.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan data cabang.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBranch = async (branch: BranchRecord) => {
    setNotice(null);
    try {
      await deleteBranchApi(branch.id);
      setConfirmDeleteId(null);
      await onRefreshState();
      setNotice({
        type: 'ok',
        text: `Cabang "${branch.name}" berhasil dihapus.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus cabang.',
      });
    }
  };

  const openTransferModal = (presetFromBranchId?: string) => {
    const defaultFrom =
      isBranchLocked
        ? activeBranchId
        : presetFromBranchId || activeBranchId || activeBranches[0]?.id || '';
    const defaultTo =
      activeBranches.find((b) => b.id !== defaultFrom)?.id || '';
    const firstProduct =
      products.find((p) => p.active && getProductBranchStock(p, defaultFrom) > 0) ||
      products.find((p) => p.active);

    setTransferFromId(defaultFrom);
    setTransferToId(defaultTo);
    setTransferProductId(firstProduct?.id || '');
    setTransferQty('1');
    setTransferNote('');
    setTransferError(null);
    setTransferOpen(true);
  };

  const selectedTransferProduct = useMemo(
    () => products.find((p) => p.id === transferProductId) || null,
    [products, transferProductId]
  );

  const availableTransferStock = useMemo(() => {
    if (!selectedTransferProduct || !transferFromId) return 0;
    return getProductBranchStock(selectedTransferProduct, transferFromId);
  }, [selectedTransferProduct, transferFromId]);

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setTransferError(null);
    const qtyNum = Math.round(Number(transferQty) || 0);
    if (!transferProductId || !transferFromId || !transferToId) {
      setTransferError('Pilih produk, cabang asal, dan cabang tujuan.');
      return;
    }
    if (transferFromId === transferToId) {
      setTransferError('Cabang asal dan cabang tujuan tidak boleh sama.');
      return;
    }
    if (qtyNum <= 0) {
      setTransferError('Jumlah transfer harus lebih dari 0.');
      return;
    }
    if (qtyNum > availableTransferStock) {
      setTransferError(`Stok di cabang asal hanya tersedia ${availableTransferStock}.`);
      return;
    }

    setTransferring(true);
    try {
      const res = await transferBranchStockApi({
        productId: transferProductId,
        fromBranchId: transferFromId,
        toBranchId: transferToId,
        qty: qtyNum,
        notes: transferNote.trim(),
      });
      await onRefreshState();
      setTransferOpen(false);
      setNotice({
        type: 'ok',
        text: `Transfer stok berhasil (${res.referenceId}): ${qtyNum} ${selectedTransferProduct?.unit || 'unit'} "${selectedTransferProduct?.name}" dipindahkan.`,
      });
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : 'Gagal memindahkan stok antar cabang.');
    } finally {
      setTransferring(false);
    }
  };

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Data Cabang &amp; Multi-Outlet
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Katalog barang, harga multi-level, dan member dikelola terpusat; stok dan penjualan berjalan terpisah di tiap cabang.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canTransferStock && activeBranches.length >= 2 && (
            <button
              type="button"
              onClick={() => openTransferModal()}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-4 py-2 text-sm font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 whitespace-nowrap transition-colors"
            >
              <ArrowRightLeft className="h-4 w-4 text-brand-700 dark:text-brand-500" />
              Transfer Stok Cabang
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-2 rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 whitespace-nowrap transition-colors"
            >
              <Plus className="h-4 w-4" />
              Tambah Cabang
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
            notice.type === 'ok'
              ? 'border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 text-brand-800 dark:text-brand-200'
              : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Cabang Aktif</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {activeBranches.length}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Dari total {branches.length} lokasi terdaftar
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Stok Gabungan</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {totalCombinedUnits.toLocaleString('id-ID')}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Tersebar di {activeBranches.length} cabang aktif
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Omzet Tertinggi</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-brand-700 dark:text-brand-500 truncate">
            {topBranch ? formatRupiah(topBranch.revenue) : 'Rp 0'}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 truncate">
            {topBranch ? topBranch.branch.name : '-'}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Akun Staf Aktif</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {users.filter((u) => u.active).length}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Atur penempatan di menu Pengguna &amp; Akses
          </p>
        </div>
      </div>

      {/* Bulk selection bar for non-main branches */}
      {canManage && deletableBranches.length > 0 && (
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
            <label className="inline-flex items-center gap-2.5 font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allOnPageSelected}
                ref={(el) => {
                  if (el) el.indeterminate = someOnPageSelected;
                }}
                onChange={toggleSelectPage}
                className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
              />
              <span>
                Pilih semua cabang non-utama di halaman ini ({formatNumber(deletableOnPage.length)})
              </span>
            </label>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Cabang utama tidak dapat dihapus
            </span>
          </div>
          <BulkSelectionBar
            selectedCount={selectedIds.length}
            totalSelectableCount={deletableBranches.length}
            allOnPageSelected={allOnPageSelected}
            itemLabel="cabang"
            deleting={bulkDeleting}
            onSelectAllFiltered={handleSelectAllDeletable}
            onClearSelection={() => setSelectedIds([])}
            onRequestDelete={() => setBulkConfirmOpen(true)}
          />
        </div>
      )}

      {/* Branch Cards Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {paginatedBranches.map((branch) => {
          const stats = branchMetrics[branch.id] || {
            totalUnits: 0,
            availableSkus: 0,
            lowStockSkus: 0,
            salesCount: 0,
            revenue: 0,
            staffCount: 0,
          };
          const isActive = branch.id === activeBranchId;
          const isSelected = selectedSet.has(branch.id);

          return (
            <div
              key={branch.id}
              className={`rounded-2xl border bg-white dark:bg-[#121620] p-5 flex flex-col justify-between gap-4 transition-all ${
                isSelected
                  ? 'border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/15 bg-rose-50/30 dark:bg-rose-950/15'
                  : isActive
                    ? 'border-brand-600 ring-2 ring-brand-600/15'
                    : 'border-zinc-200/90 dark:border-zinc-800'
              } ${!branch.active ? 'opacity-65' : ''}`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 flex items-start gap-2.5">
                    {canManage && !branch.isMain && (
                      <input
                        type="checkbox"
                        aria-label={`Pilih cabang ${branch.name}`}
                        checked={isSelected}
                        onChange={() => toggleSelectOne(branch.id)}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-brand-700 dark:text-brand-500">
                          {branch.code}
                        </span>
                        {branch.isMain && (
                          <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                            · Cabang Utama
                          </span>
                        )}
                        {!branch.active && (
                          <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            · Nonaktif
                          </span>
                        )}
                      </div>
                      <h3 className="mt-0.5 text-base font-bold text-zinc-900 dark:text-zinc-100 truncate">
                        {branch.name}
                      </h3>
                    </div>
                  </div>

                  {isActive && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-brand-500 shrink-0">
                      <CheckCircle2 className="h-4 w-4" />
                      Aktif
                    </span>
                  )}
                </div>

                <div className="space-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                  {branch.address && (
                    <p className="flex items-start gap-1.5">
                      <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0 text-zinc-400" />
                      <span>{branch.address}</span>
                    </p>
                  )}
                  {branch.phone && (
                    <p className="flex items-center gap-1.5">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <span className="font-mono">{branch.phone}</span>
                    </p>
                  )}
                  {branch.notes && (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-0.5">
                      {branch.notes}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 border-t border-zinc-100 dark:border-zinc-800/80 pt-3">
                  <div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Stok Unit</p>
                    <p className="font-mono text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {stats.totalUnits.toLocaleString('id-ID')}
                    </p>
                    <p className="text-[10px] text-zinc-400">
                      {stats.availableSkus} SKU ready
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Omzet</p>
                    <p className="font-mono text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100 truncate">
                      {formatRupiah(stats.revenue)}
                    </p>
                    <p className="text-[10px] text-zinc-400">
                      {stats.salesCount} nota
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Staf Khusus</p>
                    <p className="font-mono text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100 flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-zinc-400" />
                      {stats.staffCount}
                    </p>
                    <p className="text-[10px] text-zinc-400">
                      {stats.lowStockSkus} menipis
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 dark:border-zinc-800/80 pt-3">
                <div className="flex items-center gap-1.5">
                  {!isBranchLocked && branch.active && !isActive && (
                    <button
                      type="button"
                      onClick={() => onSelectBranch(branch.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 whitespace-nowrap"
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Buka Cabang Ini
                    </button>
                  )}
                  {canTransferStock && branch.active && activeBranches.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => openTransferModal(branch.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 whitespace-nowrap"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      Kirim Stok
                    </button>
                  )}
                </div>

                {canManage && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditModal(branch)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    {!branch.isMain &&
                      (confirmDeleteId === branch.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteBranch(branch)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            Ya, Hapus
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-zinc-200 dark:border-zinc-700 px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-400"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(branch.id)}
                          title="Hapus cabang"
                          className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {branches.length > 0 && (
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] overflow-hidden">
          <TablePagination
            totalItems={branches.length}
            currentPage={safePage}
            pageSize={DEFAULT_PAGE_SIZE}
            itemLabel="cabang"
            onPageChange={setCurrentPage}
          />
        </div>
      )}

      {/* Add / Edit Branch Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {editingBranch ? 'Edit Data Cabang' : 'Tambah Cabang / Outlet Baru'}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Kode &amp; alamat cabang akan otomatis tercetak pada nomor invoice dan struk nota.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveBranch} className="space-y-4 p-5">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Kode Cabang
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={10}
                    placeholder="CBG2"
                    value={form.code}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                      })
                    }
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Nama Cabang / Toko
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: Cabang Kampus Selatan"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Alamat Cabang (tampil di struk)
                </label>
                <input
                  type="text"
                  placeholder="Jl. Pendidikan No. 45, Kota"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  No. Telepon / WhatsApp Cabang
                </label>
                <input
                  type="text"
                  placeholder="0812-xxxx-xxxx"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Catatan Operasional (Opsional)
                </label>
                <input
                  type="text"
                  placeholder="Contoh: Jam operasional 08.00 - 21.00 WIB"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              {!editingBranch?.isMain && (
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      Status Cabang Aktif
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Cabang nonaktif tidak muncul di terminal kasir &amp; transfer stok.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => setForm({ ...form, active: e.target.checked })}
                    className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-brand-700"
                  />
                </label>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-zinc-200/90 dark:border-zinc-800 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  {saving ? 'Menyimpan...' : editingBranch ? 'Simpan Perubahan' : 'Simpan Cabang'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inter-Branch Stock Transfer Modal */}
      {transferOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Transfer Stok Antar Cabang
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Mutasi stok keluar &amp; masuk tercatat otomatis di kartu stok masing-masing cabang.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitTransfer} className="space-y-4 p-5">
              {transferError && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-400">
                  {transferError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Cabang Asal
                  </label>
                  <select
                    value={transferFromId}
                    disabled={isBranchLocked}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setTransferFromId(nextFrom);
                      if (transferToId === nextFrom) {
                        setTransferToId(
                          activeBranches.find((b) => b.id !== nextFrom)?.id || ''
                        );
                      }
                    }}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none disabled:opacity-60"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Cabang Tujuan
                  </label>
                  <select
                    value={transferToId}
                    onChange={(e) => setTransferToId(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  >
                    {activeBranches
                      .filter((b) => b.id !== transferFromId)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Pilih Barang / Buku
                </label>
                <select
                  value={transferProductId}
                  onChange={(e) => setTransferProductId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                >
                  {activeProducts.map((p) => {
                    const fromQty = getProductBranchStock(p, transferFromId);
                    const toQty = getProductBranchStock(p, transferToId);
                    return (
                      <option key={p.id} value={p.id}>
                        {p.name} — Asal: {fromQty} · Tujuan: {toQty} {p.unit}
                      </option>
                    );
                  })}
                </select>
                {selectedTransferProduct && (
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Stok tersedia di cabang asal:{' '}
                    <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {availableTransferStock} {selectedTransferProduct.unit}
                    </span>
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Jumlah Transfer ({selectedTransferProduct?.unit || 'Unit'})
                </label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, availableTransferStock)}
                  required
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Catatan Surat Jalan (Opsional)
                </label>
                <input
                  type="text"
                  placeholder="Contoh: Restok mingguan cabang"
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-zinc-200/90 dark:border-zinc-800 pt-4">
                <button
                  type="button"
                  onClick={() => setTransferOpen(false)}
                  className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={transferring || availableTransferStock <= 0}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  {transferring ? 'Memindahkan...' : 'Proses Transfer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <BulkDeleteConfirmModal
        open={bulkConfirmOpen}
        count={selectedIds.length}
        itemLabel="cabang"
        description={`Sebanyak ${formatNumber(selectedIds.length)} cabang non-utama yang dipilih akan dihapus permanen. Cabang utama tetap aman.`}
        deleting={bulkDeleting}
        onCancel={() => setBulkConfirmOpen(false)}
        onConfirm={handleBulkDeleteBranches}
      />
    </div>
  );
};
