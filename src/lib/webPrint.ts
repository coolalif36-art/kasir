import {
  APPLIED_TIER_LABELS,
  CASH_MOVEMENT_CATEGORY_LABELS,
  CASH_MOVEMENT_SOURCE_LABELS,
  CashMovementRecord,
  CashierShiftRecord,
  MEMBER_TIER_LABELS,
  PAYMENT_METHOD_LABELS,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import { getSessionToken } from './apiClient';
import { formatDateTime, formatNumber, formatRupiah } from './pricing';

export interface WebPrintResult {
  opened: boolean;
  openedInNewTab: boolean;
  blockedBySandbox: boolean;
  printTabUrl: string;
}

const PRINT_ROOT_ID = 'kasirnusa-print-root';
const PRINT_STYLE_ID = 'kasirnusa-print-style';

let activePrintTabBlobUrl: string | null = null;

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function escapePrintHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanupPrintDom() {
  const existingRoot = document.getElementById(PRINT_ROOT_ID);
  if (existingRoot) existingRoot.remove();
  const existingStyle = document.getElementById(PRINT_STYLE_ID);
  if (existingStyle) existingStyle.remove();
}

/**
 * Synchronously submits a POST form to a new unsandboxed browser tab (_blank)
 * without using window.open(), preserving user gesture activation so Chrome/Edge
 * immediately opens the real HTTP document and triggers window.print() automatically.
 */
function submitServerPrintForm(action: string, fields: Record<string, string>): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = action;
    form.target = '_blank';
    form.style.display = 'none';

    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }

    document.body.appendChild(form);
    form.submit();
    window.setTimeout(() => form.remove(), 500);
    return true;
  } catch {
    return false;
  }
}

export function printPdfViaServerTab(pdfBase64: string, filename: string): boolean {
  const token = getSessionToken();
  if (!token || !pdfBase64) return false;
  return submitServerPrintForm('/api/print/pdf', {
    token,
    filename,
    pdfBase64,
  });
}

