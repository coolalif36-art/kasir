import React, { useEffect, useState } from 'react';
import { Bluetooth, ExternalLink, FileText, Printer, Smartphone, X } from 'lucide-react';
import {
  APPLIED_TIER_LABELS,
  MEMBER_TIER_LABELS,
  MemberTier,
  PAYMENT_METHOD_LABELS,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import { formatDateTime, formatRupiah } from '../lib/pricing';
import {
  BluetoothPrinterState,
  buildEscPosReceipt,
  buildRawBtUrl,
  printEscPosViaBluetooth,
  subscribeBluetoothPrinter,
} from '../lib/bluetoothPrinter';
import { exportReceiptPdf } from '../lib/pdfReports';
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

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-md overflow-hidden my-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <div>
            <h3 className="text-base font-bold text-zinc-900 dark:text-white">Nota Transaksi</h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5">
              {transaction.invoiceNumber}
              {transaction.branchName ? ` · ${transaction.branchName}` : ''} · Kertas {cfg.paperWidth}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup nota"
            className="p-2 text-zinc-500 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-brand-300 dark:border-brand-700 px-3 py-1.5 text-xs font-semibold text-brand-800 dark:text-brand-200 hover:bg-brand-100 dark:hover:bg-brand-900/50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Buka Nota PDF
                </button>
              </div>
            )}
          </div>
        )}

        {/* Printable Thermal Receipt Surface */}
        <div className="p-5 max-h-[55vh] overflow-y-auto bg-zinc-100 dark:bg-zinc-950 flex justify-center">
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
                    <span className="tabular-nums">
                      {formatRupiah(
                        typeof transaction.remainingBalance === 'number'
                          ? Math.max(0, transaction.remainingBalance)
                          : Math.max(0, transaction.grandTotal - transaction.amountPaid)
                      )}
                    </span>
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
        </div>

        {/* Multi-channel Print & PDF Actions */}
        <div className="px-5 py-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121620] space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleBluetoothPrint}
              disabled={printingBt}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-xl transition-colors disabled:opacity-50"
            >
              <Bluetooth className="w-4 h-4" />
              {printingBt
                ? 'Mencetak...'
                : btState.connected
                  ? 'Cetak Bluetooth'
                  : 'Konek & Cetak BT'}
            </button>
            <button
              type="button"
              onClick={() => exportReceiptPdf(store, transaction)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white dark:text-zinc-950 bg-zinc-900 dark:bg-white hover:bg-zinc-800 dark:hover:bg-zinc-200 rounded-xl transition-colors"
            >
              <FileText className="w-4 h-4" />
              Unduh Nota PDF
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={handleWebPrint}
              disabled={printingWeb}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              {printingWeb ? 'Menyiapkan...' : 'Print Web'}
            </button>
            <button
              type="button"
              onClick={handleRawBtAndroid}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              <Smartphone className="w-3.5 h-3.5" />
              RawBT HP
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-xl"
            >
              Selesai
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
