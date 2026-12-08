import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Gift,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BUNDLE_CATEGORY_LABELS,
  BundleCategory,
  BundlePromoRecord,
  Product,
} from '../types/pos';
import { deleteBundleApi, saveBundleApi } from '../lib/apiClient';
import { formatNumber, formatRupiah } from '../lib/pricing';

interface BundlesViewProps {
  products: Product[];
  bundles: BundlePromoRecord[];
  canManage: boolean;
  onRefreshState: () => Promise<void>;
}

export const BundlesView: React.FC<BundlesViewProps> = ({
  products,
  bundles,
  canManage,
  onRefreshState,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<BundleCategory>('sekolah');
  const [bundlePrice, setBundlePrice] = useState<string>('0');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [active, setActive] = useState(true);
  const [items, setItems] = useState<Array<{ productId: string; qty: number }>>([]);
  const [prodSearch, setProdSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const filteredBundles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bundles;
    return bundles.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        b.barcode.toLowerCase().includes(q)
    );
  }, [bundles, searchQuery]);

  const prodSuggestions = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [products, prodSearch]);

  const draftNormalTotal = useMemo(
    () =>
      items.reduce((sum, it) => {
        const p = productMap.get(it.productId);
        return sum + (p ? p.priceRetail * it.qty : 0);
      }, 0),
    [items, productMap]
  );

  const draftSavings = Math.max(0, draftNormalTotal - (Number(bundlePrice) || 0));

  const openCreate = () => {
    setEditingId(null);
    setCode(`PKT-${String(bundles.length + 1).padStart(2, '0')}`);
    setBarcode('');
    setName('');
    setDescription('');
    setCategory('sekolah');
    setBundlePrice('0');
    setStartDate('');
    setEndDate('');
    setActive(true);
    setItems([]);
    setProdSearch('');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEdit = (b: BundlePromoRecord) => {
    setEditingId(b.id);
    setCode(b.code);
    setBarcode(b.barcode);
    setName(b.name);
    setDescription(b.description);
    setCategory(b.category);
    setBundlePrice(String(b.bundlePrice));
    setStartDate(b.startDate || '');
    setEndDate(b.endDate || '');
    setActive(b.active);
    setItems(b.items.map((i) => ({ productId: i.productId, qty: i.qty })));
    setProdSearch('');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleAddComponent = (prod: Product) => {
    setItems((prev) => {
      const existing = prev.find((i) => i.productId === prod.id);
      const next = existing
        ? prev.map((i) => (i.productId === prod.id ? { ...i, qty: i.qty + 1 } : i))
        : [...prev, { productId: prod.id, qty: 1 }];
      const nextNormal = next.reduce((sum, it) => {
        const p = productMap.get(it.productId);
        return sum + (p ? p.priceRetail * it.qty : 0);
      }, 0);
      if (!editingId && (Number(bundlePrice) || 0) === 0) {
        setBundlePrice(String(Math.max(1000, Math.round((nextNormal * 0.9) / 500) * 500)));
      }
      return next;
    });
    setProdSearch('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (items.length === 0) {
      setErrorMsg('Tambahkan minimal 1 produk komponen ke dalam paket.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await saveBundleApi(
        {
          code: code.trim(),
          barcode: barcode.trim() || code.trim(),
          name: name.trim(),
          description: description.trim(),
          category,
          items,
          bundlePrice: Math.round(Number(bundlePrice) || 0),
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          active,
        },
        editingId || undefined
      );
      await onRefreshState();
      setModalOpen(false);
      setNotice(`Paket "${res.bundle.name}" (${res.bundle.code}) berhasil disimpan.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan paket bundling.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (b: BundlePromoRecord) => {
    try {
      await deleteBundleApi(b.id);
      await onRefreshState();
      setNotice(`Paket "${b.name}" berhasil dihapus.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus paket.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Paket Bundling &amp; Promo Musiman
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Atur paket alat tulis sekolah, paket buku pelajaran, atau promo musiman yang langsung bisa dipilih atau di-scan di kasir
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Buat Paket Bundling
          </button>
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

      {/* Search Bar */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-[#121620]">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama paket, kode, atau barcode..."
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-brand-600 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </div>
      </div>

      {/* Bundle Grid */}
      {filteredBundles.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-10 text-center dark:border-zinc-700 dark:bg-[#121620]">
          <Gift className="mx-auto h-7 w-7 text-zinc-400" />
          <p className="mt-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Belum ada paket bundling terdaftar
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Buat paket seperti "Paket Alat Tulis Tahun Ajaran Baru" agar kasir cukup klik atau scan 1 kode paket.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredBundles.map((b) => {
            const savings = Math.max(0, b.normalTotal - b.bundlePrice);
            const pct = b.normalTotal > 0 ? Math.round((savings / b.normalTotal) * 100) : 0;
            return (
              <div
                key={b.id}
                className={`rounded-2xl border bg-white p-5 dark:bg-[#121620] flex flex-col justify-between gap-4 ${
                  b.active
                    ? 'border-zinc-200 dark:border-zinc-800'
                    : 'border-zinc-200/60 opacity-60 dark:border-zinc-800/60'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-[11px] font-semibold text-brand-700 dark:text-brand-400">
                        {b.code} · {BUNDLE_CATEGORY_LABELS[b.category]}
                      </div>
                      <h3 className="mt-0.5 text-base font-bold text-zinc-900 dark:text-zinc-100">
                        {b.name}
                      </h3>
                    </div>
                    <span
                      className={`text-[11px] font-semibold ${
                        b.active
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-zinc-400'
                      }`}
                    >
                      {b.active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>

                  {b.description && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">{b.description}</p>
                  )}

                  <div className="rounded-xl border border-zinc-100 bg-zinc-50/80 p-3 space-y-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/50">
                    <div className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                      Isi Paket ({b.items.length} jenis barang):
                    </div>
                    {b.items.map((it) => (
                      <div key={it.productId} className="flex justify-between gap-2 text-zinc-800 dark:text-zinc-200">
                        <span className="truncate">{it.productName}</span>
                        <span className="font-mono font-semibold shrink-0">
                          {formatNumber(it.qty)} {it.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <div className="flex items-end justify-between">
                    <div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Harga Paket · Barcode <span className="font-mono">{b.barcode}</span>
                      </div>
                      <div className="font-mono text-xl font-bold tabular-nums text-brand-700 dark:text-brand-400">
                        {formatRupiah(b.bundlePrice)}
                      </div>
                    </div>
                    {savings > 0 && (
                      <div className="text-right">
                        <div className="font-mono text-xs line-through text-zinc-400 tabular-nums">
                          {formatRupiah(b.normalTotal)}
                        </div>
                        <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                          Hemat {formatRupiah(savings)} ({pct}%)
                        </div>
                      </div>
                    )}
                  </div>

                  {(b.startDate || b.endDate) && (
                    <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                      Berlaku: {b.startDate || 'Sekarang'} s/d {b.endDate || 'Seterusnya'}
                    </div>
                  )}

                  {canManage && (
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(b)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(b)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Bundle Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSave}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620]"
          >
            <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  {editingId ? 'Edit Paket Bundling' : 'Buat Paket Bundling Baru'}
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Komponen paket otomatis dimasukkan ke keranjang saat dipilih atau di-scan di kasir
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {errorMsg && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Kode Paket
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="PKT-ATK-01"
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Barcode Paket (Scan Kasir)
                  </label>
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="Opsional (default = kode)"
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Kategori Promo
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as BundleCategory)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {(Object.keys(BUNDLE_CATEGORY_LABELS) as BundleCategory[]).map((k) => (
                      <option key={k} value={k}>
                        {BUNDLE_CATEGORY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Nama Paket Bundling
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Paket Alat Tulis Tahun Ajaran Baru SD/SMP"
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Deskripsi Singkat
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Keterangan singkat paket promo..."
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>

              {/* Add Components */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Barang Komponen Paket
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={prodSearch}
                    onChange={(e) => setProdSearch(e.target.value)}
                    placeholder="Cari buku atau ATK untuk dimasukkan ke paket..."
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  {prodSuggestions.length > 0 && (
                    <div className="absolute z-20 mt-1 w-full rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                      {prodSuggestions.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleAddComponent(p)}
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800"
                        >
                          <span className="font-medium text-zinc-900 dark:text-zinc-100">
                            {p.name} ({p.sku})
                          </span>
                          <span className="font-mono text-brand-700 dark:text-brand-400">
                            + {formatRupiah(p.priceRetail)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {items.length > 0 && (
                  <div className="space-y-1.5">
                    {items.map((it) => {
                      const prod = productMap.get(it.productId);
                      return (
                        <div
                          key={it.productId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/50"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                              {prod?.name || it.productId}
                            </div>
                            <div className="font-mono text-[11px] text-zinc-500">
                              Normal: {formatRupiah((prod?.priceRetail || 0) * it.qty)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={1}
                              value={it.qty}
                              onChange={(e) => {
                                const q = Math.max(1, Math.round(Number(e.target.value) || 1));
                                setItems((prev) =>
                                  prev.map((row) =>
                                    row.productId === it.productId ? { ...row, qty: q } : row
                                  )
                                );
                              }}
                              className="w-16 rounded-lg border border-zinc-200 bg-white py-1 text-center font-mono text-xs dark:border-zinc-700 dark:bg-zinc-900"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setItems((prev) =>
                                  prev.filter((row) => row.productId !== it.productId)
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
              </div>

              {/* Price & Dates */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Harga Paket (Rp)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={500}
                    required
                    value={bundlePrice}
                    onChange={(e) => setBundlePrice(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs font-bold tabular-nums text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400 font-mono">
                    Normal {formatRupiah(draftNormalTotal)} · Hemat {formatRupiah(draftSavings)}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Mulai Berlaku (Opsional)
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Berakhir (Opsional)
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-300 text-brand-600 focus:ring-brand-600"
                />
                Aktifkan paket ini agar muncul di Terminal Kasir
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Paket'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
