import JsBarcode from 'jsbarcode';
import jsPDF from 'jspdf';
import {
  BarcodeFormat,
  BranchRecord,
  LabelElement,
  LabelElementType,
  LabelTemplate,
  Product,
  StoreConfig,
} from '../types/pos';
import { formatRupiah } from './pricing';
import { openPdfPreview } from './pdfPreviewBus';
import { WebPrintResult, printHtmlDocument } from './webPrint';

export interface LabelQueueItem {
  productId: string;
  qty: number;
}

export const LABEL_ELEMENT_META: Record<
  LabelElementType,
  {
    label: string;
    group: 'identitas' | 'harga' | 'barcode' | 'dekorasi';
    defaultW: number;
    defaultH: number;
    defaultFontSize: number;
    defaultBold: boolean;
    defaultAlign: 'left' | 'center' | 'right';
    defaultPrefix?: string;
    sampleText: string;
  }
> = {
  store_name: {
    label: 'Nama Toko',
    group: 'identitas',
    defaultW: 36,
    defaultH: 4,
    defaultFontSize: 6.5,
    defaultBold: true,
    defaultAlign: 'center',
    sampleText: 'Toko Buku & ATK KasirNusa',
  },
  branch_name: {
    label: 'Nama Cabang',
    group: 'identitas',
    defaultW: 24,
    defaultH: 3.5,
    defaultFontSize: 5.5,
    defaultBold: false,
    defaultAlign: 'right',
    sampleText: 'Toko Pusat',
  },
  product_name: {
    label: 'Nama Barang / Judul Buku',
    group: 'identitas',
    defaultW: 36,
    defaultH: 7,
    defaultFontSize: 7.5,
    defaultBold: true,
    defaultAlign: 'left',
    sampleText: 'Novel Bumi (Edisi Revisi)',
  },
  price_retail: {
    label: 'Harga Eceran',
    group: 'harga',
    defaultW: 26,
    defaultH: 6,
    defaultFontSize: 11,
    defaultBold: true,
    defaultAlign: 'left',
    sampleText: 'Rp 99.000',
  },
  price_member: {
    label: 'Harga Member',
    group: 'harga',
    defaultW: 24,
    defaultH: 4,
    defaultFontSize: 6.5,
    defaultBold: false,
    defaultAlign: 'left',
    defaultPrefix: 'Member: ',
    sampleText: 'Member: Rp 92.000',
  },
  price_gold: {
    label: 'Harga Instansi',
    group: 'harga',
    defaultW: 24,
    defaultH: 4,
    defaultFontSize: 6.5,
    defaultBold: false,
    defaultAlign: 'left',
    defaultPrefix: 'Instansi: ',
    sampleText: 'Instansi: Rp 88.000',
  },
  price_wholesale: {
    label: 'Harga Grosir',
    group: 'harga',
    defaultW: 26,
    defaultH: 4,
    defaultFontSize: 6.5,
    defaultBold: false,
    defaultAlign: 'left',
    defaultPrefix: 'Grosir: ',
    sampleText: 'Grosir: Rp 82.000',
  },
  barcode: {
    label: 'Barcode / ISBN',
    group: 'barcode',
    defaultW: 34,
    defaultH: 10,
    defaultFontSize: 6.5,
    defaultBold: false,
    defaultAlign: 'center',
    sampleText: '9786020332956',
  },
  sku: {
    label: 'Kode SKU',
    group: 'barcode',
    defaultW: 20,
    defaultH: 3.5,
    defaultFontSize: 6,
    defaultBold: false,
    defaultAlign: 'left',
    defaultPrefix: 'SKU: ',
    sampleText: 'SKU: BKU-NVL-001',
  },
  shelf_location: {
    label: 'Lokasi Rak',
    group: 'identitas',
    defaultW: 16,
    defaultH: 3.8,
    defaultFontSize: 6,
    defaultBold: true,
    defaultAlign: 'right',
    defaultPrefix: 'Rak ',
    sampleText: 'Rak F1',
  },
  publisher_brand: {
    label: 'Penerbit / Merek',
    group: 'identitas',
    defaultW: 28,
    defaultH: 3.5,
    defaultFontSize: 5.5,
    defaultBold: false,
    defaultAlign: 'left',
    sampleText: 'Gramedia Pustaka Utama',
  },
  author_variant: {
    label: 'Pengarang / Varian',
    group: 'identitas',
    defaultW: 28,
    defaultH: 3.5,
    defaultFontSize: 5.5,
    defaultBold: false,
    defaultAlign: 'left',
    sampleText: 'Tere Liye',
  },
  category: {
    label: 'Kategori',
    group: 'identitas',
    defaultW: 24,
    defaultH: 3.5,
    defaultFontSize: 5.5,
    defaultBold: false,
    defaultAlign: 'left',
    sampleText: 'Novel & Fiksi',
  },
  custom_text: {
    label: 'Teks Kustom',
    group: 'dekorasi',
    defaultW: 20,
    defaultH: 4,
    defaultFontSize: 6.5,
    defaultBold: true,
    defaultAlign: 'center',
    sampleText: 'BUKU ORIGINAL',
  },
  divider: {
    label: 'Garis Pemisah',
    group: 'dekorasi',
    defaultW: 36,
    defaultH: 0.6,
    defaultFontSize: 6,
    defaultBold: false,
    defaultAlign: 'left',
    sampleText: '',
  },
};

