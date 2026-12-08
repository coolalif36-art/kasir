import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile, { SheetData } from 'write-excel-file/browser';
import { getProductBranchStock, Product, ProductType, resolveProductType } from '../types/pos';

export interface ExcelProductRow {
  sku: string;
  barcode: string;
  name: string;
  category: string;
  publisherBrand: string;
  authorVariant: string;
  shelfLocation: string;
  unit: string;
  packUnit: string;
  packConversion: number;
  distributorName: string;
  costPrice: number;
  priceRetail: number;
  priceMember: number;
  priceGold: number;
  priceWholesale: number;
  wholesaleMinQty: number;
  stock: number;
  minStock: number;
  error?: string;
}

const HEADERS = [
  'SKU',
  'Barcode / ISBN',
  'Nama Barang / Judul Buku',
  'Kategori',
  'Penerbit / Merek',
  'Pengarang / Varian',
  'Lokasi Rak',
  'Satuan',
  'Satuan Pak',
  'Isi per Pak',
  'Distributor',
  'HPP',
  'Harga Eceran',
  'Harga Member',
  'Harga Instansi',
  'Harga Grosir',
  'Min Qty Grosir',
  'Stok',
  'Min Stok',
];

const TEMPLATE_DATA: SheetData = [
  HEADERS.map((h) => ({ value: h, fontWeight: 'bold' as const })),
  [
    { value: 'ATK-SDU-38', type: String },
    { value: '8991389220381', type: String },
    { value: 'Buku Tulis Sinar Dunia (SiDU) 38 Lembar', type: String },
    { value: 'Kertas, Buku Tulis & Map', type: String },
    { value: 'Sinar Dunia (SiDU)', type: String },
    { value: '38 Lembar Garis', type: String },
    { value: 'Rak B1', type: String },
    { value: 'pcs', type: String },
    { value: 'pak', type: String },
    { value: 10, type: Number },
    { value: 'CV Sumber Kertas & ATK Jaya', type: String },
    { value: 2800, type: Number },
    { value: 4000, type: Number },
    { value: 3800, type: Number },
    { value: 3500, type: Number },
    { value: 3200, type: Number },
    { value: 10, type: Number },
    { value: 120, type: Number },
    { value: 20, type: Number },
  ],
  [
    { value: 'BKU-NVL-001', type: String },
    { value: '9786020332956', type: String },
    { value: 'Novel Bumi (Edisi Revisi)', type: String },
    { value: 'Novel & Fiksi', type: String },
    { value: 'Gramedia Pustaka Utama', type: String },
    { value: 'Tere Liye', type: String },
    { value: 'Rak F1', type: String },
    { value: 'eksemplar', type: String },
    { value: '', type: String },
    { value: 1, type: Number },
    { value: 'PT Distribusi Buku Nusantara', type: String },
    { value: 68000, type: Number },
    { value: 99000, type: Number },
    { value: 92000, type: Number },
    { value: 88000, type: Number },
    { value: 82000, type: Number },
    { value: 5, type: Number },
    { value: 18, type: Number },
    { value: 4, type: Number },
  ],
];

export async function downloadExcelTemplate(): Promise<void> {
  await writeXlsxFile(TEMPLATE_DATA, {
    sheet: 'Template_Buku_ATK',
    columns: [
      { width: 15 },
      { width: 18 },
      { width: 34 },
      { width: 22 },
      { width: 22 },
      { width: 20 },
      { width: 12 },
      { width: 11 },
      { width: 11 },
      { width: 11 },
      { width: 24 },
      { width: 12 },
      { width: 13 },
      { width: 13 },
      { width: 13 },
      { width: 13 },
      { width: 13 },
      { width: 9 },
      { width: 9 },
    ],
  }).toFile('template-import-buku-atk-kasirnusa.xlsx');
}

