import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, FolderTree, Plus, Save, Search, Trash2, X } from 'lucide-react';
import { CategoryRecord, Product } from '../types/pos';
import { formatDateTime, formatNumber } from '../lib/pricing';
import {
  bulkDeleteCategoriesApi,
  CategoryPayload,
  deleteCategoryApi,
  saveCategoryApi,
} from '../lib/apiClient';
import {
  BulkDeleteConfirmModal,
  BulkSelectionBar,
  DEFAULT_PAGE_SIZE,
  TablePagination,
} from './TablePagination';

interface CategoriesViewProps {
  categories: CategoryRecord[];
  products: Product[];
  canManage: boolean;
  onRefreshState: () => Promise<void>;
}

const EMPTY_FORM: CategoryPayload = {
  code: '',
  name: '',
  description: '',
  active: true,
};

export const CategoriesView: React.FC<CategoriesViewProps> = ({
  categories,
  products,
  canManage,
  onRefreshState,
}) => {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CategoryRecord | null>(null);
  const [form, setForm] = useState<CategoryPayload>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const productCountByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      const key = p.category.trim().toLowerCase();
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
    );
  }, [categories, search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search]);

  useEffect(() => {
    const valid = new Set(categories.map((c) => c.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (valid.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [categories]);

  const safePage = Math.min(
    currentPage,
    Math.max(1, Math.ceil(filtered.length / DEFAULT_PAGE_SIZE))
  );
  const paginated = useMemo(() => {
    const start = (safePage - 1) * DEFAULT_PAGE_SIZE;
    return filtered.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filtered, safePage]);

  const allOnPageSelected =
    paginated.length > 0 && paginated.every((c) => selectedIds.has(c.id));

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) paginated.forEach((c) => next.delete(c.id));
      else paginated.forEach((c) => next.add(c.id));
      return next;
    });
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    setErrorMsg(null);
    try {
      await bulkDeleteCategoriesApi(Array.from(selectedIds));
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kategori terpilih.');
    } finally {
      setBulkDeleting(false);
    }
  };

  const openAdd = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      code: `KAT-${String(categories.length + 1).padStart(3, '0')}`,
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEdit = (cat: CategoryRecord) => {
    setEditing(cat);
    setForm({
      code: cat.code,
      name: cat.name,
      description: cat.description,
      active: cat.active,
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await saveCategoryApi(form, editing?.id);
      await onRefreshState();
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan kategori.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteCategoryApi(id);
      setConfirmDeleteId(null);
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kategori.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-500">
            Master Data
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">Data Kategori Barang</h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Kelompokkan barang agar pencarian di kasir, filter stok opname, dan pelaporan lebih rapi.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white whitespace-nowrap hover:bg-brand-800"
          >
            <Plus className="h-4 w-4" />
            Tambah Kategori
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Kategori</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatNumber(categories.length)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Kategori Aktif</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-brand-700 dark:text-brand-500">
            {formatNumber(categories.filter((c) => c.active).length)}
          </p>
        </div>
        <div className="col-span-2 rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4 sm:col-span-1">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Barang Terdaftar</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatNumber(products.length)}
          </p>
        </div>
      </div>

      {errorMsg && !modalOpen && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-600 dark:text-rose-400">
          {errorMsg}
        </div>
      )}

      <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
        <div className="flex flex-col gap-3 border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode atau nama kategori..."
              className="w-full rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 py-2 pl-9 pr-3 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none"
            />
          </div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Menampilkan {filtered.length} dari {categories.length} kategori
          </span>
        </div>

        {canManage && (
          <BulkSelectionBar
            selectedCount={selectedIds.size}
            totalSelectableCount={filtered.length}
            allOnPageSelected={allOnPageSelected}
            itemLabel="kategori"
            deleting={bulkDeleting}
            onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((c) => c.id)))}
            onClearSelection={() => setSelectedIds(new Set())}
            onRequestDelete={() => setBulkDeleteOpen(true)}
          />
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                {canManage && (
                  <th className="pl-5 pr-2 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleSelectPage}
                      aria-label="Pilih semua kategori di halaman ini"
                      className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                    />
                  </th>
                )}
                <th className="px-5 py-3">Kode</th>
                <th className="px-4 py-3">Nama Kategori</th>
                <th className="px-4 py-3">Deskripsi</th>
                <th className="px-4 py-3 text-right">Jumlah Barang</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Diperbarui</th>
                {canManage && <th className="px-5 py-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={canManage ? 8 : 6}
                    className="px-5 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400"
                  >
                    <FolderTree className="mx-auto mb-2 h-6 w-6 text-zinc-300 dark:text-zinc-600" />
                    Belum ada kategori yang cocok dengan pencarian.
                  </td>
                </tr>
              ) : (
                paginated.map((cat) => {
                  const linkedCount = productCountByCategory.get(cat.name.toLowerCase()) || 0;
                  const isSelected = selectedIds.has(cat.id);
                  return (
                    <tr
                      key={cat.id}
                      className={
                        isSelected
                          ? 'bg-brand-50/50 dark:bg-brand-950/25'
                          : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                      }
                    >
                      {canManage && (
                        <td className="pl-5 pr-2 py-3.5 w-10">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectRow(cat.id)}
                            aria-label={`Pilih kategori ${cat.name}`}
                            className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="px-5 py-3.5 font-mono text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        {cat.code}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-zinc-900 dark:text-zinc-100">{cat.name}</td>
                      <td className="px-4 py-3.5 text-zinc-600 dark:text-zinc-400">{cat.description || '-'}</td>
                      <td className="px-4 py-3.5 text-right font-mono text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatNumber(linkedCount)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`text-xs font-semibold ${
                            cat.active ? 'text-brand-700 dark:text-brand-500' : 'text-zinc-400 dark:text-zinc-500'
                          }`}
                        >
                          {cat.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatDateTime(cat.updatedAt)}
                      </td>
                      {canManage && (
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(cat)}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            {confirmDeleteId === cat.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(cat.id)}
                                  className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-400"
                                >
                                  Batal
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(cat.id)}
                                className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                title="Hapus kategori"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          totalItems={filtered.length}
          currentPage={safePage}
          itemLabel="kategori"
          onPageChange={setCurrentPage}
        />
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {editing ? 'Edit Data Kategori' : 'Tambah Kategori Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 dark:text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-4 p-5">
              {errorMsg && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-400">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Kode Kategori
                </label>
                <input
                  type="text"
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  placeholder="KAT-006"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Nama Kategori
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Contoh: Makanan Ringan"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Keterangan (Opsional)
                </label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Deskripsi singkat kategori barang"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-3.5 py-2.5">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Kategori Aktif</span>
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500 focus:ring-emerald-600"
                />
              </label>

              <div className="flex justify-end gap-2 border-t border-zinc-200/90 dark:border-zinc-800 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  {saving ? 'Menyimpan...' : 'Simpan Kategori'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <BulkDeleteConfirmModal
        open={bulkDeleteOpen}
        count={selectedIds.size}
        itemLabel="kategori"
        deleting={bulkDeleting}
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={handleBulkDelete}
      />
    </div>
  );
};