export const DEFAULT_LABEL_TEMPLATES: LabelTemplate[] = [
  {
    id: 'tpl_thermal_40x30',
    name: 'Stiker Thermal 40 × 30 mm (Standar)',
    description: 'Ukuran paling umum untuk label harga + barcode ATK & buku (1 kolom roll).',
    paperMode: 'thermal',
    labelWidthMm: 40,
    labelHeightMm: 30,
    columns: 1,
    rowsPerPage: 1,
    gapXMm: 2,
    gapYMm: 2,
    marginTopMm: 1,
    marginLeftMm: 1,
    showBorder: true,
    borderRadiusMm: 1.5,
    showCutMarks: false,
    isPreset: true,
    elements: [
      {
        id: 'el_store',
        type: 'store_name',
        visible: true,
        x: 2,
        y: 1.5,
        w: 24,
        h: 3.5,
        fontSize: 5.5,
        fontWeight: 'bold',
        align: 'left',
        color: '#334155',
        bgColor: '',
        maxLines: 1,
      },
      {
        id: 'el_rack',
        type: 'shelf_location',
        visible: true,
        x: 26,
        y: 1.5,
        w: 12,
        h: 3.5,
        fontSize: 5.5,
        fontWeight: 'bold',
        align: 'right',
        color: '#0f172a',
        bgColor: '',
        prefix: '',
        maxLines: 1,
      },
      {
        id: 'el_div',
        type: 'divider',
        visible: true,
        x: 2,
        y: 5.2,
        w: 36,
        h: 0.5,
        fontSize: 6,
        fontWeight: 'normal',
        align: 'left',
        color: '#cbd5e1',
      },
      {
        id: 'el_name',
        type: 'product_name',
        visible: true,
        x: 2,
        y: 6,
        w: 36,
        h: 6.5,
        fontSize: 7,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        bgColor: '',
        maxLines: 2,
      },
      {
        id: 'el_price',
        type: 'price_retail',
        visible: true,
        x: 2,
        y: 12.8,
        w: 36,
        h: 5.2,
        fontSize: 10.5,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        bgColor: '',
        maxLines: 1,
      },
      {
        id: 'el_barcode',
        type: 'barcode',
        visible: true,
        x: 2,
        y: 18.5,
        w: 36,
        h: 10,
        fontSize: 6,
        fontWeight: 'normal',
        align: 'center',
        color: '#0f172a',
        barcodeFormat: 'CODE128',
        barcodeSource: 'barcode',
        showBarcodeText: true,
      },
    ],
  },
  {
    id: 'tpl_thermal_33x15_2col',
    name: 'Stiker Thermal 33 × 15 mm (2 Kolom)',
    description: 'Label ringkas 2 baris sejajar untuk pulpen, penghapus, dan ATK kecil.',
    paperMode: 'thermal',
    labelWidthMm: 33,
    labelHeightMm: 15,
    columns: 2,
    rowsPerPage: 1,
    gapXMm: 2,
    gapYMm: 2,
    marginTopMm: 1,
    marginLeftMm: 1,
    showBorder: true,
    borderRadiusMm: 1,
    showCutMarks: false,
    isPreset: true,
    elements: [
      {
        id: 'el_name_33',
        type: 'product_name',
        visible: true,
        x: 1.5,
        y: 1,
        w: 30,
        h: 3.5,
        fontSize: 5.5,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        maxLines: 1,
      },
      {
        id: 'el_barcode_33',
        type: 'barcode',
        visible: true,
        x: 1.5,
        y: 4.5,
        w: 30,
        h: 6.2,
        fontSize: 4.8,
        fontWeight: 'normal',
        align: 'center',
        color: '#0f172a',
        barcodeFormat: 'CODE128',
        barcodeSource: 'barcode',
        showBarcodeText: true,
      },
      {
        id: 'el_price_33',
        type: 'price_retail',
        visible: true,
        x: 1.5,
        y: 10.8,
        w: 18,
        h: 3.4,
        fontSize: 7,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        maxLines: 1,
      },
      {
        id: 'el_sku_33',
        type: 'sku',
        visible: true,
        x: 19.5,
        y: 11.1,
        w: 12,
        h: 3,
        fontSize: 4.8,
        fontWeight: 'normal',
        align: 'right',
        color: '#475569',
        maxLines: 1,
      },
    ],
  },
  {
    id: 'tpl_thermal_50x30_book',
    name: 'Label Buku & ISBN 50 × 30 mm',
    description: 'Menampilkan judul buku, pengarang/penerbit, lokasi rak, ISBN barcode & harga.',
    paperMode: 'thermal',
    labelWidthMm: 50,
    labelHeightMm: 30,
    columns: 1,
    rowsPerPage: 1,
    gapXMm: 2,
    gapYMm: 2,
    marginTopMm: 1,
    marginLeftMm: 1,
    showBorder: true,
    borderRadiusMm: 1.5,
    showCutMarks: false,
    isPreset: true,
    elements: [
      {
        id: 'el_b_store',
        type: 'store_name',
        visible: true,
        x: 2.5,
        y: 1.5,
        w: 31,
        h: 3.5,
        fontSize: 6,
        fontWeight: 'bold',
        align: 'left',
        color: '#334155',
        maxLines: 1,
      },
      {
        id: 'el_b_rack',
        type: 'shelf_location',
        visible: true,
        x: 34,
        y: 1.5,
        w: 13.5,
        h: 3.5,
        fontSize: 6,
        fontWeight: 'bold',
        align: 'center',
        color: '#ffffff',
        bgColor: '#0f172a',
        maxLines: 1,
      },
      {
        id: 'el_b_name',
        type: 'product_name',
        visible: true,
        x: 2.5,
        y: 5.8,
        w: 45,
        h: 6.5,
        fontSize: 7.8,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        maxLines: 2,
      },
      {
        id: 'el_b_author',
        type: 'author_variant',
        visible: true,
        x: 2.5,
        y: 12.2,
        w: 24,
        h: 3.5,
        fontSize: 5.8,
        fontWeight: 'normal',
        align: 'left',
        color: '#475569',
        maxLines: 1,
      },
      {
        id: 'el_b_pub',
        type: 'publisher_brand',
        visible: true,
        x: 26.5,
        y: 12.2,
        w: 21,
        h: 3.5,
        fontSize: 5.8,
        fontWeight: 'normal',
        align: 'right',
        color: '#475569',
        maxLines: 1,
      },
      {
        id: 'el_b_barcode',
        type: 'barcode',
        visible: true,
        x: 2.5,
        y: 16.5,
        w: 27,
        h: 11.5,
        fontSize: 5.8,
        fontWeight: 'normal',
        align: 'center',
        color: '#0f172a',
        barcodeFormat: 'CODE128',
        barcodeSource: 'barcode',
        showBarcodeText: true,
      },
      {
        id: 'el_b_price',
        type: 'price_retail',
        visible: true,
        x: 30,
        y: 17.5,
        w: 17.5,
        h: 5.5,
        fontSize: 9.5,
        fontWeight: 'bold',
        align: 'right',
        color: '#0f172a',
        maxLines: 1,
      },
      {
        id: 'el_b_member',
        type: 'price_member',
        visible: true,
        x: 30,
        y: 23.5,
        w: 17.5,
        h: 3.8,
        fontSize: 5.5,
        fontWeight: 'normal',
        align: 'right',
        color: '#334155',
        prefix: 'Mbr ',
        maxLines: 1,
      },
    ],
  },
  {
    id: 'tpl_shelf_70x35_a4',
    name: 'Label Harga Rak / Gondola 70 × 35 mm (A4)',
    description: 'Tag harga besar untuk etalase rak buku & ATK — 2 kolom × 7 baris per lembar A4.',
    paperMode: 'a4',
    labelWidthMm: 70,
    labelHeightMm: 35,
    columns: 2,
    rowsPerPage: 7,
    gapXMm: 8,
    gapYMm: 4,
    marginTopMm: 12,
    marginLeftMm: 31,
    showBorder: true,
    borderRadiusMm: 2,
    showCutMarks: true,
    isPreset: true,
    elements: [
      {
        id: 'el_s_store',
        type: 'store_name',
        visible: true,
        x: 3,
        y: 2,
        w: 44,
        h: 4,
        fontSize: 7,
        fontWeight: 'bold',
        align: 'left',
        color: '#475569',
        maxLines: 1,
      },
      {
        id: 'el_s_rack',
        type: 'shelf_location',
        visible: true,
        x: 48,
        y: 2,
        w: 19,
        h: 4,
        fontSize: 7,
        fontWeight: 'bold',
        align: 'right',
        color: '#0f172a',
        prefix: 'Rak: ',
        maxLines: 1,
      },
      {
        id: 'el_s_name',
        type: 'product_name',
        visible: true,
        x: 3,
        y: 6.5,
        w: 64,
        h: 8.5,
        fontSize: 9.5,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        maxLines: 2,
      },
      {
        id: 'el_s_price',
        type: 'price_retail',
        visible: true,
        x: 3,
        y: 16,
        w: 36,
        h: 9,
        fontSize: 15,
        fontWeight: 'bold',
        align: 'center',
        color: '#ffffff',
        bgColor: '#0f172a',
        maxLines: 1,
      },
      {
        id: 'el_s_member',
        type: 'price_member',
        visible: true,
        x: 3,
        y: 26,
        w: 36,
        h: 3.8,
        fontSize: 6.5,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f766e',
        prefix: 'Member: ',
        maxLines: 1,
      },
      {
        id: 'el_s_grosir',
        type: 'price_wholesale',
        visible: true,
        x: 3,
        y: 29.8,
        w: 36,
        h: 3.6,
        fontSize: 6,
        fontWeight: 'normal',
        align: 'left',
        color: '#475569',
        prefix: 'Grosir: ',
        maxLines: 1,
      },
      {
        id: 'el_s_barcode',
        type: 'barcode',
        visible: true,
        x: 40.5,
        y: 16,
        w: 26.5,
        h: 16,
        fontSize: 6,
        fontWeight: 'normal',
        align: 'center',
        color: '#0f172a',
        barcodeFormat: 'CODE128',
        barcodeSource: 'barcode',
        showBarcodeText: true,
      },
    ],
  },
  {
    id: 'tpl_tj103_a4',
    name: 'Stiker Tom & Jerry 103 (A4, 3 × 4)',
    description: 'Format kertas stiker A4 siap tempel 64 × 32 mm (12 label per lembar).',
    paperMode: 'a4',
    labelWidthMm: 64,
    labelHeightMm: 32,
    columns: 3,
    rowsPerPage: 4,
    gapXMm: 3,
    gapYMm: 4,
    marginTopMm: 14,
    marginLeftMm: 6,
    showBorder: true,
    borderRadiusMm: 1.5,
    showCutMarks: true,
    isPreset: true,
    elements: [
      {
        id: 'el_tj_store',
        type: 'branch_name',
        visible: true,
        x: 2.5,
        y: 1.8,
        w: 38,
        h: 3.5,
        fontSize: 6,
        fontWeight: 'bold',
        align: 'left',
        color: '#475569',
        maxLines: 1,
      },
      {
        id: 'el_tj_sku',
        type: 'sku',
        visible: true,
        x: 41,
        y: 1.8,
        w: 20.5,
        h: 3.5,
        fontSize: 5.8,
        fontWeight: 'normal',
        align: 'right',
        color: '#64748b',
        maxLines: 1,
      },
      {
        id: 'el_tj_name',
        type: 'product_name',
        visible: true,
        x: 2.5,
        y: 5.8,
        w: 59,
        h: 7.2,
        fontSize: 8.5,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        maxLines: 2,
      },
      {
        id: 'el_tj_price',
        type: 'price_retail',
        visible: true,
        x: 2.5,
        y: 13.5,
        w: 59,
        h: 5.8,
        fontSize: 12,
        fontWeight: 'bold',
        align: 'left',
        color: '#0f172a',
        maxLines: 1,
      },
      {
        id: 'el_tj_barcode',
        type: 'barcode',
        visible: true,
        x: 2.5,
        y: 19.8,
        w: 59,
        h: 10.8,
        fontSize: 6,
        fontWeight: 'normal',
        align: 'center',
        color: '#0f172a',
        barcodeFormat: 'CODE128',
        barcodeSource: 'barcode',
        showBarcodeText: true,
      },
    ],
  },
];