export async function exportProductsToExcel(params: {
  products: Product[];
  includeCost: boolean;
  scope?: 'all' | ProductType;
  branchId?: string;
  branchLabel?: string;
}): Promise<void> {
  const { products, includeCost, scope = 'all', branchId, branchLabel } = params;
  const scoped =
    scope === 'all' ? products : products.filter((p) => resolveProductType(p) === scope);
  const getQty = (p: Product) => (branchId ? getProductBranchStock(p, branchId) : p.stock);
  const branchSlug =
    branchId && branchLabel
      ? `-${branchLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`
      : '';

  const dateStamp = new Date().toISOString().slice(0, 10);

  if (scope === 'book') {
    const bookHeaders = [
      'SKU',
      'ISBN / Barcode',
      'Judul Buku',
      'Kategori',
      'Penerbit',
      'Pengarang',
      'Lokasi Rak',
      'Satuan',
      'Distributor',
      ...(includeCost ? ['HPP'] : []),
      'Harga Eceran',
      'Harga Member',
      'Harga Instansi',
      'Harga Grosir',
      'Min Qty Grosir',
      'Stok',
      'Min Stok',
      'Status',
    ];
    const data: SheetData = [
      bookHeaders.map((h) => ({ value: h, fontWeight: 'bold' as const })),
      ...scoped.map((p) => [
        { value: p.sku, type: String },
        { value: p.barcode || '', type: String },
        { value: p.name, type: String },
        { value: p.category, type: String },
        { value: p.publisherBrand || '', type: String },
        { value: p.authorVariant || '', type: String },
        { value: p.shelfLocation || '', type: String },
        { value: p.unit, type: String },
        { value: p.distributorName || '', type: String },
        ...(includeCost ? [{ value: p.costPrice, type: Number }] : []),
        { value: p.priceRetail, type: Number },
        { value: p.priceMember, type: Number },
        { value: p.priceGold, type: Number },
        { value: p.priceWholesale, type: Number },
        { value: p.wholesaleMinQty, type: Number },
        { value: getQty(p), type: Number },
        { value: p.minStock, type: Number },
        { value: p.active ? 'Aktif' : 'Nonaktif', type: String },
      ]),
    ];

    await writeXlsxFile(data, {
      sheet: 'Data_Buku',
      columns: [
        { width: 15 },
        { width: 18 },
        { width: 36 },
        { width: 24 },
        { width: 22 },
        { width: 22 },
        { width: 12 },
        { width: 12 },
        { width: 24 },
        ...(includeCost ? [{ width: 13 }] : []),
        { width: 14 },
        { width: 14 },
        { width: 14 },
        { width: 14 },
        { width: 14 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
      ],
    }).toFile(`export-data-buku${branchSlug}-${dateStamp}.xlsx`);
    return;
  }

  if (scope === 'atk') {
    const atkHeaders = [
      'SKU',
      'Barcode',
      'Nama Barang ATK',
      'Kategori',
      'Merek',
      'Satuan',
      'Satuan Pak',
      'Isi per Pak',
      'Distributor',
      ...(includeCost ? ['HPP'] : []),
      'Harga Eceran',
      'Harga Member',
      'Harga Instansi',
      'Harga Grosir',
      'Min Qty Grosir',
      'Stok',
      'Min Stok',
      'Status',
    ];
    const data: SheetData = [
      atkHeaders.map((h) => ({ value: h, fontWeight: 'bold' as const })),
      ...scoped.map((p) => [
        { value: p.sku, type: String },
        { value: p.barcode || '', type: String },
        { value: p.name, type: String },
        { value: p.category, type: String },
        { value: p.publisherBrand || '', type: String },
        { value: p.unit, type: String },
        { value: p.packUnit || '', type: String },
        { value: p.packConversion || 1, type: Number },
        { value: p.distributorName || '', type: String },
        ...(includeCost ? [{ value: p.costPrice, type: Number }] : []),
        { value: p.priceRetail, type: Number },
        { value: p.priceMember, type: Number },
        { value: p.priceGold, type: Number },
        { value: p.priceWholesale, type: Number },
        { value: p.wholesaleMinQty, type: Number },
        { value: getQty(p), type: Number },
        { value: p.minStock, type: Number },
        { value: p.active ? 'Aktif' : 'Nonaktif', type: String },
      ]),
    ];

    await writeXlsxFile(data, {
      sheet: 'Data_ATK_Lainnya',
      columns: [
        { width: 15 },
        { width: 18 },
        { width: 34 },
        { width: 24 },
        { width: 20 },
        { width: 11 },
        { width: 12 },
        { width: 12 },
        { width: 24 },
        ...(includeCost ? [{ width: 13 }] : []),
        { width: 14 },
        { width: 14 },
        { width: 14 },
        { width: 14 },
        { width: 14 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
      ],
    }).toFile(`export-data-atk${branchSlug}-${dateStamp}.xlsx`);
    return;
  }

  // Export all products using import-compatible column layout
  const allHeaders = [
    'SKU',
    'Barcode / ISBN',
    'Nama Barang / Judul Buku',
    'Tipe',
    'Kategori',
    'Penerbit / Merek',
    'Pengarang / Varian',
    'Lokasi Rak',
    'Satuan',
    'Satuan Pak',
    'Isi per Pak',
    'Distributor',
    ...(includeCost ? ['HPP'] : []),
    'Harga Eceran',
    'Harga Member',
    'Harga Instansi',
    'Harga Grosir',
    'Min Qty Grosir',
    'Stok',
    'Min Stok',
  ];
  const data: SheetData = [
    allHeaders.map((h) => ({ value: h, fontWeight: 'bold' as const })),
    ...scoped.map((p) => [
      { value: p.sku, type: String },
      { value: p.barcode || '', type: String },
      { value: p.name, type: String },
      { value: resolveProductType(p) === 'book' ? 'Buku' : 'ATK', type: String },
      { value: p.category, type: String },
      { value: p.publisherBrand || '', type: String },
      { value: p.authorVariant || '', type: String },
      { value: p.shelfLocation || '', type: String },
      { value: p.unit, type: String },
      { value: p.packUnit || '', type: String },
      { value: p.packConversion || 1, type: Number },
      { value: p.distributorName || '', type: String },
      ...(includeCost ? [{ value: p.costPrice, type: Number }] : []),
      { value: p.priceRetail, type: Number },
      { value: p.priceMember, type: Number },
      { value: p.priceGold, type: Number },
      { value: p.priceWholesale, type: Number },
      { value: p.wholesaleMinQty, type: Number },
      { value: getQty(p), type: Number },
      { value: p.minStock, type: Number },
    ]),
  ];

  await writeXlsxFile(data, {
    sheet: 'Data_Barang_KasirNusa',
    columns: [
      { width: 15 },
      { width: 18 },
      { width: 34 },
      { width: 10 },
      { width: 22 },
      { width: 22 },
      { width: 20 },
      { width: 12 },
      { width: 11 },
      { width: 11 },
      { width: 11 },
      { width: 24 },
      ...(includeCost ? [{ width: 12 }] : []),
      { width: 13 },
      { width: 13 },
      { width: 13 },
      { width: 13 },
      { width: 13 },
      { width: 9 },
      { width: 9 },
    ],
  }).toFile(`export-data-barang${branchSlug}-${dateStamp}.xlsx`);
}

function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentVal += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentVal += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';') {
      currentRow.push(currentVal.trim());
      currentVal = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentVal.trim());
      if (currentRow.some((cell) => cell !== '')) rows.push(currentRow);
      currentRow = [];
      currentVal = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentVal.trim());
      if (currentRow.some((cell) => cell !== '')) rows.push(currentRow);
      currentRow = [];
      currentVal = '';
    } else {
      currentVal += ch;
    }
  }
  if (currentVal.length > 0 || currentRow.length > 0) {
    currentRow.push(currentVal.trim());
    if (currentRow.some((cell) => cell !== '')) rows.push(currentRow);
  }
  return rows;
}