function buildStandalonePrintHtml(params: {
  title: string;
  pageSizeCss: string;
  widthCss: string;
  bodyHtml: string;
  extraCss?: string;
}): string {
  const { title, pageSizeCss, widthCss, bodyHtml, extraCss = '' } = params;
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapePrintHtml(title)}</title>
<style>
  @page { size: ${pageSizeCss}; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body {
    margin: 0;
    padding: 0;
    background: #f4f4f5;
    color: #09090b;
    font-family: 'Courier New', Courier, monospace;
  }
  .print-toolbar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 16px;
    background: #18181b;
    color: #ffffff;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
  }
  .print-toolbar-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .print-toolbar-btn {
    border: 0;
    border-radius: 8px;
    background: #0d9488;
    color: #ffffff;
    font-weight: 600;
    font-size: 13px;
    padding: 8px 14px;
    cursor: pointer;
    white-space: nowrap;
  }
  .print-toolbar-btn:hover { background: #0f766e; }
  .print-stage {
    padding: 20px 12px 40px;
    display: flex;
    justify-content: center;
  }
  .print-surface {
    background: #ffffff;
    width: ${widthCss};
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
  }
  ${extraCss}
  @media print {
    html, body {
      background: #ffffff !important;
      width: ${widthCss} !important;
      margin: 0 !important;
      padding: 0 !important;
    }
    .no-print { display: none !important; }
    .print-stage { padding: 0 !important; display: block !important; }
    .print-surface {
      box-shadow: none !important;
      width: ${widthCss} !important;
      margin: 0 !important;
    }
  }
</style>
</head>
<body>
  <div class="print-toolbar no-print">
    <div class="print-toolbar-title">${escapePrintHtml(title)}</div>
    <button type="button" class="print-toolbar-btn" onclick="window.print()">Cetak Sekarang (Ctrl+P)</button>
  </div>
  <div class="print-stage">
    <div class="print-surface">${bodyHtml}</div>
  </div>
</body>
</html>`;
}

/**
 * Unified direct browser Web Print engine.
 * - Inside an iframe (like AI Studio preview): synchronously submits a server-rendered HTTP print page
 *   in an unsandboxed new tab (/api/print/render) which auto-triggers the native Print Dialog in 1 click!
 * - In a normal top-level browser tab: mounts an isolated print root directly under document.body and
 *   invokes window.print() in-place without leaving the app.
 */
export async function printHtmlDocument(params: {
  title: string;
  pageSizeCss: string;
  widthCss: string;
  bodyHtml: string;
  extraCss?: string;
}): Promise<WebPrintResult> {
  const { title, pageSizeCss, widthCss, bodyHtml, extraCss = '' } = params;

  const standaloneHtml = buildStandalonePrintHtml({
    title,
    pageSizeCss,
    widthCss,
    bodyHtml,
    extraCss,
  });

  if (activePrintTabBlobUrl) {
    URL.revokeObjectURL(activePrintTabBlobUrl);
    activePrintTabBlobUrl = null;
  }
  const blob = new Blob([standaloneHtml], { type: 'text/html;charset=utf-8' });
  const printTabUrl = URL.createObjectURL(blob);
  activePrintTabBlobUrl = printTabUrl;

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { opened: false, openedInNewTab: false, blockedBySandbox: true, printTabUrl };
  }

  // When running inside a sandboxed preview iframe, bypass iframe print restriction
  // by opening our authenticated server-rendered print page synchronously in a fresh top-level tab.
  const token = getSessionToken();
  if (isRunningInIframe() && token) {
    const submitted = submitServerPrintForm('/api/print/render', {
      token,
      title,
      pageSizeCss,
      widthCss,
      bodyHtml,
      extraCss,
    });
    if (submitted) {
      return {
        opened: true,
        openedInNewTab: true,
        blockedBySandbox: false,
        printTabUrl,
      };
    }
  }

  cleanupPrintDom();

  const styleEl = document.createElement('style');
  styleEl.id = PRINT_STYLE_ID;
  styleEl.textContent = `
    @media screen {
      #${PRINT_ROOT_ID} {
        position: fixed !important;
        left: -10000px !important;
        top: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
        width: ${widthCss};
      }
    }
    @media print {
      @page { size: ${pageSizeCss}; margin: 0; }
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        color: #000000 !important;
        height: auto !important;
        overflow: visible !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body > *:not(#${PRINT_ROOT_ID}) {
        display: none !important;
      }
      #${PRINT_ROOT_ID} {
        display: block !important;
        position: static !important;
        left: auto !important;
        top: auto !important;
        visibility: visible !important;
        width: ${widthCss} !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        color: #000000 !important;
      }
      #${PRINT_ROOT_ID} * {
        visibility: visible !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
    }
    ${extraCss}
  `;

  const rootEl = document.createElement('div');
  rootEl.id = PRINT_ROOT_ID;
  rootEl.setAttribute('aria-hidden', 'true');
  rootEl.innerHTML = bodyHtml;

  document.head.appendChild(styleEl);
  document.body.appendChild(rootEl);

  const imgs = Array.from(rootEl.querySelectorAll('img'));
  if (imgs.length > 0) {
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) {
          return typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve();
        }
        return new Promise<void>((res) => {
          const done = () => res();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          window.setTimeout(done, 1500);
        });
      })
    );
  }

  await new Promise<void>((resolve) =>
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  );

  return new Promise<WebPrintResult>((resolve) => {
    let beforePrintFired = false;
    let settled = false;

    const handleBeforePrint = () => {
      beforePrintFired = true;
    };

    const handleAfterPrint = () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
      cleanupPrintDom();
    };

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);

    const t0 = performance.now();
    try {
      window.print();
    } catch {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
      cleanupPrintDom();
      settled = true;
      resolve({ opened: false, openedInNewTab: false, blockedBySandbox: true, printTabUrl });
      return;
    }

    const elapsed = performance.now() - t0;

    if (beforePrintFired || elapsed >= 120) {
      settled = true;
      window.setTimeout(() => {
        window.removeEventListener('beforeprint', handleBeforePrint);
        window.removeEventListener('afterprint', handleAfterPrint);
        cleanupPrintDom();
      }, 45000);
      resolve({ opened: true, openedInNewTab: false, blockedBySandbox: false, printTabUrl });
      return;
    }

    window.setTimeout(() => {
      if (settled) return;
      settled = true;
      if (beforePrintFired) {
        window.setTimeout(() => {
          window.removeEventListener('beforeprint', handleBeforePrint);
          window.removeEventListener('afterprint', handleAfterPrint);
          cleanupPrintDom();
        }, 45000);
        resolve({ opened: true, openedInNewTab: false, blockedBySandbox: false, printTabUrl });
      } else {
        window.removeEventListener('beforeprint', handleBeforePrint);
        window.removeEventListener('afterprint', handleAfterPrint);
        cleanupPrintDom();
        resolve({ opened: false, openedInNewTab: false, blockedBySandbox: true, printTabUrl });
      }
    }, 240);
  });
}

function buildSingleReceiptBodyHtml(store: StoreConfig, transaction: TransactionRecord): string {
  const cfg = store.receipt;
  const is58 = cfg.paperWidth === '58mm';
  const address = transaction.branchAddress || store.address;
  const phone = transaction.branchPhone || store.phone;
  const isCredit = transaction.paymentMethod === 'credit';
  const remaining =
    typeof transaction.remainingBalance === 'number'
      ? Math.max(0, transaction.remainingBalance)
      : Math.max(0, transaction.grandTotal - transaction.amountPaid);

  const itemsHtml = transaction.items
    .map((item) => {
      const skuLine = cfg.showSku
        ? `<div class="rc-muted" style="font-size:${is58 ? '9px' : '10px'}">SKU: ${escapePrintHtml(item.sku)}</div>`
        : '';
      const tierLine = cfg.showPriceTier
        ? `<span>${escapePrintHtml(APPLIED_TIER_LABELS[item.appliedTier])}</span>`
        : '';
      return `
        <div class="rc-item">
          <div class="rc-row rc-bold">
            <span class="rc-item-name">${escapePrintHtml(item.productName)}</span>
            <span class="rc-num">${escapePrintHtml(formatRupiah(item.lineTotal))}</span>
          </div>
          ${skuLine}
          <div class="rc-row rc-muted">
            <span class="rc-num">${item.qty} ${escapePrintHtml(item.unit)} x ${escapePrintHtml(formatRupiah(item.unitPrice))}</span>
            ${tierLine}
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="rc-sheet ${is58 ? 'rc-58' : 'rc-80'}">
      <div class="rc-center rc-section">
        <div class="rc-store-name">${escapePrintHtml(store.name)}</div>
        ${transaction.branchName ? `<div class="rc-branch">${escapePrintHtml(transaction.branchName)}</div>` : ''}
        ${cfg.headerSubtitle ? `<div class="rc-sub">${escapePrintHtml(cfg.headerSubtitle)}</div>` : ''}
        ${address ? `<div class="rc-sub">${escapePrintHtml(address)}</div>` : ''}
        ${phone ? `<div class="rc-sub">Telp: ${escapePrintHtml(phone)}</div>` : ''}
      </div>

      <div class="rc-section">
        <div class="rc-row"><span class="rc-muted">Nota</span><span class="rc-num rc-bold">${escapePrintHtml(transaction.invoiceNumber)}</span></div>
        ${transaction.branchName ? `<div class="rc-row"><span class="rc-muted">Cabang</span><span>${escapePrintHtml(transaction.branchName)}</span></div>` : ''}
        <div class="rc-row"><span class="rc-muted">Waktu</span><span class="rc-num">${escapePrintHtml(formatDateTime(transaction.createdAt))}</span></div>
        ${cfg.showCashier ? `<div class="rc-row"><span class="rc-muted">Kasir</span><span>${escapePrintHtml(transaction.cashierName)}</span></div>` : ''}
        ${cfg.showMember ? `<div class="rc-row"><span class="rc-muted">Pelanggan</span><span>${escapePrintHtml(transaction.memberName)} (${escapePrintHtml(MEMBER_TIER_LABELS[transaction.memberTier])})</span></div>` : ''}
        ${transaction.status === 'voided' ? `<div class="rc-row rc-bold" style="margin-top:3px"><span>Status</span><span>DIBATALKAN (VOID)</span></div>` : ''}
      </div>

      <div class="rc-section">
        ${itemsHtml}
      </div>

      <div class="rc-section">
        <div class="rc-row">
          <span class="rc-muted">Subtotal (${transaction.itemCount} item)</span>
          <span class="rc-num">${escapePrintHtml(formatRupiah(transaction.subtotal))}</span>
        </div>
        ${
          transaction.bundleDiscount && transaction.bundleDiscount > 0
            ? `<div class="rc-row">
                <span>Potongan Bundling</span>
                <span class="rc-num">-${escapePrintHtml(formatRupiah(transaction.bundleDiscount))}</span>
              </div>`
            : ''
        }
        ${
          cfg.showSavings && transaction.discountAmount > 0
            ? `<div class="rc-row">
                <span>Hemat / Diskon</span>
                <span class="rc-num">-${escapePrintHtml(formatRupiah(transaction.discountAmount))}</span>
              </div>`
            : ''
        }
        ${
          cfg.showTax
            ? `<div class="rc-row">
                <span class="rc-muted">${transaction.taxAmount > 0 ? `PPN (${transaction.taxRate}%)` : 'Pajak (Non PPN)'}</span>
                <span class="rc-num">${transaction.taxAmount > 0 ? escapePrintHtml(formatRupiah(transaction.taxAmount)) : 'Rp 0'}</span>
              </div>`
            : ''
        }
        <div class="rc-row rc-total">
          <span>TOTAL BAYAR</span>
          <span class="rc-num">${escapePrintHtml(formatRupiah(transaction.grandTotal))}</span>
        </div>
      </div>

      <div class="rc-section">
        <div class="rc-row">
          <span class="rc-muted">Metode</span>
          <span>${escapePrintHtml(PAYMENT_METHOD_LABELS[transaction.paymentMethod])}</span>
        </div>
        <div class="rc-row">
          <span class="rc-muted">${isCredit ? 'Uang Muka / DP' : 'Dibayar'}</span>
          <span class="rc-num">${escapePrintHtml(formatRupiah(transaction.amountPaid))}</span>
        </div>
        ${
          isCredit
            ? `<div class="rc-row rc-bold">
                <span>Sisa Piutang</span>
                <span class="rc-num">${escapePrintHtml(formatRupiah(remaining))}</span>
              </div>
              ${
                transaction.dueDate
                  ? `<div class="rc-row">
                      <span class="rc-muted">Jatuh Tempo</span>
                      <span class="rc-num">${escapePrintHtml(transaction.dueDate)}</span>
                    </div>`
                  : ''
              }`
            : `<div class="rc-row">
                <span class="rc-muted">Kembalian</span>
                <span class="rc-num">${escapePrintHtml(formatRupiah(transaction.changeAmount))}</span>
              </div>`
        }
      </div>

      ${
        cfg.promoMessage || cfg.footerMessage
          ? `<div class="rc-center rc-footer">
              ${cfg.promoMessage ? `<div class="rc-bold">${escapePrintHtml(cfg.promoMessage)}</div>` : ''}
              ${cfg.footerMessage ? `<div>${escapePrintHtml(cfg.footerMessage)}</div>` : ''}
            </div>`
          : ''
      }
    </div>
  `;
}

export function printReceiptWeb(
  store: StoreConfig,
  transaction: TransactionRecord
): Promise<WebPrintResult> {
  const widthMm = store.receipt.paperWidth === '58mm' ? 58 : 80;
  const copies = Math.max(1, Math.min(3, store.receipt.copies || 1));
  const singleCopyHtml = buildSingleReceiptBodyHtml(store, transaction);
  const allCopiesHtml = Array.from({ length: copies }, () => singleCopyHtml).join('');

  const receiptCss = `
    .rc-sheet {
      width: ${widthMm}mm;
      padding: ${widthMm === 58 ? '3mm 2.5mm 6mm' : '4mm 3.5mm 7mm'};
      background: #ffffff;
      color: #000000;
      font-family: 'Courier New', Courier, monospace;
      font-size: ${widthMm === 58 ? '10px' : '11px'};
      line-height: 1.38;
      page-break-after: always;
      break-after: page;
    }
    .rc-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .rc-center { text-align: center; }
    .rc-store-name { font-size: ${widthMm === 58 ? '13px' : '14px'}; font-weight: 700; letter-spacing: 0.01em; }
    .rc-branch { font-size: ${widthMm === 58 ? '10.5px' : '11.5px'}; font-weight: 700; margin-top: 2px; }
    .rc-sub { font-size: ${widthMm === 58 ? '9.5px' : '10px'}; color: #27272a; margin-top: 1px; }
    .rc-section {
      padding: 6px 0;
      border-bottom: 1px dashed #52525b;
    }
    .rc-section:first-child { padding-top: 0; }
    .rc-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 6px;
    }
    .rc-item { margin-bottom: 5px; }
    .rc-item:last-child { margin-bottom: 0; }
    .rc-item-name { flex: 1; word-break: break-word; }
    .rc-bold { font-weight: 700; }
    .rc-muted { color: #3f3f46; }
    .rc-num { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .rc-total {
      margin-top: 5px;
      padding-top: 5px;
      border-top: 1px solid #18181b;
      font-size: ${widthMm === 58 ? '12px' : '13px'};
      font-weight: 700;
    }
    .rc-footer {
      padding-top: 7px;
      font-size: ${widthMm === 58 ? '9.5px' : '10px'};
      color: #27272a;
      line-height: 1.45;
    }
  `;

  return printHtmlDocument({
    title: `Nota ${transaction.invoiceNumber} - ${store.name}`,
    pageSizeCss: `${widthMm}mm auto`,
    widthCss: `${widthMm}mm`,
    bodyHtml: allCopiesHtml,
    extraCss: receiptCss,
  });
}

export function printShiftClosingThermalWeb(params: {
  store: StoreConfig;
  shift: CashierShiftRecord;
  cashMovements: CashMovementRecord[];
}): Promise<WebPrintResult> {
  const { store, shift, cashMovements } = params;
  const widthMm = store.receipt.paperWidth === '58mm' ? 58 : 80;
  const is58 = widthMm === 58;

  const drawerIn = shift.drawerCashInTotal || 0;
  const drawerOut = shift.drawerExpenseTotal || 0;
  const nonDrawerOut = shift.nonDrawerExpenseTotal || 0;
  const qris = shift.qrisSalesTotal || 0;
  const transfer = shift.transferSalesTotal || 0;
  const card = shift.cardSalesTotal || 0;
  const credit = shift.creditSalesTotal || 0;
  const gross =
    shift.grossSalesTotal ?? shift.cashSalesTotal + shift.nonCashSalesTotal + credit;
  const discount = shift.discountTotal || 0;
  const tax = shift.taxTotal || 0;

  const varianceText =
    shift.variance === null
      ? 'Belum ditutup'
      : shift.variance === 0
        ? 'Rp 0 (PAS)'
        : shift.variance > 0
          ? `+${formatRupiah(shift.variance)} (LEBIH)`
          : `-${formatRupiah(Math.abs(shift.variance))} (KURANG)`;

  const movementsHtml =
    cashMovements.length === 0
      ? `<div class="rc-muted" style="text-align:center;padding:2px 0;">Tidak ada pengeluaran / mutasi kas</div>`
      : cashMovements
          .map((m) => {
            const sign = m.type === 'cash_in' ? '+' : '-';
            const srcLabel = CASH_MOVEMENT_SOURCE_LABELS[m.source] || m.source;
            const catShort = (CASH_MOVEMENT_CATEGORY_LABELS[m.category] || m.category).split(' (')[0];
            return `
              <div class="rc-item">
                <div class="rc-row rc-bold">
                  <span class="rc-item-name">${escapePrintHtml(m.description)}</span>
                  <span class="rc-num">${sign}${escapePrintHtml(formatRupiah(m.amount))}</span>
                </div>
                <div class="rc-row rc-muted" style="font-size:${is58 ? '9px' : '9.5px'}">
                  <span>${escapePrintHtml(srcLabel)} · ${escapePrintHtml(catShort)}</span>
                </div>
              </div>
            `;
          })
          .join('');

  const bodyHtml = `
    <div class="rc-sheet">
      <div class="rc-center rc-section">
        <div class="rc-store-name">${escapePrintHtml(store.name)}</div>
        <div class="rc-branch">${escapePrintHtml(shift.branchName)}</div>
        <div class="rc-bold" style="margin-top:4px;font-size:${is58 ? '11px' : '12px'}">
          ${shift.status === 'closed' ? 'LAPORAN TUTUP KASIR (Z-REPORT)' : 'LAPORAN SHIFT BERJALAN (X-REPORT)'}
        </div>
      </div>

      <div class="rc-section">
        <div class="rc-row"><span class="rc-muted">No Shift</span><span class="rc-num rc-bold">${escapePrintHtml(shift.shiftNumber)}</span></div>
        <div class="rc-row"><span class="rc-muted">Kasir</span><span>${escapePrintHtml(shift.cashierName)}</span></div>
        <div class="rc-row"><span class="rc-muted">Buka</span><span class="rc-num">${escapePrintHtml(formatDateTime(shift.openedAt))}</span></div>
        <div class="rc-row"><span class="rc-muted">Tutup</span><span class="rc-num">${shift.closedAt ? escapePrintHtml(formatDateTime(shift.closedAt)) : 'Masih Aktif'}</span></div>
        <div class="rc-row"><span class="rc-muted">Total Nota</span><span class="rc-num rc-bold">${formatNumber(shift.transactionCount)} transaksi</span></div>
      </div>

      <div class="rc-section">
        <div class="rc-bold" style="margin-bottom:4px;">RINGKASAN PENJUALAN KASIR</div>
        <div class="rc-row"><span>Tunai (Cash)</span><span class="rc-num">${escapePrintHtml(formatRupiah(shift.cashSalesTotal))}</span></div>
        ${qris > 0 ? `<div class="rc-row"><span>QRIS</span><span class="rc-num">${escapePrintHtml(formatRupiah(qris))}</span></div>` : ''}
        ${transfer > 0 ? `<div class="rc-row"><span>Transfer Bank</span><span class="rc-num">${escapePrintHtml(formatRupiah(transfer))}</span></div>` : ''}
        ${card > 0 ? `<div class="rc-row"><span>Kartu Debit/Kredit</span><span class="rc-num">${escapePrintHtml(formatRupiah(card))}</span></div>` : ''}
        ${
          qris === 0 && transfer === 0 && card === 0 && shift.nonCashSalesTotal > 0
            ? `<div class="rc-row"><span>Non-Tunai</span><span class="rc-num">${escapePrintHtml(formatRupiah(shift.nonCashSalesTotal))}</span></div>`
            : ''
        }
        ${credit > 0 ? `<div class="rc-row"><span>Tempo / Piutang B2B</span><span class="rc-num">${escapePrintHtml(formatRupiah(credit))}</span></div>` : ''}
        ${discount > 0 ? `<div class="rc-row rc-muted"><span>Total Diskon/Bundling</span><span class="rc-num">-${escapePrintHtml(formatRupiah(discount))}</span></div>` : ''}
        ${tax > 0 ? `<div class="rc-row rc-muted"><span>Total PPN</span><span class="rc-num">${escapePrintHtml(formatRupiah(tax))}</span></div>` : ''}
        <div class="rc-row rc-total">
          <span>TOTAL OMZET SHIFT</span>
          <span class="rc-num">${escapePrintHtml(formatRupiah(gross))}</span>
        </div>
      </div>

      <div class="rc-section">
        <div class="rc-bold" style="margin-bottom:4px;">REKAP LACI KAS FISIK</div>
        <div class="rc-row"><span>Modal Awal Laci</span><span class="rc-num">${escapePrintHtml(formatRupiah(shift.openingCash))}</span></div>
        <div class="rc-row"><span>+ Penjualan Tunai</span><span class="rc-num">+${escapePrintHtml(formatRupiah(shift.cashSalesTotal))}</span></div>
        ${
          shift.receivableCashTotal > 0
            ? `<div class="rc-row"><span>+ DP/Cicilan Tunai</span><span class="rc-num">+${escapePrintHtml(formatRupiah(shift.receivableCashTotal))}</span></div>`
            : ''
        }
        ${
          drawerIn > 0
            ? `<div class="rc-row"><span>+ Kas Masuk Laci</span><span class="rc-num">+${escapePrintHtml(formatRupiah(drawerIn))}</span></div>`
            : ''
        }
        ${
          drawerOut > 0
            ? `<div class="rc-row"><span>- Pengeluaran Laci</span><span class="rc-num">-${escapePrintHtml(formatRupiah(drawerOut))}</span></div>`
            : ''
        }
        ${
          shift.cashRefundTotal > 0
            ? `<div class="rc-row"><span>- Refund Retur Tunai</span><span class="rc-num">-${escapePrintHtml(formatRupiah(shift.cashRefundTotal))}</span></div>`
            : ''
        }
        <div class="rc-row rc-total">
          <span>KAS SEHARUSNYA</span>
          <span class="rc-num">${escapePrintHtml(formatRupiah(shift.expectedCash))}</span>
        </div>
        <div class="rc-row rc-bold" style="margin-top:3px;">
          <span>KAS FISIK AKTUAL</span>
          <span class="rc-num">${shift.actualCash !== null ? escapePrintHtml(formatRupiah(shift.actualCash)) : '-'}</span>
        </div>
        <div class="rc-row rc-bold">
          <span>SELISIH KAS</span>
          <span class="rc-num">${escapePrintHtml(varianceText)}</span>
        </div>
        ${
          nonDrawerOut > 0
            ? `<div class="rc-row rc-muted" style="margin-top:4px;font-size:${is58 ? '9px' : '9.5px'}">
                <span>Pengeluaran Non-Laci (Bank/Brankas)</span>
                <span class="rc-num">${escapePrintHtml(formatRupiah(nonDrawerOut))}</span>
              </div>`
            : ''
        }
      </div>

      <div class="rc-section">
        <div class="rc-bold" style="margin-bottom:4px;">PENGELUARAN &amp; MUTASI KAS (${cashMovements.length})</div>
        ${movementsHtml}
      </div>

      ${
        shift.openingNotes || shift.closingNotes
          ? `<div class="rc-section" style="font-size:${is58 ? '9px' : '10px'}">
              ${shift.openingNotes ? `<div><strong>Cat. Buka:</strong> ${escapePrintHtml(shift.openingNotes)}</div>` : ''}
              ${shift.closingNotes ? `<div><strong>Cat. Tutup:</strong> ${escapePrintHtml(shift.closingNotes)}</div>` : ''}
            </div>`
          : ''
      }

      <div class="rc-center rc-footer" style="margin-top:8px;">
        <div style="display:flex;justify-content:space-between;gap:10px;margin-top:8px;">
          <div style="flex:1;text-align:center;">
            <div>Kasir</div>
            <div style="height:26px;"></div>
            <div style="border-top:1px solid #3f3f46;padding-top:2px;">${escapePrintHtml(shift.cashierName)}</div>
          </div>
          <div style="flex:1;text-align:center;">
            <div>Pemeriksa</div>
            <div style="height:26px;"></div>
            <div style="border-top:1px solid #3f3f46;padding-top:2px;">Manajer / Owner</div>
          </div>
        </div>
        <div style="margin-top:8px;font-size:9px;">Dicetak: ${escapePrintHtml(formatDateTime(new Date().toISOString()))}</div>
      </div>
    </div>
  `;

  const thermalCss = `
    .rc-sheet {
      width: ${widthMm}mm;
      padding: ${is58 ? '3mm 2.5mm 6mm' : '4mm 3.5mm 7mm'};
      background: #ffffff;
      color: #000000;
      font-family: 'Courier New', Courier, monospace;
      font-size: ${is58 ? '10px' : '11px'};
      line-height: 1.38;
    }
    .rc-center { text-align: center; }
    .rc-store-name { font-size: ${is58 ? '13px' : '14px'}; font-weight: 700; }
    .rc-branch { font-size: ${is58 ? '10.5px' : '11.5px'}; font-weight: 700; margin-top: 2px; }
    .rc-section { padding: 6px 0; border-bottom: 1px dashed #52525b; }
    .rc-section:first-child { padding-top: 0; }
    .rc-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; }
    .rc-item { margin-bottom: 4px; }
    .rc-item:last-child { margin-bottom: 0; }
    .rc-item-name { flex: 1; word-break: break-word; }
    .rc-bold { font-weight: 700; }
    .rc-muted { color: #3f3f46; }
    .rc-num { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .rc-total {
      margin-top: 5px;
      padding-top: 5px;
      border-top: 1px solid #18181b;
      font-size: ${is58 ? '11.5px' : '12.5px'};
      font-weight: 700;
    }
    .rc-footer { font-size: ${is58 ? '9.5px' : '10px'}; color: #27272a; }
  `;

  return printHtmlDocument({
    title: `Laporan Tutup Kasir ${shift.shiftNumber} - ${shift.cashierName}`,
    pageSizeCss: `${widthMm}mm auto`,
    widthCss: `${widthMm}mm`,
    bodyHtml,
    extraCss: thermalCss,
  });
}