export function getEffectiveTemplates(store: StoreConfig): LabelTemplate[] {
  if (Array.isArray(store.labelTemplates) && store.labelTemplates.length > 0) {
    return store.labelTemplates;
  }
  return DEFAULT_LABEL_TEMPLATES;
}

export function createNewElement(type: LabelElementType, template: LabelTemplate): LabelElement {
  const meta = LABEL_ELEMENT_META[type];
  const w = Math.min(meta.defaultW, Math.max(8, template.labelWidthMm - 4));
  const h = Math.min(meta.defaultH, Math.max(type === 'divider' ? 0.5 : 3, template.labelHeightMm - 3));
  const x = Math.max(1, Math.round(((template.labelWidthMm - w) / 2) * 10) / 10);
  const y = Math.max(1, Math.round(((template.labelHeightMm - h) / 2) * 10) / 10);
  return {
    id: `el_${type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    visible: true,
    x,
    y,
    w: Math.round(w * 10) / 10,
    h: Math.round(h * 10) / 10,
    fontSize: meta.defaultFontSize,
    fontWeight: meta.defaultBold ? 'bold' : 'normal',
    align: meta.defaultAlign,
    color: type === 'divider' ? '#cbd5e1' : '#0f172a',
    bgColor: '',
    prefix: meta.defaultPrefix || '',
    suffix: '',
    customText: type === 'custom_text' ? meta.sampleText : '',
    barcodeFormat: type === 'barcode' ? 'CODE128' : undefined,
    barcodeSource: type === 'barcode' ? 'barcode' : undefined,
    showBarcodeText: type === 'barcode' ? true : undefined,
    maxLines: type === 'product_name' ? 2 : 1,
  };
}

export function resolveBarcodeValue(el: LabelElement, product: Product): string {
  const raw =
    el.barcodeSource === 'sku'
      ? product.sku || product.barcode
      : product.barcode || product.sku;
  return (raw || '000000000000').trim();
}

export function resolveElementText(
  el: LabelElement,
  product: Product,
  store: StoreConfig,
  branch?: BranchRecord
): string {
  let core = '';
  switch (el.type) {
    case 'store_name':
      core = store.name || 'KasirNusa';
      break;
    case 'branch_name':
      core = branch?.name || store.name || 'Toko Pusat';
      break;
    case 'product_name':
      core = product.name;
      break;
    case 'price_retail':
      core = formatRupiah(product.priceRetail);
      break;
    case 'price_member':
      core = formatRupiah(product.priceMember);
      break;
    case 'price_gold':
      core = formatRupiah(product.priceGold);
      break;
    case 'price_wholesale':
      core = `${formatRupiah(product.priceWholesale)} (>=${product.wholesaleMinQty})`;
      break;
    case 'barcode':
      core = resolveBarcodeValue(el, product);
      break;
    case 'sku':
      core = product.sku;
      break;
    case 'shelf_location':
      core = product.shelfLocation || '-';
      break;
    case 'publisher_brand':
      core = product.publisherBrand || product.distributorName || '-';
      break;
    case 'author_variant':
      core = product.authorVariant || '-';
      break;
    case 'category':
      core = product.category || '-';
      break;
    case 'custom_text':
      core = el.customText || '';
      break;
    case 'divider':
      return '';
  }
  return `${el.prefix || ''}${core}${el.suffix || ''}`;
}

const barcodeCache = new Map<string, string>();

function pickSafeBarcodeFormat(value: string, preferred: BarcodeFormat): BarcodeFormat {
  const cleaned = value.trim();
  if (preferred === 'EAN13') {
    if (/^\d{12,13}$/.test(cleaned)) return 'EAN13';
    return 'CODE128';
  }
  if (preferred === 'CODE39') {
    if (/^[0-9A-Z\-. $/+%]+$/.test(cleaned.toUpperCase())) return 'CODE39';
    return 'CODE128';
  }
  return 'CODE128';
}

export function renderBarcodeDataUrl(params: {
  value: string;
  format?: BarcodeFormat;
  showText?: boolean;
  lineColor?: string;
}): string {
  const rawValue = (params.value || '000000000000').trim() || '000000000000';
  const preferred: BarcodeFormat = params.format || 'CODE128';
  const format = pickSafeBarcodeFormat(rawValue, preferred);
  const encodedVal = format === 'CODE39' ? rawValue.toUpperCase() : rawValue;
  const showText = params.showText !== false;
  const lineColor = params.lineColor || '#0f172a';

  const cacheKey = `${encodedVal}|${format}|${showText ? 1 : 0}|${lineColor}`;
  const cached = barcodeCache.get(cacheKey);
  if (cached) return cached;

  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');

  const tryEncode = (val: string, fmt: string) => {
    JsBarcode(canvas, val, {
      format: fmt,
      width: 2.2,
      height: 54,
      displayValue: showText,
      font: 'monospace',
      fontSize: 15,
      textMargin: 2,
      margin: 2,
      background: '#ffffff',
      lineColor,
    });
  };

  try {
    tryEncode(encodedVal, format);
  } catch {
    try {
      tryEncode(rawValue.replace(/[^\x20-\x7E]/g, '') || '000000', 'CODE128');
    } catch {
      return '';
    }
  }

  const dataUrl = canvas.toDataURL('image/png');
  if (barcodeCache.size > 400) {
    barcodeCache.clear();
  }
  barcodeCache.set(cacheKey, dataUrl);
  return dataUrl;
}

function hexToRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex) return fallback;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return fallback;
}

export function computeA4Rows(template: LabelTemplate): number {
  if (template.rowsPerPage && template.rowsPerPage > 0) {
    return template.rowsPerPage;
  }
  const usableH = 297 - template.marginTopMm * 2;
  const step = template.labelHeightMm + template.gapYMm;
  if (step <= 0) return 1;
  return Math.max(1, Math.floor((usableH + template.gapYMm) / step));
}

export function expandLabelQueue(queue: LabelQueueItem[], products: Product[]): Product[] {
  const map = new Map(products.map((p) => [p.id, p]));
  const result: Product[] = [];
  for (const item of queue) {
    const prod = map.get(item.productId);
    if (!prod) continue;
    const count = Math.max(0, Math.min(500, Math.round(item.qty)));
    for (let i = 0; i < count; i++) {
      result.push(prod);
    }
  }
  return result;
}

function drawLabelOnPdf(
  doc: jsPDF,
  template: LabelTemplate,
  product: Product,
  store: StoreConfig,
  branch: BranchRecord | undefined,
  originX: number,
  originY: number
) {
  const { labelWidthMm: w, labelHeightMm: h, showBorder, borderRadiusMm, showCutMarks } = template;

  if (showBorder) {
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    if (borderRadiusMm > 0) {
      doc.roundedRect(originX, originY, w, h, borderRadiusMm, borderRadiusMm, 'S');
    } else {
      doc.rect(originX, originY, w, h, 'S');
    }
  }

  if (showCutMarks && template.paperMode === 'a4') {
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.15);
    const m = 1.6;
    // Top-left
    doc.line(originX - m, originY, originX - 0.3, originY);
    doc.line(originX, originY - m, originX, originY - 0.3);
    // Top-right
    doc.line(originX + w + 0.3, originY, originX + w + m, originY);
    doc.line(originX + w, originY - m, originX + w, originY - 0.3);
    // Bottom-left
    doc.line(originX - m, originY + h, originX - 0.3, originY + h);
    doc.line(originX, originY + h + 0.3, originX, originY + h + m);
    // Bottom-right
    doc.line(originX + w + 0.3, originY + h, originX + w + m, originY + h);
    doc.line(originX + w, originY + h + 0.3, originX + w, originY + h + m);
  }

  for (const el of template.elements) {
    if (!el.visible) continue;
    const ex = originX + el.x;
    const ey = originY + el.y;

    if (el.type === 'divider') {
      const [r, g, b] = hexToRgb(el.color, [203, 213, 225]);
      doc.setDrawColor(r, g, b);
      doc.setLineWidth(Math.max(0.15, Math.min(1.5, el.h * 0.45)));
      doc.line(ex, ey + el.h / 2, ex + el.w, ey + el.h / 2);
      continue;
    }

    if (el.type === 'barcode') {
      const codeVal = resolveBarcodeValue(el, product);
      const dataUrl = renderBarcodeDataUrl({
        value: codeVal,
        format: el.barcodeFormat,
        showText: el.showBarcodeText,
        lineColor: el.color || '#0f172a',
      });
      if (dataUrl) {
        doc.addImage(dataUrl, 'PNG', ex, ey, el.w, el.h, undefined, 'FAST');
      }
      continue;
    }

    // Optional background badge behind text element
    if (el.bgColor) {
      const [br, bg, bb] = hexToRgb(el.bgColor, [15, 23, 42]);
      doc.setFillColor(br, bg, bb);
      doc.roundedRect(ex, ey, el.w, el.h, 0.8, 0.8, 'F');
    }

    const text = resolveElementText(el, product, store, branch);
    if (!text) continue;

    const [tr, tg, tb] = hexToRgb(el.color, [15, 23, 42]);
    doc.setTextColor(tr, tg, tb);
    doc.setFont('helvetica', el.fontWeight === 'bold' ? 'bold' : 'normal');
    doc.setFontSize(el.fontSize);

    const padX = el.bgColor ? 1 : 0.3;
    const usableW = Math.max(2, el.w - padX * 2);
    const maxLines = el.maxLines === 2 ? 2 : 1;
    const splitLines: string[] = doc.splitTextToSize(text, usableW);
    const lines = splitLines.slice(0, maxLines);
    if (splitLines.length > maxLines && lines.length > 0) {
      const last = lines[lines.length - 1];
      lines[lines.length - 1] = last.length > 2 ? `${last.slice(0, -1)}…` : last;
    }

    const lineHeightMm = el.fontSize * 0.38;
    const blockH = lines.length * lineHeightMm;
    const startBaselineY = ey + (el.h - blockH) / 2 + lineHeightMm * 0.78;

    let anchorX = ex + padX;
    let alignOpt: 'left' | 'center' | 'right' = 'left';
    if (el.align === 'center') {
      anchorX = ex + el.w / 2;
      alignOpt = 'center';
    } else if (el.align === 'right') {
      anchorX = ex + el.w - padX;
      alignOpt = 'right';
    }

    lines.forEach((line, idx) => {
      doc.text(line, anchorX, startBaselineY + idx * lineHeightMm, { align: alignOpt });
    });
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildLabelHtmlBox(
  template: LabelTemplate,
  product: Product,
  store: StoreConfig,
  branch: BranchRecord | undefined,
  ox: number,
  oy: number
): string {
  const { labelWidthMm: w, labelHeightMm: h, showBorder, borderRadiusMm } = template;
  const borderCss = showBorder ? '0.2mm solid #cbd5e1' : 'none';

  const innerParts: string[] = [];
  for (const el of template.elements) {
    if (!el.visible) continue;
    const basePos = `position:absolute;left:${el.x}mm;top:${el.y}mm;width:${el.w}mm;height:${el.h}mm;box-sizing:border-box;overflow:hidden;`;

    if (el.type === 'divider') {
      const lineH = Math.max(0.2, el.h * 0.45);
      innerParts.push(
        `<div style="${basePos}display:flex;align-items:center;"><div style="width:100%;height:${lineH}mm;background:${escapeHtml(el.color || '#cbd5e1')};"></div></div>`
      );
      continue;
    }

    if (el.type === 'barcode') {
      const codeVal = resolveBarcodeValue(el, product);
      const dataUrl = renderBarcodeDataUrl({
        value: codeVal,
        format: el.barcodeFormat,
        showText: el.showBarcodeText,
        lineColor: el.color || '#0f172a',
      });
      if (dataUrl) {
        innerParts.push(
          `<div style="${basePos}"><img src="${dataUrl}" alt="${escapeHtml(codeVal)}" style="width:100%;height:100%;display:block;object-fit:fill;" /></div>`
        );
      }
      continue;
    }

    const text = resolveElementText(el, product, store, branch);
    if (!text) continue;

    const justify =
      el.align === 'center' ? 'center' : el.align === 'right' ? 'flex-end' : 'flex-start';
    const bgCss = el.bgColor
      ? `background:${escapeHtml(el.bgColor)};border-radius:0.8mm;padding:0 1mm;`
      : 'padding:0 0.3mm;';
    const clamp = el.maxLines === 2 ? 2 : 1;

    innerParts.push(
      `<div style="${basePos}display:flex;align-items:center;justify-content:${justify};text-align:${el.align};${bgCss}"><div style="width:100%;color:${escapeHtml(el.color || '#0f172a')};font-size:${el.fontSize}pt;font-weight:${el.fontWeight === 'bold' ? 700 : 400};line-height:1.15;font-family:Arial,Helvetica,sans-serif;display:-webkit-box;-webkit-line-clamp:${clamp};-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;">${escapeHtml(text)}</div></div>`
    );
  }

  return `<div style="position:absolute;left:${ox}mm;top:${oy}mm;width:${w}mm;height:${h}mm;border:${borderCss};border-radius:${borderRadiusMm}mm;background:#ffffff;box-sizing:border-box;overflow:hidden;">${innerParts.join('')}</div>`;
}

/**
 * Prints labels directly at exact 1:1 millimeter scale via an isolated hidden iframe.
 * Works reliably inside sandboxed iframes without printing surrounding app chrome or blank pages.
 */
export function printLabelsDirectly(params: {
  template: LabelTemplate;
  items: Product[];
  store: StoreConfig;
  branch?: BranchRecord;
}): Promise<WebPrintResult> {
  const { template, items, store, branch } = params;
  if (items.length === 0 || typeof document === 'undefined') {
    return Promise.resolve({
      opened: false,
      openedInNewTab: false,
      blockedBySandbox: false,
      printTabUrl: '',
    });
  }

  const cols = Math.max(1, template.columns);
  const pagesHtml: string[] = [];
  let pageSizeCss = 'A4 portrait';
  let sheetW = 210;
  let sheetH = 297;

  if (template.paperMode === 'thermal') {
    sheetW =
      template.marginLeftMm * 2 + cols * template.labelWidthMm + (cols - 1) * template.gapXMm;
    sheetH = template.marginTopMm * 2 + template.labelHeightMm;
    pageSizeCss = `${sheetW}mm ${sheetH}mm`;

    for (let i = 0; i < items.length; i += cols) {
      const boxes: string[] = [];
      for (let c = 0; c < cols; c++) {
        const prod = items[i + c];
        if (!prod) break;
        const ox = template.marginLeftMm + c * (template.labelWidthMm + template.gapXMm);
        const oy = template.marginTopMm;
        boxes.push(buildLabelHtmlBox(template, prod, store, branch, ox, oy));
      }
      pagesHtml.push(
        `<div class="label-page" style="position:relative;width:${sheetW}mm;height:${sheetH}mm;page-break-after:always;break-after:page;overflow:hidden;background:#ffffff;">${boxes.join('')}</div>`
      );
    }
  } else {
    const rows = computeA4Rows(template);
    const perPage = Math.max(1, cols * rows);
    for (let start = 0; start < items.length; start += perPage) {
      const slice = items.slice(start, start + perPage);
      const boxes: string[] = [];
      slice.forEach((prod, slot) => {
        const col = slot % cols;
        const row = Math.floor(slot / cols);
        const ox = template.marginLeftMm + col * (template.labelWidthMm + template.gapXMm);
        const oy = template.marginTopMm + row * (template.labelHeightMm + template.gapYMm);
        boxes.push(buildLabelHtmlBox(template, prod, store, branch, ox, oy));
      });
      pagesHtml.push(
        `<div class="label-page" style="position:relative;width:210mm;height:297mm;page-break-after:always;break-after:page;overflow:hidden;background:#ffffff;">${boxes.join('')}</div>`
      );
    }
  }

  return printHtmlDocument({
    title: `Cetak Label - ${template.name} (${items.length} stiker)`,
    pageSizeCss,
    widthCss: `${sheetW}mm`,
    bodyHtml: pagesHtml.join(''),
    extraCss: `.label-page:last-child { page-break-after: auto !important; break-after: auto !important; }`,
  });
}

export function exportLabelsPdf(params: {
  template: LabelTemplate;
  items: Product[];
  store: StoreConfig;
  branch?: BranchRecord;
  mode?: 'preview' | 'download';
}): void {
  const { template, items, store, branch, mode = 'preview' } = params;
  if (items.length === 0) return;

  const cols = Math.max(1, template.columns);
  const slug = template.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28);
  const dateStamp = new Date().toISOString().slice(0, 10);

  let doc: jsPDF;
  let filename: string;

  if (template.paperMode === 'thermal') {
    const pageW =
      template.marginLeftMm * 2 + cols * template.labelWidthMm + (cols - 1) * template.gapXMm;
    const pageH = template.marginTopMm * 2 + template.labelHeightMm;
    doc = new jsPDF({
      orientation: pageW >= pageH ? 'landscape' : 'portrait',
      unit: 'mm',
      format: [pageW, pageH],
    });

    for (let i = 0; i < items.length; i += cols) {
      if (i > 0) {
        doc.addPage([pageW, pageH], pageW >= pageH ? 'landscape' : 'portrait');
      }
      for (let c = 0; c < cols; c++) {
        const prod = items[i + c];
        if (!prod) break;
        const ox = template.marginLeftMm + c * (template.labelWidthMm + template.gapXMm);
        const oy = template.marginTopMm;
        drawLabelOnPdf(doc, template, prod, store, branch, ox, oy);
      }
    }
    filename = `label-thermal-${slug}-${dateStamp}.pdf`;
  } else {
    // A4 Sheet Mode (210 x 297 mm)
    const rows = computeA4Rows(template);
    const perPage = Math.max(1, cols * rows);
    doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    items.forEach((prod, index) => {
      if (index > 0 && index % perPage === 0) {
        doc.addPage('a4', 'portrait');
      }
      const slot = index % perPage;
      const col = slot % cols;
      const row = Math.floor(slot / cols);
      const ox = template.marginLeftMm + col * (template.labelWidthMm + template.gapXMm);
      const oy = template.marginTopMm + row * (template.labelHeightMm + template.gapYMm);
      drawLabelOnPdf(doc, template, prod, store, branch, ox, oy);
    });
    filename = `label-a4-${slug}-${dateStamp}.pdf`;
  }

  if (mode === 'download') {
    doc.save(filename);
    return;
  }

  openPdfPreview(doc, filename, `Pratinjau Label — ${template.name} (${items.length} stiker)`, {
    customPrintHandler: () => printLabelsDirectly({ template, items, store, branch }),
  });
}
