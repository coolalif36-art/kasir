import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, Package, RotateCcw, Settings2, X } from 'lucide-react';
import { CategoryRecord, Product, SkuSettings, StoreConfig } from '../types/pos';
import {
  computeNextSkuInfo,
  DEFAULT_SKU_SETTINGS,
  normalizeSkuSettings,
  resolveSkuSettings,
} from '../lib/skuGenerator';
import { updateSkuSettingsApi } from '../lib/apiClient';

interface SkuSettingsModalProps {
  open: boolean;
  store: StoreConfig;
  products: Product[];
  categories: CategoryRecord[];
  onClose: () => void;
  onRefreshState: () => Promise<void>;
  onSaved?: (settings: SkuSettings) => void;
}

export const SkuSettingsModal: React.FC<SkuSettingsModalProps> = ({
  open,
  store,
  products,
  categories,
  onClose,
  onRefreshState,
  onSaved,
}) => {
  const [draft, setDraft] = useState<SkuSettings>(() => resolveSkuSettings(store));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(resolveSkuSettings(store));
      setError(null);
    }
  }, [open, store]);

  const normalizedDraft = useMemo(() => normalizeSkuSettings(draft), [draft]);

  const atkPreview = useMemo(
    () =>
      computeNextSkuInfo({
        products,
        categories,
        mode: 'atk',
        settings: normalizedDraft,
      }),
    [products, categories, normalizedDraft]
  );

  const bookPreview = useMemo(
    () =>
      computeNextSkuInfo({
        products,
        categories,
        mode: 'book',
        settings: normalizedDraft,
      }),
    [products, categories, normalizedDraft]
  );

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const clean = normalizeSkuSettings(draft);
      await updateSkuSettingsApi(clean);
      await onRefreshState();
      onSaved?.(clean);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan SKU.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-xl my-6 overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-brand-700/10 dark:bg-brand-500/15 text-brand-700 dark:text-brand-400 flex items-center justify-center shrink-0">
              <Settings2 className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Pengaturan Kode SKU Otomatis
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Nomor urut otomatis melanjut tanpa batas (99 → 100 → 1000+) &amp; anti duplikat.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Live Preview */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                  <Package className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
                  Preview SKU ATK Berikutnya
                </span>
                <span>Tertinggi: #{atkPreview.highestNumber}</span>
              </div>
              <p className="mt-1.5 text-lg font-bold font-mono tracking-tight text-zinc-900 dark:text-zinc-100">
                {draft.autoGenerate ? atkPreview.nextSku : 'Manual (kosong)'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                  <BookOpen className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
                  Preview SKU Buku Berikutnya
                </span>
                <span>Tertinggi: #{bookPreview.highestNumber}</span>
              </div>
              <p className="mt-1.5 text-lg font-bold font-mono tracking-tight text-zinc-900 dark:text-zinc-100">
                {draft.autoGenerate ? bookPreview.nextSku : 'Manual (kosong)'}
              </p>
            </div>
          </div>

          {/* Toggle Auto-Generate */}
          <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Isi Kode SKU Otomatis Saat Input Barang Baru
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Sistem otomatis mendeteksi nomor tertinggi dan melewati SKU yang sudah terpakai.
              </p>
            </div>
            <input
              type="checkbox"
              checked={draft.autoGenerate}
              onChange={(e) => setDraft((prev) => ({ ...prev, autoGenerate: e.target.checked }))}
              className="mt-1 w-4 h-4 accent-brand-700 rounded cursor-pointer shrink-0"
            />
          </label>

          {/* Prefixes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Awalan SKU ATK &amp; Lainnya
              </label>
              <input
                type="text"
                maxLength={12}
                value={draft.atkPrefix}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    atkPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                  }))
                }
                placeholder="ATK"
                className="w-full px-3 py-2 text-sm font-mono uppercase bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Awalan SKU Buku
              </label>
              <input
                type="text"
                maxLength={12}
                value={draft.bookPrefix}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    bookPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                  }))
                }
                placeholder="BKU"
                className="w-full px-3 py-2 text-sm font-mono uppercase bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              />
            </div>
          </div>

          {/* Separator & Digits */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Pemisah Awalan &amp; Nomor
              </label>
              <select
                value={draft.separator}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    separator: (e.target.value === '' || e.target.value === '/' ? e.target.value : '-') as SkuSettings['separator'],
                  }))
                }
                className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="-">Tanda Hubung ( - ) → ATK-001</option>
                <option value="">Tanpa Pemisah → ATK001</option>
                <option value="/">Garis Miring ( / ) → ATK/001</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Minimal Jumlah Digit Nomor
              </label>
              <select
                value={draft.digits}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    digits: Number(e.target.value) as SkuSettings['digits'],
                  }))
                }
                className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value={3}>3 Digit (001 → 099 → 100 → 1000)</option>
                <option value={4}>4 Digit (0001 → 0100 → 1000 → 10000)</option>
                <option value={5}>5 Digit (00001 → 00100)</option>
                <option value={6}>6 Digit (000001 → 000100)</option>
              </select>
            </div>
          </div>

          {/* Starting / Minimum Next Numbers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Nomor Minimal Berikutnya (ATK)
              </label>
              <input
                type="number"
                min={1}
                max={9999999}
                value={draft.atkNextNumber}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    atkNextNumber: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                  }))
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              />
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Isi 1 untuk otomatis melanjutkan dari nomor terbesar saat ini.
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Nomor Minimal Berikutnya (Buku)
              </label>
              <input
                type="number"
                min={1}
                max={9999999}
                value={draft.bookNextNumber}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    bookNextNumber: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                  }))
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              />
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Bisa diisi misal 100 atau 1000 jika ingin lompat ke seri baru.
              </p>
            </div>
          </div>

          {/* Category code toggle */}
          <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Gunakan Kode Kategori Sebagai Awalan (Jika Tersedia)
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Jika aktif, awalan mengikuti kode kategori yang dipilih (misal KAT01-001) dan otomatis menyesuaikan saat kategori diganti.
              </p>
            </div>
            <input
              type="checkbox"
              checked={draft.useCategoryCode}
              onChange={(e) => setDraft((prev) => ({ ...prev, useCategoryCode: e.target.checked }))}
              className="mt-1 w-4 h-4 accent-brand-700 rounded cursor-pointer shrink-0"
            />
          </label>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/60 dark:bg-zinc-900/40">
          <button
            type="button"
            onClick={() => setDraft({ ...DEFAULT_SKU_SETTINGS })}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-lg cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Default
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/60 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan SKU'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
