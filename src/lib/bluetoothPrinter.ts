import {
  APPLIED_TIER_LABELS,
  MEMBER_TIER_LABELS,
  PAYMENT_METHOD_LABELS,
  ReceiptSettings,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import { formatDateTime, formatRupiah } from './pricing';

// Common BLE Thermal Printer Service UUIDs (58mm/80mm Panda, Eppos, RPP02N, MPT-II, Bellav, etc.)
const KNOWN_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];

export interface BluetoothPrinterState {
  connected: boolean;
  deviceName: string;
  supported: boolean;
}

interface MinimalBluetoothCharacteristic {
  properties: {
    write: boolean;
    writeWithoutResponse: boolean;
  };
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

interface MinimalBluetoothDevice {
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryServices: () => Promise<
        Array<{
          getCharacteristics: () => Promise<MinimalBluetoothCharacteristic[]>;
        }>
      >;
    }>;
    disconnect: () => void;
  };
  addEventListener: (type: string, listener: () => void) => void;
}

let activeDevice: MinimalBluetoothDevice | null = null;
let activeCharacteristic: MinimalBluetoothCharacteristic | null = null;
const listeners = new Set<(state: BluetoothPrinterState) => void>();

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function getBluetoothPrinterState(): BluetoothPrinterState {
  return {
    connected: Boolean(activeDevice?.gatt?.connected && activeCharacteristic),
    deviceName: activeDevice?.name || '',
    supported: isWebBluetoothSupported(),
  };
}

function notifyListeners() {
  const state = getBluetoothPrinterState();
  listeners.forEach((cb) => cb(state));
}

export function subscribeBluetoothPrinter(
  cb: (state: BluetoothPrinterState) => void
): () => void {
  listeners.add(cb);
  cb(getBluetoothPrinterState());
  return () => {
    listeners.delete(cb);
  };
}

export async function connectBluetoothPrinter(): Promise<BluetoothPrinterState> {
  if (!isWebBluetoothSupported()) {
    throw new Error(
      'Browser ini belum mendukung Web Bluetooth. Gunakan Chrome di Android/Desktop atau gunakan cetak RawBT/Browser.'
    );
  }

  const bt = (navigator as unknown as {
    bluetooth: {
      requestDevice: (opts: unknown) => Promise<MinimalBluetoothDevice>;
    };
  }).bluetooth;

  const device = await bt.requestDevice({
    acceptAllDevices: true,
    optionalServices: KNOWN_PRINTER_SERVICES,
  });

  if (!device.gatt) {
    throw new Error('Perangkat Bluetooth tidak mendukung layanan GATT untuk cetak thermal.');
  }

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();

  let writableChar: MinimalBluetoothCharacteristic | null = null;
  for (const service of services) {
    try {
      const chars = await service.getCharacteristics();
      for (const ch of chars) {
        if (ch.properties.writeWithoutResponse || ch.properties.write) {
          writableChar = ch;
          break;
        }
      }
      if (writableChar) break;
    } catch {
      // Try next service
    }
  }

  if (!writableChar) {
    device.gatt.disconnect();
    throw new Error(
      'Printer Bluetooth terhubung tetapi jalur cetak ESC/POS tidak ditemukan. Pastikan printer mendukung BLE (atau gunakan RawBT di HP Android).'
    );
  }

  activeDevice = device;
  activeCharacteristic = writableChar;

  device.addEventListener('gattserverdisconnected', () => {
    activeCharacteristic = null;
    notifyListeners();
  });

  notifyListeners();
  return getBluetoothPrinterState();
}

export function disconnectBluetoothPrinter(): void {
  if (activeDevice?.gatt?.connected) {
    activeDevice.gatt.disconnect();
  }
  activeDevice = null;
  activeCharacteristic = null;
  notifyListeners();
}

function sanitizeAscii(text: string): string {
  return text
    .replace(/[^\x20-\x7E\n]/g, (ch) => {
      if (ch === '–' || ch === '—') return '-';
      if (ch === '·') return '.';
      if (ch === '≥') return '>=';
      return ' ';
    });
}

function padLine(left: string, right: string, width: number): string {
  const cleanLeft = sanitizeAscii(left);
  const cleanRight = sanitizeAscii(right);
  const spaceCount = width - cleanLeft.length - cleanRight.length;
  if (spaceCount >= 1) {
    return cleanLeft + ' '.repeat(spaceCount) + cleanRight;
  }
  const maxLeft = Math.max(4, width - cleanRight.length - 1);
  return cleanLeft.slice(0, maxLeft) + ' ' + cleanRight;
}