function pickField(row: Record<string, unknown>, candidates: string[]): unknown {
  const entries = Object.entries(row);
  for (const cand of candidates) {
    const target = cand.toLowerCase();
    for (const [k, v] of entries) {
      if (k.trim().toLowerCase() === target) {
        return v;
      }
    }
  }
  return undefined;
}

function toSafeNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, val);
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^0-9.-]/g, '');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  return fallback;
}

export async function parseExcelProductsFile(file: File): Promise<ExcelProductRow[]> {
  const lowerName = file.name.toLowerCase();
  let matrix: Array<Array<unknown>>;

  if (lowerName.endsWith('.csv')) {
    const text = await file.text();
    matrix = parseCsvText(text);
  } else if (lowerName.endsWith('.xlsx')) {
    matrix = await readSheet(file);
  } else {
    throw new Error('Gunakan file format .xlsx (Excel modern) atau .csv.');
  }

  if (matrix.length < 2) {
    throw new Error('File tidak memiliki baris data. Gunakan template yang tersedia.');
  }

  const headerRow = matrix[0].map((cell) => String(cell ?? '').trim());
  const dataRows = matrix.slice(1).filter((row) =>
    row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '')
  );

  if (dataRows.length === 0) {
    throw new Error('File Excel kosong. Gunakan template yang tersedia.');
  }
  if (dataRows.length > 500) {
    throw new Error('Maksimal 500 baris barang per kali import Excel.');
  }

  return dataRows.map((cells, idx) => {
    const row: Record<string, unknown> = {};
    headerRow.forEach((header, colIdx) => {
      if (header) {
        row[header] = cells[colIdx] ?? '';
      }
    });

    const skuRaw = String(pickField(row, ['sku', 'kode', 'kode barang', 'kode produk']) ?? '').trim();
    const barcode = String(pickField(row, ['barcode / isbn', 'isbn', 'barcode', 'ean', 'upc']) ?? '')
      .trim()
      .slice(0, 64);
    const name = String(
      pickField(row, [
        'nama barang / judul buku',
        'judul buku',
        'nama produk',
        'nama barang',
        'nama',
        'product',
        'name',
      ]) ?? ''
    )
      .trim()
      .slice(0, 120);
    const category =
      String(pickField(row, ['kategori', 'category', 'grup']) ?? 'Alat Tulis & Pulpen')
        .trim()
        .slice(0, 60) || 'Alat Tulis & Pulpen';
    const publisherBrand = String(
      pickField(row, ['penerbit / merek', 'penerbit', 'merek', 'brand', 'publisher']) ?? ''
    )
      .trim()
      .slice(0, 80);
    const authorVariant = String(
      pickField(row, ['pengarang / varian', 'pengarang', 'penulis', 'varian', 'author']) ?? ''
    )
      .trim()
      .slice(0, 80);
    const shelfLocation = String(
      pickField(row, ['lokasi rak', 'rak', 'lokasi', 'shelf']) ?? ''
    )
      .trim()
      .slice(0, 40);
    const unit =
      String(pickField(row, ['satuan', 'unit']) ?? 'pcs')
        .trim()
        .slice(0, 24) || 'pcs';
    const packUnit = String(pickField(row, ['satuan pak', 'satuan grosir', 'pack unit']) ?? '')
      .trim()
      .slice(0, 24);
    const packConversion = Math.max(
      1,
      Math.round(toSafeNum(pickField(row, ['isi per pak', 'isi pak', 'konversi', 'pack qty']), 1))
    );
    const distributorName = String(
      pickField(row, ['distributor', 'supplier', 'pemasok']) ?? ''
    )
      .trim()
      .slice(0, 100);

    const costPrice = toSafeNum(
      pickField(row, ['hpp', 'harga modal', 'modal', 'cost', 'harga beli']),
      0
    );
    const priceRetail = toSafeNum(
      pickField(row, ['harga eceran', 'eceran', 'harga jual', 'harga', 'price', 'retail']),
      0
    );
    const priceMember = toSafeNum(
      pickField(row, ['harga member', 'harga pelajar', 'harga silver', 'member', 'silver']),
      priceRetail
    );
    const priceGold = toSafeNum(
      pickField(row, ['harga instansi', 'harga sekolah', 'harga gold', 'gold', 'vip']),
      priceMember
    );
    const priceWholesale = toSafeNum(
      pickField(row, ['harga grosir', 'harga reseller', 'grosir', 'platinum', 'wholesale']),
      priceGold
    );
    const wholesaleMinQty = Math.max(
      1,
      Math.round(
        toSafeNum(pickField(row, ['min qty grosir', 'min grosir', 'qty grosir', 'min qty']), 10)
      )
    );
    const stock = Math.round(toSafeNum(pickField(row, ['stok', 'stock', 'qty', 'jumlah']), 0));
    const minStock = Math.round(
      toSafeNum(pickField(row, ['min stok', 'stok minimum', 'min stock']), 5)
    );

    const sku = (skuRaw || `ATK-${String(idx + 1).padStart(3, '0')}`)
      .replace(/[^a-zA-Z0-9_.-]/g, '-')
      .slice(0, 40);

    let error: string | undefined;
    if (!name) {
      error = 'Nama barang / judul buku kosong';
    } else if (priceRetail <= 0) {
      error = 'Harga eceran harus > 0';
    }

    return {
      sku,
      barcode,
      name,
      category,
      publisherBrand,
      authorVariant,
      shelfLocation,
      unit,
      packUnit,
      packConversion,
      distributorName,
      costPrice,
      priceRetail,
      priceMember,
      priceGold,
      priceWholesale,
      wholesaleMinQty,
      stock,
      minStock,
      error,
    };
  });
}
