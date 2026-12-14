import React, { useEffect, useState } from 'react';
import {
  Bluetooth,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Printer,
  Smartphone,
  X,
} from 'lucide-react';
import {
  APPLIED_TIER_LABELS,
  MEMBER_TIER_LABELS,
  MemberTier,
  PAYMENT_METHOD_LABELS,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import {
  BluetoothPrinterState,
  buildEscPosReceipt,
  buildRawBtUrl,
  printEscPosViaBluetooth,
  subscribeBluetoothPrinter,
} from '../lib/bluetoothPrinter';
import { exportLargeInvoicePdf, exportReceiptPdf } from '../lib/pdfReports';
import { terbilangRupiah } from '../lib/siplahPdf';
import { printReceiptWeb } from '../lib/webPrint';

interface ReceiptModalProps {
  store: StoreConfig;
  transaction: TransactionRecord;
  upgradedTier?: MemberTier | null;
  pointsEarned?: number;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  store,
  transaction,
  upgradedTier,
  pointsEarned,
  onClose,
}) => {
  const cfg = store.receipt;
  const [previewMode, setPreviewMode] = useState<'thermal' | 'large'>('thermal');
  const [btState, setBtState] = useState<BluetoothPrinterState>({
    connected: false,
    deviceName: '',
    supported: false,
  });
  const [printingBt, setPrintingBt] = useState(false);
  const [printingWeb, setPrintingWeb] = useState(false);
  const [btFeedback, setBtFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    printTabUrl?: string;
  } | null>(null);

  useEffect(() => {
    return subscribeBluetoothPrinter(setBtState);
  }, []);

  const handleBluetoothPrint = async () => {
    setPrintingBt(true);
    setBtFeedback(null);
    try {
      const payload = buildEscPosReceipt(store, transaction);
      const copies = Math.max(1, Math.min(3, cfg.copies || 1));
      for (let i = 0; i < copies; i++) {
        await printEscPosViaBluetooth(payload);
      }
      setBtFeedback({
        type: 'ok',
        text: `Nota berhasil dikirim ke printer Bluetooth${btState.deviceName ? ` (${btState.deviceName})` : ''}.`,
      });
    } catch (err) {
      setBtFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mencetak lewat Bluetooth.',
      });
    } finally {
      setPrintingBt(false);
    }
  };

  const handleWebPrint = async () => {
    setPrintingWeb(true);
    setBtFeedback(null);
    try {
      const result = await printReceiptWeb(store, transaction);
      if (result.openedInNewTab) {
        setBtFeedback({
          type: 'ok',
          text: 'Halaman nota dibuka di tab baru — dialog printer akan muncul otomatis. Jika pop-up terblokir browser, klik tombol di bawah.',
          printTabUrl: result.printTabUrl,
        });
      } else if (result.blockedBySandbox) {
        setBtFeedback({
          type: 'ok',
          text: 'Dialog print otomatis dibatasi browser. Klik tombol di bawah untuk membuka halaman nota siap cetak.',
          printTabUrl: result.printTabUrl,
        });
      }
    } catch (err) {
      setBtFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyiapkan cetak web.',
      });
    } finally {
      setPrintingWeb(false);
    }
  };

  const handleRawBtAndroid = () => {
    const payload = buildEscPosReceipt(store, transaction);
    const url = buildRawBtUrl(payload);
    window.location.href = url;
  };

  const remainingCreditBalance =
    typeof transaction.remainingBalance === 'number'
      ? Math.max(0, transaction.remainingBalance)
      : Math.max(0, transaction.grandTotal - transaction.amountPaid);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div
        className={`bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full overflow-hidden my-auto transition-all ${
          previewMode === 'large' ? 'max-w-3xl' : 'max-w-md'
        }`}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-zinc-900 dark:text-white">Nota Transaksi</h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5 truncate">
              {transaction.invoiceNumber}
              {transaction.branchName ? ` · ${transaction.branchName}` : ''} ·{' '}
              {previewMode === 'large' ? 'Nota Besar (A4 / A5)' : `Struk ${cfg.paperWidth}`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setPreviewMode('thermal')}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  previewMode === 'thermal'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                Struk {cfg.paperWidth}
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('large')}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  previewMode === 'large'
                    ? 'bg-white dark:bg-zinc-800 text-brand-700 dark:text-brand-400 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                Nota Besar
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup nota"
              className="p-2 text-zinc-500 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {(upgradedTier || (pointsEarned && pointsEarned > 0)) && (
          <div className="px-5 py-3 bg-brand-50 dark:bg-brand-900/30 border-b border-brand-200 dark:border-brand-800 text-xs text-brand-900 dark:text-brand-100 space-y-1">
            {pointsEarned && pointsEarned > 0 ? (
              <p>
                Member memperoleh{' '}
                <span className="font-mono font-semibold tabular-nums">+{pointsEarned} poin</span>.
              </p>
            ) : null}
            {upgradedTier ? (
              <p className="font-semibold">
                Level member otomatis naik menjadi {MEMBER_TIER_LABELS[upgradedTier]}.
              </p>
            ) : null}
          </div>
        )}

        {btFeedback && (
          <div
            className={`px-5 py-2.5 text-xs border-b space-y-2 ${
              btFeedback.type === 'ok'
                ? 'bg-brand-50 dark:bg-brand-900/30 border-brand-200 dark:border-brand-800 text-brand-800 dark:text-brand-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
            }`}
          >
            <p>{btFeedback.text}</p>
            {btFeedback.printTabUrl && (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={btFeedback.printTabUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Buka Halaman Print di Tab Baru
                </a>
                <button
                  type="button"
                  onClick={() => exportReceiptPdf(store, transaction)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-brand-300 dark:border-brand-700 px-3 py-1.5 text-xs font-semibold text-brand-800 dark:text-brand-200 hover:bg-brand-100 dark:hover:bg-brand-900/50 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Buka Struk PDF
                </button>
              </div>
            )}
          </div>
        )}

        {/* Printable Preview Surface */}
        <div className="p-5 max-h-[55vh] overflow-y-auto bg-zinc-100 dark:bg-zinc-950 flex justify-center">
          {previewMode === 'thermal' ? (
            <div
              id="printable-receipt"
              className={`bg-white border border-zinc-200 rounded-xl p-4 font-mono text-xs text-zinc-800 space-y-3 w-full ${
                cfg.paperWidth === '58mm' ? 'max-w-[270px]' : 'max-w-[350px]'
              }`}
            >
              <div className="text-center space-y-0.5 pb-3 border-b border-dashed border-slate-300">
                <p className="text-sm font-bold text-slate-900 font-sans">{store.name}</p>
                {transaction.branchName && (
                  <p className="text-[11px] font-semibold text-slate-800 font-sans">
                    {transaction.branchName}
                  </p>
                )}
                {cfg.headerSubtitle && (
                  <p className="text-[11px] text-slate-600 font-sans">{cfg.headerSubtitle}</p>
                )}
                {(transaction.branchAddress || store.address) && (
                  <p className="text-[11px] text-slate-600 font-sans">
                    {transaction.branchAddress || store.address}
                  </p>
                )}
                {(transaction.branchPhone || store.phone) && (
                  <p className="text-[11px] text-slate-600">
                    Telp: {transaction.branchPhone || store.phone}
                  </p>
                )}
              </div>

              <div className="space-y-1 text-[11px] pb-3 border-b border-dashed border-slate-300">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Nota</span>
                  <span className="tabular-nums font-medium">{transaction.invoiceNumber}</span>
                </div>
                {transaction.branchName && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Cabang</span>
                    <span className="font-sans text-right">{transaction.branchName}</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Waktu</span>
                  <span className="tabular-nums">{formatDateTime(transaction.createdAt)}</span>
                </div>
                {cfg.showCashier && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Kasir</span>
                    <span className="font-sans">{transaction.cashierName}</span>
                  </div>
                )}
                {cfg.showMember && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Pelanggan</span>
                    <span className="font-sans text-right">
                      {transaction.memberName} ({MEMBER_TIER_LABELS[transaction.memberTier]})
                    </span>
                  </div>
                )}
                {transaction.status === 'voided' && (
                  <div className="flex justify-between gap-2 text-red-700 font-semibold pt-1">
                    <span>Status</span>
                    <span>DIBATALKAN (VOID)</span>
                  </div>
                )}
              </div>

              <div className="space-y-2 pb-3 border-b border-dashed border-slate-300">
                {transaction.items.map((item) => (
                  <div key={item.id} className="space-y-0.5">
                    <div className="flex justify-between gap-2 font-sans font-medium text-slate-900">
                      <span>{item.productName}</span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatRupiah(item.lineTotal)}
                      </span>
                    </div>
                    {cfg.showSku && (
                      <div className="text-[10px] text-slate-400">SKU: {item.sku}</div>
                    )}
                    <div className="flex justify-between gap-2 text-[11px] text-slate-500">
                      <span className="tabular-nums">
                        {item.qty} {item.unit} x {formatRupiah(item.unitPrice)}
                      </span>
                      {cfg.showPriceTier && (
                        <span className="font-sans">{APPLIED_TIER_LABELS[item.appliedTier]}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1 text-[11px] pb-3 border-b border-dashed border-slate-300">
                <div className="flex justify-between">
                  <span className="text-slate-500">Subtotal ({transaction.itemCount} item)</span>
                  <span className="tabular-nums">{formatRupiah(transaction.subtotal)}</span>
                </div>
                {transaction.bundleDiscount && transaction.bundleDiscount > 0 ? (
                  <div className="flex justify-between text-emerald-700">
                    <span>Potongan Bundling</span>
                    <span className="tabular-nums">-{formatRupiah(transaction.bundleDiscount)}</span>
                  </div>
                ) : null}
                {cfg.showSavings && transaction.discountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Hemat / Diskon</span>
                    <span className="tabular-nums">-{formatRupiah(transaction.discountAmount)}</span>
                  </div>
                )}
                {cfg.showTax && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {transaction.taxAmount > 0 ? `PPN (${transaction.taxRate}%)` : 'Pajak (Non PPN)'}
                    </span>
                    <span className="tabular-nums">
                      {transaction.taxAmount > 0 ? formatRupiah(transaction.taxAmount) : 'Rp 0'}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                  <span className="font-sans">Total Bayar</span>
                  <span className="tabular-nums">{formatRupiah(transaction.grandTotal)}</span>
                </div>
              </div>

              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-500">Metode</span>
                  <span className="font-sans">{PAYMENT_METHOD_LABELS[transaction.paymentMethod]}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">
                    {transaction.paymentMethod === 'credit' ? 'Uang Muka / DP' : 'Dibayar'}
                  </span>
                  <span className="tabular-nums">{formatRupiah(transaction.amountPaid)}</span>
                </div>
                {transaction.paymentMethod === 'credit' ? (
                  <>
                    <div className="flex justify-between font-semibold text-amber-800">
                      <span>Sisa Piutang</span>
                      <span className="tabular-nums">{formatRupiah(remainingCreditBalance)}</span>
                    </div>
                    {transaction.dueDate && (
                      <div className="flex justify-between">
                        <span className="text-slate-500">Jatuh Tempo</span>
                        <span className="tabular-nums">{transaction.dueDate}</span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Kembalian</span>
                    <span className="tabular-nums">{formatRupiah(transaction.changeAmount)}</span>
                  </div>
                )}
              </div>

              {(cfg.promoMessage || cfg.footerMessage) && (
                <div className="text-center text-[11px] text-slate-500 font-sans pt-3 border-t border-dashed border-slate-300 space-y-1 leading-relaxed">
                  {cfg.promoMessage && <p className="font-medium text-slate-700">{cfg.promoMessage}</p>}
                  {cfg.footerMessage && <p>{cfg.footerMessage}</p>}
                </div>
              )}
            </div>
          ) : (
            /* Large Invoice (A4 / A5) On-Screen Preview */
            <div className="bg-white border border-zinc-200 rounded-xl p-5 sm:p-6 text-xs text-slate-800 space-y-4 w-full shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="space-y-0.5">
                  <p className="text-base font-bold text-slate-900">{store.name}</p>
                  {transaction.branchName && (
                    <p className="text-xs font-semibold text-slate-700">{transaction.branchName}</p>
                  )}
                  {(transaction.branchAddress || store.address) && (
                    <p className="text-[11px] text-slate-500">
                      {transaction.branchAddress || store.address}
                    </p>
                  )}
                  {(transaction.branchPhone || store.phone) && (
                    <p className="text-[11px] text-slate-500">
                      Telp: {transaction.branchPhone || store.phone}
                    </p>
                  )}
                </div>
                <div className="sm:text-right space-y-0.5">
                  <p
                    className={`text-sm font-bold tracking-wide ${
                      transaction.status === 'voided' ? 'text-rose-700' : 'text-teal-700'
                    }`}
                  >
                    {transaction.status === 'voided'
                      ? 'NOTA PENJUALAN (VOID)'
                      : transaction.paymentMethod === 'credit'
                        ? 'FAKTUR PENJUALAN (TEMPO)'
                        : 'NOTA PENJUALAN'}
                  </p>
                  <p className="font-mono text-[11px] text-slate-700">
                    No. Nota: <strong>{transaction.invoiceNumber}</strong>
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {formatDateTime(transaction.createdAt)}
                  </p>
                  {cfg.showCashier && (
                    <p className="text-[11px] text-slate-500">Kasir: {transaction.cashierName}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div>
                  <span className="font-semibold text-slate-600">Kepada Yth:</span>{' '}
                  <span className="font-semibold text-slate-900">{transaction.memberName}</span>{' '}
                  <span className="text-slate-500">
                    ({MEMBER_TIER_LABELS[transaction.memberTier]})
                  </span>
                </div>
                <div className="text-slate-600">
                  Metode: <strong>{PAYMENT_METHOD_LABELS[transaction.paymentMethod]}</strong>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-teal-700 text-white">
                      <th className="py-1.5 px-2 w-8 text-center">No</th>
                      {cfg.showSku && <th className="py-1.5 px-2 w-24">SKU</th>}
                      <th className="py-1.5 px-2">Nama Barang</th>
                      <th className="py-1.5 px-2 w-14 text-center">Qty</th>
                      <th className="py-1.5 px-2 w-16 text-center">Satuan</th>
                      <th className="py-1.5 px-2 w-24 text-right">Harga</th>
                      <th className="py-1.5 px-2 w-28 text-right">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {transaction.items.map((item, idx) => (
                      <tr key={item.id}>
                        <td className="py-1.5 px-2 text-center font-mono text-slate-500">
                          {idx + 1}
                        </td>
                        {cfg.showSku && (
                          <td className="py-1.5 px-2 font-mono text-slate-500">{item.sku}</td>
                        )}
                        <td className="py-1.5 px-2 font-medium text-slate-900">
                          {item.productName}
                        </td>
                        <td className="py-1.5 px-2 text-center font-mono tabular-nums">
                          {formatNumber(item.qty)}
                        </td>
                        <td className="py-1.5 px-2 text-center uppercase text-slate-600">
                          {item.unit}
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                          {formatNumber(item.unitPrice)}
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatNumber(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                <div className="sm:col-span-7 space-y-2">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] italic text-slate-700">
                    Terbilang: <strong className="not-italic">{terbilangRupiah(transaction.grandTotal)}</strong>
                  </div>
                  {transaction.notes && (
                    <p className="text-[11px] text-slate-500">Catatan: {transaction.notes}</p>
                  )}
                </div>
                <div className="sm:col-span-5 space-y-1 text-[11px] font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-sans">Subtotal</span>
                    <span>{formatRupiah(transaction.subtotal)}</span>
                  </div>
                  {transaction.bundleDiscount && transaction.bundleDiscount > 0 ? (
                    <div className="flex justify-between text-emerald-700">
                      <span className="font-sans">Potongan Bundling</span>
                      <span>-{formatRupiah(transaction.bundleDiscount)}</span>
                    </div>
                  ) : null}
                  {cfg.showSavings && transaction.discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span className="font-sans">Diskon</span>
                      <span>-{formatRupiah(transaction.discountAmount)}</span>
                    </div>
                  )}
                  {cfg.showTax && (
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">
                        {transaction.taxAmount > 0 ? `PPN (${transaction.taxRate}%)` : 'Pajak (Non PPN)'}
                      </span>
                      <span>
                        {transaction.taxAmount > 0 ? formatRupiah(transaction.taxAmount) : 'Rp 0'}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-xs font-bold text-teal-800 bg-teal-50 px-2 py-1 rounded">
                    <span className="font-sans">TOTAL BAYAR</span>
                    <span>{formatRupiah(transaction.grandTotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-sans">
                      {transaction.paymentMethod === 'credit' ? 'Uang Muka / DP' : 'Dibayar'}
                    </span>
                    <span>{formatRupiah(transaction.amountPaid)}</span>
                  </div>
                  {transaction.paymentMethod === 'credit' ? (
                    <div className="flex justify-between font-semibold text-amber-800">
                      <span className="font-sans">Sisa Piutang</span>
                      <span>{formatRupiah(remainingCreditBalance)}</span>
                    </div>
                  ) : (
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Kembalian</span>
                      <span>{formatRupiah(transaction.changeAmount)}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-6 pt-4 text-center text-[11px] text-slate-600">
                <div>
                  <p>Penerima / Pembeli,</p>
                  <p className="mt-8 font-semibold text-slate-900">
                    {transaction.memberName && transaction.memberName !== 'Pembeli Umum'
                      ? transaction.memberName
                      : '( ........................ )'}
                  </p>
                </div>
                <div>
                  <p>Hormat Kami,</p>
                  <p className="mt-8 font-semibold text-slate-900">
                    {transaction.cashierName || store.name}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Multi-channel Print & PDF Actions (Thermal + Nota Besar A4/A5) */}
        <div className="px-5 py-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121620] space-y-2.5">
          {/* Large Invoice A4 / A5 Row */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => exportLargeInvoicePdf(store, transaction, 'a4')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-xl transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Cetak Nota Besar (A4)
            </button>
            <button
              type="button"
              onClick={() => exportLargeInvoicePdf(store, transaction, 'a5')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-xl transition-colors cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              Cetak Nota ½ A4 (A5)
            </button>
          </div>

          {/* Thermal Receipt Actions Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={handleBluetoothPrint}
              disabled={printingBt}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-white dark:text-zinc-950 bg-zinc-900 dark:bg-white hover:bg-zinc-800 dark:hover:bg-zinc-200 rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Bluetooth className="w-3.5 h-3.5" />
              {printingBt
                ? 'Cetak...'
                : btState.connected
                  ? 'Thermal BT'
                  : 'Cetak BT'}
            </button>
            <button
              type="button"
              onClick={() => exportReceiptPdf(store, transaction)}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Struk PDF
            </button>
            <button
              type="button"
              onClick={handleWebPrint}
              disabled={printingWeb}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {printingWeb ? 'Siapkan...' : 'Print Web'}
            </button>
            <button
              type="button"
              onClick={handleRawBtAndroid}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5" />
              RawBT HP
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 text-xs font-semibold text-zinc-600 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-xl cursor-pointer"
          >
            Selesai &amp; Tutup
          </button>
        </div>
      </div>
    </div>
  );
};