function wrapText(text: string, width: number): string[] {
  const clean = sanitizeAscii(text).trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.slice(0, width);
    } else if (current.length + 1 + word.length <= width) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word.slice(0, width);
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildEscPosReceipt(
  store: StoreConfig,
  transaction: TransactionRecord,
  overrideSettings?: ReceiptSettings
): Uint8Array {
  const cfg = overrideSettings || store.receipt;
  const width = cfg.paperWidth === '80mm' ? 48 : 32;
  const divider = '-'.repeat(width);
  const eqDivider = '='.repeat(width);
  const encoder = new TextEncoder();
  const chunks: number[] = [];

  const pushBytes = (...bytes: number[]) => chunks.push(...bytes);
  const pushText = (text: string) => {
    const encoded = encoder.encode(sanitizeAscii(text));
    for (let i = 0; i < encoded.length; i++) chunks.push(encoded[i]);
  };
  const pushLine = (text = '') => pushText(`${text}\n`);

  // ESC @ Initialize
  pushBytes(0x1b, 0x40);
  // Center Align + Bold + Double Height for Store Name
  pushBytes(0x1b, 0x61, 0x01);
  pushBytes(0x1b, 0x45, 0x01);
  pushBytes(0x1d, 0x21, 0x01);
  pushLine(store.name);
  // Normal size & weight
  pushBytes(0x1d, 0x21, 0x00);
  pushBytes(0x1b, 0x45, 0x00);

  if (transaction.branchName) {
    pushBytes(0x1b, 0x45, 0x01);
    wrapText(transaction.branchName, width).forEach(pushLine);
    pushBytes(0x1b, 0x45, 0x00);
  }
  if (cfg.headerSubtitle) {
    wrapText(cfg.headerSubtitle, width).forEach(pushLine);
  }
  const receiptAddress = transaction.branchAddress || store.address;
  if (receiptAddress) {
    wrapText(receiptAddress, width).forEach(pushLine);
  }
  const receiptPhone = transaction.branchPhone || store.phone;
  if (receiptPhone) {
    pushLine(`Telp: ${receiptPhone}`);
  }

  // Left Align
  pushBytes(0x1b, 0x61, 0x00);
  pushLine(eqDivider);
  pushLine(padLine('No. Nota', transaction.invoiceNumber, width));
  if (transaction.branchName) {
    pushLine(padLine('Cabang', transaction.branchName, width));
  }
  pushLine(padLine('Waktu', formatDateTime(transaction.createdAt), width));
  if (cfg.showCashier) {
    pushLine(padLine('Kasir', transaction.cashierName, width));
  }
  if (cfg.showMember) {
    pushLine(
      padLine(
        'Pelanggan',
        `${transaction.memberName} (${MEMBER_TIER_LABELS[transaction.memberTier]})`,
        width
      )
    );
  }
  if (transaction.status === 'voided') {
    pushBytes(0x1b, 0x45, 0x01);
    pushLine('*** TRANSAKSI DIBATALKAN (VOID) ***');
    pushBytes(0x1b, 0x45, 0x00);
  }
  pushLine(divider);

  for (const item of transaction.items) {
    pushBytes(0x1b, 0x45, 0x01);
    wrapText(item.productName, width).forEach(pushLine);
    pushBytes(0x1b, 0x45, 0x00);
    if (cfg.showSku) {
      pushLine(`SKU: ${item.sku}`);
    }
    const leftDetail = `${item.qty} ${item.unit} x ${formatRupiah(item.unitPrice)}`;
    pushLine(padLine(leftDetail, formatRupiah(item.lineTotal), width));
    if (cfg.showPriceTier && item.appliedTier !== 'retail') {
      pushLine(`  [${APPLIED_TIER_LABELS[item.appliedTier]}]`);
    }
  }

  pushLine(divider);
  pushLine(padLine(`Subtotal (${transaction.itemCount} item)`, formatRupiah(transaction.subtotal), width));
  if (cfg.showSavings && transaction.discountAmount > 0) {
    pushLine(padLine('Hemat / Diskon', `-${formatRupiah(transaction.discountAmount)}`, width));
  }
  if (cfg.showTax) {
    pushLine(
      padLine(
        transaction.taxAmount > 0 ? `PPN (${transaction.taxRate}%)` : 'Pajak (Non PPN)',
        transaction.taxAmount > 0 ? formatRupiah(transaction.taxAmount) : 'Rp 0',
        width
      )
    );
  }
  pushLine(eqDivider);
  pushBytes(0x1b, 0x45, 0x01);
  pushLine(padLine('TOTAL BAYAR', formatRupiah(transaction.grandTotal), width));
  pushBytes(0x1b, 0x45, 0x00);
  pushLine(padLine('Pembayaran', PAYMENT_METHOD_LABELS[transaction.paymentMethod], width));
  pushLine(padLine('Dibayar', formatRupiah(transaction.amountPaid), width));
  pushLine(padLine('Kembalian', formatRupiah(transaction.changeAmount), width));
  pushLine(divider);

  // Center Footer
  pushBytes(0x1b, 0x61, 0x01);
  if (cfg.promoMessage) {
    wrapText(cfg.promoMessage, width).forEach(pushLine);
  }
  if (cfg.footerMessage) {
    wrapText(cfg.footerMessage, width).forEach(pushLine);
  }
  pushLine('');
  pushLine('');
  pushLine('');

  if (cfg.autoCut) {
    // GS V 66 0 (Partial cut)
    pushBytes(0x1d, 0x56, 0x42, 0x00);
  }

  return new Uint8Array(chunks);
}

