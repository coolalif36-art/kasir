import React, { useEffect, useState } from 'react';
import { Bluetooth, Printer, Save, Smartphone, Unplug } from 'lucide-react';
import { ReceiptSettings, StoreConfig } from '../types/pos';
import { formatRupiah } from '../lib/pricing';
import { updateReceiptSettingsApi } from '../lib/apiClient';
import {
  BluetoothPrinterState,
  connectBluetoothPrinter,
  disconnectBluetoothPrinter,
  printTestBluetoothReceipt,
  subscribeBluetoothPrinter,
} from '../lib/bluetoothPrinter';

interface ReceiptSettingsViewProps {
  store: StoreConfig;
  canEdit: boolean;
  onRefreshState: () => Promise<void>;
}

export const ReceiptSettingsView: React.FC<ReceiptSettingsViewProps> = ({
  store,
  canEdit,
  onRefreshState,
}) => {
  const [storeName, setStoreName] = useState(store.name);
  const [storeAddress, setStoreAddress] = useState(store.address);
  const [storePhone, setStorePhone] = useState(store.phone);
  const [form, setForm] = useState<ReceiptSettings>(store.receipt);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [btState, setBtState] = useState<BluetoothPrinterState>({
    connected: false,
    deviceName: '',
    supported: false,
  });
  const [btBusy, setBtBusy] = useState(false);
  const [btMessage, setBtMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => subscribeBluetoothPrinter(setBtState), []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(null);
    try {
      await updateReceiptSettingsApi({
        ...form,
        storeName,
        storeAddress,
        storePhone,
      });
      await onRefreshState();
      setSavedNotice('Pengaturan format nota berhasil disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan nota.');
    } finally {
      setSaving(false);
    }
  };

  const handleConnectBt = async () => {
    setBtBusy(true);
    setBtMessage(null);
    try {
      const state = await connectBluetoothPrinter();
      setBtMessage({
        type: 'ok',
        text: `Berhasil terhubung ke printer Bluetooth: ${state.deviceName || 'Thermal Printer'}.`,
      });
    } catch (err) {
      setBtMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghubungkan printer Bluetooth.',
      });
    } finally {
      setBtBusy(false);
    }
  };

  const handleTestBt = async () => {
    setBtBusy(true);
    setBtMessage(null);
    try {
      await printTestBluetoothReceipt({
        ...store,
        name: storeName,
        address: storeAddress,
        phone: storePhone,
        receipt: form,
      });
      setBtMessage({
        type: 'ok',
        text: 'Nota uji coba berhasil dicetak melalui printer Bluetooth.',
      });
    } catch (err) {
      setBtMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mencetak tes Bluetooth.',
      });
    } finally {
      setBtBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 7 cols: Receipt Customizer + Bluetooth Connection Panel */}
      <div className="lg:col-span-7 space-y-6">
        {/* Bluetooth Thermal Printer Panel */}
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Bluetooth className="w-4 h-4 text-brand-700 dark:text-brand-500" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Koneksi Printer Bluetooth (HP Android &amp; Desktop)
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Mendukung printer thermal 58mm &amp; 80mm (ESC/POS) via Web Bluetooth &amp; RawBT
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap ${
                btState.connected ? 'text-brand-700 dark:text-brand-500' : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {btState.connected ? `Terhubung: ${btState.deviceName || 'BT Printer'}` : 'Belum Terhubung'}
            </span>
          </div>

          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleConnectBt}
                disabled={btBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <Bluetooth className="w-4 h-4" />
                {btBusy ? 'Menghubungkan...' : btState.connected ? 'Ganti Printer Bluetooth' : 'Cari & Hubungkan Printer'}
              </button>

              <button
                type="button"
                onClick={handleTestBt}
                disabled={btBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Cetak Tes Nota
              </button>

              {btState.connected && (
                <button
                  type="button"
                  onClick={() => {
                    disconnectBluetoothPrinter();
                    setBtMessage({ type: 'ok', text: 'Koneksi printer Bluetooth diputus.' });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  Putuskan
                </button>
              )}
            </div>

            {btMessage && (
              <div
                className={`p-3 text-xs rounded-lg border ${
                  btMessage.type === 'ok'
                    ? 'bg-brand-50 dark:bg-brand-900/30 border-brand-200 dark:border-brand-800 text-brand-800 dark:text-brand-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400'
                }`}
              >
                {btMessage.text}
              </div>
            )}

            <div className="p-3.5 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-xs text-zinc-600 dark:text-zinc-400 space-y-1.5">
              <p className="font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5" />
                Cara Cetak dari HP Android:
              </p>
              <p>
                1. <strong>Langsung (BLE):</strong> Buka KasirNusa di Google Chrome HP, nyalakan
                Bluetooth &amp; Lokasi, lalu tekan <strong>Cari &amp; Hubungkan Printer</strong>.
              </p>
              <p>
                2. <strong>Printer Bluetooth Klasik (Non-BLE):</strong> Pasang aplikasi gratis{' '}
                <strong>RawBT</strong> di Play Store, lalu tekan tombol <strong>RawBT HP</strong>{' '}
                setiap selesai transaksi di nota.
              </p>
            </div>
          </div>
        </div>

        {/* Receipt Layout & Elements Form */}
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Pengaturan Format &amp; Isi Nota</h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Semua perubahan langsung diterapkan ke cetak Bluetooth, nota PDF, dan print browser
            </p>
          </div>

          <div className="p-5 space-y-5">
            {/* Paper Width & Copies */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2 space-y-1.5">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 block">Ukuran Kertas Thermal</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['58mm', '80mm'] as const).map((size) => (
                    <button
                      key={size}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setForm({ ...form, paperWidth: size })}
                      className={`py-2 px-3 text-xs font-semibold rounded-lg border cursor-pointer ${
                        form.paperWidth === size
                          ? 'bg-zinc-900 dark:bg-zinc-100 text-white border-zinc-900 dark:border-zinc-100 dark:text-zinc-950'
                          : 'bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 border-zinc-200/90 dark:border-zinc-800'
                      }`}
                    >
                      {size === '58mm' ? '58mm (32 karakter)' : '80mm (48 karakter)'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 block">Jumlah Salinan</label>
                <input
                  type="number"
                  min={1}
                  max={3}
                  disabled={!canEdit}
                  value={form.copies}
                  onChange={(e) => setForm({ ...form, copies: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
            </div>

            {/* Header Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-4 border-t border-zinc-200/90 dark:border-zinc-800">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Judul / Nama Toko di Nota</label>
                <input
                  disabled={!canEdit}
                  maxLength={100}
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Subjudul / Tagline Nota</label>
                <input
                  disabled={!canEdit}
                  maxLength={120}
                  value={form.headerSubtitle}
                  onChange={(e) => setForm({ ...form, headerSubtitle: e.target.value })}
                  placeholder="Contoh: Pusat Grosir & Eceran"
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Alamat di Header</label>
                <input
                  disabled={!canEdit}
                  maxLength={200}
                  value={storeAddress}
                  onChange={(e) => setStoreAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">No. Telepon / WA Toko</label>
                <input
                  disabled={!canEdit}
                  maxLength={30}
                  value={storePhone}
                  onChange={(e) => setStorePhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
            </div>

            {/* Element Toggles */}
            <div className="pt-4 border-t border-zinc-200/90 dark:border-zinc-800 space-y-2.5">
              <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 block">
                Elemen yang Ditampilkan pada Nota
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-zinc-700 dark:text-zinc-300">
                {(
                  [
                    ['showCashier', 'Tampilkan Nama Kasir'],
                    ['showMember', 'Tampilkan Nama & Level Member'],
                    ['showSku', 'Tampilkan Kode SKU Barang'],
                    ['showPriceTier', 'Tampilkan Label Multi-Harga (Member/Instansi/Grosir)'],
                    ['showSavings', 'Tampilkan Total Hemat / Diskon'],
                    ['showTax', 'Tampilkan Rincian PPN'],
                    ['autoCut', 'Perintah Potong Kertas Otomatis (Auto-Cut)'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={form[key]}
                      onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500 focus:ring-brand-600"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Footer & Promo */}
            <div className="pt-4 border-t border-zinc-200/90 dark:border-zinc-800 space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Pesan Promo / Loyalitas</label>
                <input
                  disabled={!canEdit}
                  maxLength={200}
                  value={form.promoMessage}
                  onChange={(e) => setForm({ ...form, promoMessage: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Catatan Bawah Nota / Kebijakan Retur</label>
                <textarea
                  rows={2}
                  disabled={!canEdit}
                  maxLength={240}
                  value={form.footerMessage}
                  onChange={(e) => setForm({ ...form, footerMessage: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
            </div>

            {savedNotice && (
              <div className="p-3 text-xs text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 rounded-lg">
                {savedNotice}
              </div>
            )}
            {errorMsg && (
              <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                {errorMsg}
              </div>
            )}
          </div>

          {canEdit && (
            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Menyimpan...' : 'Simpan Pengaturan Nota'}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Right 5 cols: Real-Time Thermal Receipt Preview */}
      <div className="lg:col-span-5 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden lg:sticky lg:top-20">
        <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Pratinjau Langsung Nota</h3>
          <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">Thermal {form.paperWidth}</span>
        </div>

        <div className="p-6 bg-zinc-100 dark:bg-zinc-950 flex justify-center">
          <div
            className={`bg-white border border-slate-200 rounded-lg p-5 font-mono text-xs text-slate-800 space-y-3 w-full transition-all ${
              form.paperWidth === '58mm' ? 'max-w-[270px]' : 'max-w-[350px]'
            }`}
          >
            <div className="text-center space-y-0.5 pb-3 border-b border-dashed border-slate-300">
              <p className="text-sm font-bold text-slate-900 font-sans">{storeName || 'Nama Toko'}</p>
              {form.headerSubtitle && (
                <p className="text-[11px] text-slate-600 font-sans">{form.headerSubtitle}</p>
              )}
              {storeAddress && (
                <p className="text-[11px] text-slate-600 font-sans">{storeAddress}</p>
              )}
              {storePhone && <p className="text-[11px] text-slate-600">Telp: {storePhone}</p>}
            </div>

            <div className="space-y-1 text-[11px] pb-3 border-b border-dashed border-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-500">Nota</span>
                <span>INV-20261205-1042</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Waktu</span>
                <span>05 Des 2026, 10:15</span>
              </div>
              {form.showCashier && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Kasir</span>
                  <span className="font-sans">Rina (Kasir)</span>
                </div>
              )}
              {form.showMember && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Pelanggan</span>
                  <span className="font-sans">SDN 01 (Instansi)</span>
                </div>
              )}
            </div>

            <div className="space-y-2 pb-3 border-b border-dashed border-slate-300">
              <div>
                <div className="flex justify-between font-sans font-medium text-slate-900">
                  <span>Kertas HVS A4 75gsm SiDU</span>
                  <span className="font-mono">{formatRupiah(98000)}</span>
                </div>
                {form.showSku && <p className="text-[10px] text-slate-400">SKU: KRT-HVS-A4</p>}
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>2 rim x Rp 49.000</span>
                  {form.showPriceTier && <span className="font-sans">Instansi / Sekolah</span>}
                </div>
              </div>
            </div>

            <div className="space-y-1 text-[11px] pb-3 border-b border-dashed border-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-500">Subtotal (2 item)</span>
                <span>{formatRupiah(98000)}</span>
              </div>
              {form.showSavings && (
                <div className="flex justify-between text-emerald-700">
                  <span>Hemat Instansi</span>
                  <span>-{formatRupiah(12000)}</span>
                </div>
              )}
              {form.showTax && store.taxRate > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">PPN ({store.taxRate}%)</span>
                  <span>{formatRupiah(Math.round((138000 * store.taxRate) / 100))}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-200">
                <span className="font-sans">Total Bayar</span>
                <span>
                  {formatRupiah(138000 + Math.round((138000 * store.taxRate) / 100))}
                </span>
              </div>
            </div>

            <div className="space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-500">Metode</span>
                <span className="font-sans">Tunai</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Dibayar</span>
                <span>{formatRupiah(200000)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Kembalian</span>
                <span>
                  {formatRupiah(200000 - (138000 + Math.round((138000 * store.taxRate) / 100)))}
                </span>
              </div>
            </div>

            {(form.promoMessage || form.footerMessage) && (
              <div className="text-center text-[11px] text-slate-500 font-sans pt-3 border-t border-dashed border-slate-300 space-y-1">
                {form.promoMessage && (
                  <p className="font-medium text-slate-700">{form.promoMessage}</p>
                )}
                {form.footerMessage && <p>{form.footerMessage}</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
