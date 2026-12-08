import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, FileText, Plus, Search, Trash2, X } from 'lucide-react';
import {
  Member,
  MEMBER_TIER_LABELS,
  MemberTier,
  StoreConfig,
} from '../types/pos';
import { formatNumber, formatRupiah } from '../lib/pricing';
import {
  bulkDeleteMembersApi,
  deleteMemberApi,
  MemberPayload,
  saveMemberApi,
} from '../lib/apiClient';
import { exportMembersReportPdf } from '../lib/pdfReports';
import {
  BulkDeleteConfirmModal,
  BulkSelectionBar,
  DEFAULT_PAGE_SIZE,
  TablePagination,
} from './TablePagination';

interface MembersViewProps {
  store: StoreConfig;
  operatorName: string;
  members: Member[];
  canManage: boolean;
  onRefreshState: () => Promise<void>;
}

const TIERS: MemberTier[] = ['regular', 'silver', 'gold', 'platinum'];

export const MembersView: React.FC<MembersViewProps> = ({
  store,
  operatorName,
  members,
  canManage,
  onRefreshState,
}) => {
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | MemberTier>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const [form, setForm] = useState<MemberPayload>({
    memberCode: '',
    name: '',
    tier: 'regular',
    points: 0,
    phone: '',
    email: '',
    address: '',
    notes: '',
  });

  const tierCounts = useMemo(
    () => ({
      regular: members.filter((m) => m.tier === 'regular').length,
      silver: members.filter((m) => m.tier === 'silver').length,
      gold: members.filter((m) => m.tier === 'gold').length,
      platinum: members.filter((m) => m.tier === 'platinum').length,
    }),
    [members]
  );

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (tierFilter !== 'all' && m.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q)
      );
    });
  }, [members, search, tierFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, tierFilter]);

  useEffect(() => {
    const validIds = new Set(members.map((m) => m.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [members]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredMembers.length / DEFAULT_PAGE_SIZE)
  );
  const safePage = Math.min(currentPage, totalPages);
  const paginatedMembers = useMemo(() => {
    const start = (safePage - 1) * DEFAULT_PAGE_SIZE;
    return filteredMembers.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredMembers, safePage]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allOnPageSelected =
    paginatedMembers.length > 0 &&
    paginatedMembers.every((m) => selectedSet.has(m.id));
  const someOnPageSelected =
    !allOnPageSelected && paginatedMembers.some((m) => selectedSet.has(m.id));

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectPage = () => {
    const pageIds = paginatedMembers.map((m) => m.id);
    if (allOnPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds(filteredMembers.map((m) => m.id));
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setBulkDeleting(true);
    try {
      await bulkDeleteMembersApi(selectedIds);
      setSelectedIds([]);
      setBulkConfirmOpen(false);
      await onRefreshState();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus member terpilih.'
      );
      setBulkConfirmOpen(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const openCreateModal = () => {
    setEditingMember(null);
    setErrorMsg(null);
    setForm({
      memberCode: `MBR-${String(members.length + 1).padStart(3, '0')}`,
      name: '',
      tier: 'regular',
      points: 0,
      phone: '',
      email: '',
      address: '',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (member: Member) => {
    setEditingMember(member);
    setErrorMsg(null);
    setForm({
      memberCode: member.memberCode,
      name: member.name,
      tier: member.tier,
      points: member.points,
      phone: member.phone || '',
      email: member.email || '',
      address: member.address || '',
      notes: member.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      await saveMemberApi(form, editingMember?.id);
      await onRefreshState();
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data member.');
    } finally {
      setSaving(false);
    }
  };

  const getNextTierInfo = (member: Member) => {
    if (member.tier === 'regular') {
      const rem = Math.max(0, store.silverThreshold - member.totalSpent);
      return rem === 0 ? 'Siap naik Pelajar & Guru' : `Kurang ${formatRupiah(rem)} ke Pelajar`;
    }
    if (member.tier === 'silver') {
      const rem = Math.max(0, store.goldThreshold - member.totalSpent);
      return rem === 0 ? 'Siap naik Instansi' : `Kurang ${formatRupiah(rem)} ke Instansi`;
    }
    if (member.tier === 'gold') {
      const rem = Math.max(0, store.platinumThreshold - member.totalSpent);
      return rem === 0 ? 'Siap naik Reseller' : `Kurang ${formatRupiah(rem)} ke Reseller`;
    }
    return 'Level Tertinggi (Harga Grosir)';
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Reguler / Pelajar</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(tierCounts.regular)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Harga Eceran · Kumpul Poin</p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Member Pelajar &amp; Guru</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(tierCounts.silver)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Belanja &ge; {formatRupiah(store.silverThreshold)}
          </p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Instansi / Sekolah</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {formatNumber(tierCounts.gold)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Belanja &ge; {formatRupiah(store.goldThreshold)}
          </p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Reseller / Grosir ATK</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-brand-700 dark:text-brand-500 mt-1">
            {formatNumber(tierCounts.platinum)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Belanja &ge; {formatRupiah(store.platinumThreshold)}
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-zinc-200/90 dark:border-zinc-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg overflow-x-auto">
            {(['all', ...TIERS] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setTierFilter(tier)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  tierFilter === tier
                    ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                {tier === 'all' ? 'Semua Level' : MEMBER_TIER_LABELS[tier]}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, kode, atau telepon..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              />
            </div>

            <button
              type="button"
              onClick={() =>
                exportMembersReportPdf({ store, operatorName, members: filteredMembers })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Laporan PDF
            </button>

            {canManage && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Daftar Member
              </button>
            )}
          </div>
        </div>

        {canManage && (
          <BulkSelectionBar
            selectedCount={selectedIds.length}
            totalSelectableCount={filteredMembers.length}
            allOnPageSelected={allOnPageSelected}
            itemLabel="member"
            deleting={bulkDeleting}
            onSelectAllFiltered={handleSelectAllFiltered}
            onClearSelection={() => setSelectedIds([])}
            onRequestDelete={() => setBulkConfirmOpen(true)}
          />
        )}

        <div className="overflow-x-auto">
          {filteredMembers.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Belum ada member terdaftar.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {canManage && (
                    <th className="py-3 pl-4 pr-2 w-10">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua member di halaman ini"
                        checked={allOnPageSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someOnPageSelected;
                        }}
                        onChange={toggleSelectPage}
                        className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="py-3 px-4">Member &amp; Kontak</th>
                  <th className="py-3 px-3">Level</th>
                  <th className="py-3 px-3 text-right">Poin</th>
                  <th className="py-3 px-3 text-right">Total Belanja</th>
                  <th className="py-3 px-3 text-right">Transaksi</th>
                  <th className="py-3 px-3">Progres Level</th>
                  {canManage && <th className="py-3 px-4 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-sm">
                {paginatedMembers.map((m) => {
                  const isSelected = selectedSet.has(m.id);
                  return (
                    <tr
                      key={m.id}
                      className={
                        isSelected
                          ? 'bg-rose-50/50 dark:bg-rose-950/20'
                          : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                      }
                    >
                      {canManage && (
                        <td className="py-3 pl-4 pr-2 w-10">
                          <input
                            type="checkbox"
                            aria-label={`Pilih member ${m.name}`}
                            checked={isSelected}
                            onChange={() => toggleSelectOne(m.id)}
                            className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="py-3 px-4">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100">{m.name}</div>
                        <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                          <span className="font-mono">{m.memberCode}</span>
                          {m.phone && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono">{m.phone}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            m.tier === 'platinum'
                              ? 'text-brand-700 dark:text-brand-500'
                              : m.tier === 'gold'
                                ? 'text-amber-600 dark:text-amber-400'
                                : m.tier === 'silver'
                                  ? 'text-zinc-800 dark:text-zinc-200'
                                  : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {MEMBER_TIER_LABELS[m.tier]}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-medium tabular-nums">
                        {formatNumber(m.points)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatRupiah(m.totalSpent)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                        {formatNumber(m.transactionCount)}x
                      </td>
                      <td className="py-3 px-3 text-xs text-zinc-600 dark:text-zinc-400">{getNextTierInfo(m)}</td>
                      {canManage && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(m)}
                              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(m.id)}
                              className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <TablePagination
          totalItems={filteredMembers.length}
          currentPage={safePage}
          pageSize={DEFAULT_PAGE_SIZE}
          itemLabel="member"
          onPageChange={setCurrentPage}
        />
      </div>

      {/* Add / Edit Member Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-lg overflow-hidden my-auto"
          >
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {editingMember ? 'Ubah Data Member' : 'Pendaftaran Member Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Kode Member *</label>
                  <input
                    required
                    maxLength={32}
                    value={form.memberCode}
                    onChange={(e) => setForm({ ...form, memberCode: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Level Member</label>
                  <select
                    value={form.tier}
                    onChange={(e) => setForm({ ...form, tier: e.target.value as MemberTier })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  >
                    {TIERS.map((t) => (
                      <option key={t} value={t}>
                        {MEMBER_TIER_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Nama Pelanggan / Usaha *</label>
                  <input
                    required
                    maxLength={100}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">No. HP / WhatsApp</label>
                  <input
                    maxLength={30}
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Poin Loyalitas</label>
                  <input
                    type="number"
                    min={0}
                    value={form.points ?? 0}
                    onChange={(e) => setForm({ ...form, points: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Alamat</label>
                  <input
                    maxLength={200}
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
              </div>
              {errorMsg && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {errorMsg}
                </div>
              )}
            </div>
            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : 'Simpan Member'}
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Hapus Member?</h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">Data member akan dihapus dari sistem loyalitas.</p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteMemberApi(confirmDeleteId);
                  await onRefreshState();
                  setConfirmDeleteId(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
      <BulkDeleteConfirmModal
        open={bulkConfirmOpen}
        count={selectedIds.length}
        itemLabel="member"
        description={`Sebanyak ${formatNumber(selectedIds.length)} member yang dipilih akan dihapus permanen dari sistem loyalitas.`}
        deleting={bulkDeleting}
        onCancel={() => setBulkConfirmOpen(false)}
        onConfirm={handleBulkDelete}
      />
    </div>
  );
};