export async function printEscPosViaBluetooth(payload: Uint8Array): Promise<void> {
  if (!activeDevice?.gatt?.connected || !activeCharacteristic) {
    await connectBluetoothPrinter();
  }
  if (!activeCharacteristic) {
    throw new Error('Printer Bluetooth belum terhubung.');
  }

  // Send in small 64-byte MTU-safe chunks for broad thermal printer compatibility
  const CHUNK_SIZE = 64;
  for (let offset = 0; offset < payload.length; offset += CHUNK_SIZE) {
    const slice = payload.slice(offset, offset + CHUNK_SIZE);
    if (activeCharacteristic.properties.writeWithoutResponse && activeCharacteristic.writeValueWithoutResponse) {
      await activeCharacteristic.writeValueWithoutResponse(slice);
    } else if (activeCharacteristic.writeValueWithResponse) {
      await activeCharacteristic.writeValueWithResponse(slice);
    } else if (activeCharacteristic.writeValue) {
      await activeCharacteristic.writeValue(slice);
    } else {
      throw new Error('Karakteristik printer tidak mendukung penulisan data.');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export async function printTestBluetoothReceipt(store: StoreConfig): Promise<void> {
  const sampleTx: TransactionRecord = {
    id: 'test',
    invoiceNumber: 'TEST-BT-001',
    cashierId: 'test',
    cashierName: 'Operator Kasir',
    memberId: '',
    memberName: 'Pelanggan Umum',
    memberTier: 'walkin',
    priceMode: 'auto',
    itemCount: 2,
    itemsSummary: 'Tes Cetak Thermal 2x',
    items: [
      {
        id: '1',
        productId: 'p1',
        sku: 'TES-001',
        productName: 'Contoh Produk Thermal',
        unit: 'pcs',
        qty: 2,
        unitPrice: 25000,
        costPrice: 15000,
        appliedTier: 'retail',
        lineTotal: 50000,
      },
    ],
    subtotal: 50000,
    discountAmount: 0,
    taxRate: store.taxRate,
    taxAmount: Math.round((50000 * store.taxRate) / 100),
    grandTotal: 50000 + Math.round((50000 * store.taxRate) / 100),
    totalCost: 30000,
    grossProfit: 20000,
    paymentMethod: 'cash',
    amountPaid: 100000,
    changeAmount: 100000 - (50000 + Math.round((50000 * store.taxRate) / 100)),
    status: 'completed',
    notes: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const bytes = buildEscPosReceipt(store, sampleTx);
  await printEscPosViaBluetooth(bytes);
}

/**
 * Generates an Android RawBT intent URI (classic Bluetooth fallback on Android phones)
 */
export function buildRawBtUrl(payload: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < payload.length; i++) {
    binary += String.fromCharCode(payload[i]);
  }
  const base64 = btoa(binary);
  return `rawbt:base64,${base64}`;
}
