import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile, { SheetData } from 'write-excel-file/browser';
import { Distributor, Product, PurchasePaymentMethod } from '../types/pos';

export interface ParsedPurchaseItemRow {
  id: string;
  rowNumber: number;
  rawProductKey: string;
  matchedProductId?: string;
  matchedProductName?: string;
  matchedSku?: string;
  matchedUnit?: string;
  rawQty: number;
  rawUnit: string;
  usedPackConversion: number;
  baseQty: number;
  rawUnitCost: number;
  baseUnitCost: number;
  lineTotal: number;
  warning?: string;
}

export interface ParsedPurchaseInvoiceGroup {
  key: string;
  invoiceNumber: string;
  purchaseDate: string;
  rawDistributor: string;
  matchedDistributorId?: string;
  matchedDistributorName?: string;
  paymentMethod: PurchasePaymentMethod;
  dueDate: string;
  discountAmount: number;
  notes: string;
  items: ParsedPurchaseItemRow[];
  subtotal: number;
  totalAmount: number;
  matchedCount: number;
  unmatchedCount: number;
}

export interface ParsedPurchaseExcelResult {
  fileName: string;
  totalRows: number;
  groups: ParsedPurchaseInvoiceGroup[];
  matchedItemCount: number;
  unmatchedItemCount: number;
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCode(value: unknown): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .trim();
}

function parseNumberCell(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  const str = String(value ?? '')
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!str || str === '-' || str === '—') return 0;
  const cleaned =
    str.includes('.') && str.includes(',')
      ? str.lastIndexOf(',') > str.lastIndexOf('.')
        ? str.replace(/\./g, '').replace(',', '.')
        : str.replace(/,/g, '')
      : str.includes('.') && /^\d{1,3}(\.\d{3})+$/.test(str)
        ? str.replace(/\./g, '')
        : str.includes(',') && /^\d{1,3}(,\d{3})+$/.test(str)
          ? str.replace(/,/g, '')
          : str.replace(',', '.');
  const parsed = Number(cleaned.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function parseDateCell(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(value ?? '').trim();
  if (!s) return new Date().toISOString().slice(0, 10);

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  const idMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (idMatch) {
    return `${idMatch[3]}-${idMatch[2].padStart(2, '0')}-${idMatch[1].padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function parsePaymentMethodCell(value: unknown): PurchasePaymentMethod {
  const s = normalizeText(value);
  if (!s) return 'cash';
  if (s.includes('tempo') || s.includes('kredit') || s.includes('credit') || s.includes('hutang')) {
    return 'credit';
  }
  if (s.includes('transfer') || s.includes('bank') || s.includes('tf')) {
    return 'transfer';
  }
  return 'cash';
}

function parseCsvLines(text: string): unknown[][] {
  const firstLine = text.split(/\r?\n/)[0] || '';
  const delimiter =
    (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows: unknown[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function findColumnIndex(headers: string[], candidateGroups: string[][]): number {
  for (const candidates of candidateGroups) {
    for (let i = 0; i < headers.length; i += 1) {
      const h = headers[i];
      if (!h) continue;
      if (candidates.some((c) => h === c || h.includes(c))) {
        return i;
      }
    }
  }
  return -1;
}

function matchProduct(rawKey: string, products: Product[]): Product | undefined {
  const trimmed = rawKey.trim();
  if (!trimmed) return undefined;
  const code = normalizeCode(trimmed);
  const norm = normalizeText(trimmed);

  // 1. Exact SKU
  const bySku = products.find((p) => normalizeCode(p.sku) === code);
  if (bySku) return bySku;

  // 2. Exact Barcode
  const byBarcode = products.find((p) => p.barcode && normalizeCode(p.barcode) === code);
  if (byBarcode) return byBarcode;

  // 3. Exact Name (case-insensitive)
  const byExactName = products.find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase());
  if (byExactName) return byExactName;

  // 4. Normalized Name
  const byNormName = products.find((p) => normalizeText(p.name) === norm);
  if (byNormName) return byNormName;

  return undefined;
}

function matchDistributor(raw: string, distributors: Distributor[]): Distributor | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const code = normalizeCode(trimmed);
  const norm = normalizeText(trimmed);

  const byCode = distributors.find((d) => normalizeCode(d.code) === code);
  if (byCode) return byCode;

  const byName = distributors.find(
    (d) => d.name.trim().toLowerCase() === trimmed.toLowerCase() || normalizeText(d.name) === norm
  );
  if (byName) return byName;

  return undefined;
}

export async function downloadPurchaseExcelTemplate(
  products: Product[],
  distributors: Distributor[]
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const activeProducts = products.filter((p) => p.active);
  const activeDistributors = distributors.filter((d) => d.active);

  const sampleDist = activeDistributors[0]?.name || 'PT Sumber Makmur ATK';
  const sampleP1 = activeProducts[0];
  const sampleP2 = activeProducts[1] || activeProducts[0];

  const headerStyle = {
    fontWeight: 'bold' as const,
    backgroundColor: '#0F766E',
    color: '#FFFFFF',
  };

  const templateData: SheetData = [
    [
      { value: 'No Faktur', ...headerStyle },
      { value: 'Tanggal', ...headerStyle },
      { value: 'Distributor', ...headerStyle },
      { value: 'Metode Bayar', ...headerStyle },
      { value: 'Jatuh Tempo', ...headerStyle },
      { value: 'Diskon Faktur', ...headerStyle },
      { value: 'SKU / Barcode / Nama Barang', ...headerStyle },
      { value: 'Qty', ...headerStyle },
      { value: 'Satuan', ...headerStyle },
      { value: 'Harga Beli', ...headerStyle },
      { value: 'Catatan', ...headerStyle },
    ],
    [
      { value: 'PO-CONTOH-001', type: String },
      { value: today, type: String },
      { value: sampleDist, type: String },
      { value: 'Tunai', type: String },
      { value: '', type: String },
      { value: 0, type: Number },
      { value: sampleP1 ? sampleP1.sku : 'ATK-001', type: String },
      { value: 10, type: Number },
      { value: sampleP1 ? sampleP1.unit : 'PCS', type: String },
      { value: sampleP1 ? sampleP1.costPrice || 5000 : 5000, type: Number },
      { value: 'Baris No Faktur sama otomatis digabung jadi 1 faktur', type: String },
    ],
    [
      { value: 'PO-CONTOH-001', type: String },
      { value: today, type: String },
      { value: sampleDist, type: String },
      { value: 'Tunai', type: String },
      { value: '', type: String },
      { value: 0, type: Number },
      { value: sampleP2 ? sampleP2.sku : 'ATK-002', type: String },
      { value: sampleP2?.packUnit && (sampleP2.packConversion || 1) > 1 ? 2 : 5, type: Number },
      {
        value:
          sampleP2?.packUnit && (sampleP2.packConversion || 1) > 1
            ? sampleP2.packUnit
            : sampleP2?.unit || 'PCS',
        type: String,
      },
      {
        value:
          sampleP2?.packUnit && (sampleP2.packConversion || 1) > 1
            ? (sampleP2.costPrice || 10000) * (sampleP2.packConversion || 1)
            : sampleP2?.costPrice || 10000,
        type: Number,
      },
      { value: 'Contoh baris ke-2 pada faktur yang sama', type: String },
    ],
  ];

  const productRefData: SheetData = [
    [
      { value: 'SKU', ...headerStyle },
      { value: 'Barcode', ...headerStyle },
      { value: 'Nama Barang', ...headerStyle },
      { value: 'Satuan Dasar', ...headerStyle },
      { value: 'Satuan Pack', ...headerStyle },
      { value: 'Isi Pack', ...headerStyle },
      { value: 'HPP Saat Ini', ...headerStyle },
    ],
    ...activeProducts.map((p) => [
      { value: p.sku, type: String },
      { value: p.barcode || '', type: String },
      { value: p.name, type: String },
      { value: p.unit, type: String },
      { value: p.packUnit || '', type: String },
      { value: p.packConversion || 1, type: Number },
      { value: p.costPrice || 0, type: Number },
    ]),
  ];

  const distributorRefData: SheetData = [
    [
      { value: 'Kode Distributor', ...headerStyle },
      { value: 'Nama Distributor', ...headerStyle },
      { value: 'Termin Pembayaran', ...headerStyle },
    ],
    ...activeDistributors.map((d) => [
      { value: d.code, type: String },
      { value: d.name, type: String },
      { value: d.paymentTerms || '-', type: String },
    ]),
  ];

  const guideData: SheetData = [
    [
      { value: 'Kolom', ...headerStyle },
      { value: 'Wajib?', ...headerStyle },
      { value: 'Penjelasan Pengisian', ...headerStyle },
    ],
    [
      { value: 'No Faktur', type: String },
      { value: 'Opsional', type: String },
      {
        value:
          'Isi nomor faktur dari distributor. Beberapa baris dengan No Faktur sama akan otomatis digabung menjadi 1 faktur pembelian.',
        type: String,
      },
    ],
    [
      { value: 'Tanggal', type: String },
      { value: 'Opsional', type: String },
      { value: 'Format YYYY-MM-DD (mis. 2026-12-15) atau DD/MM/YYYY. Kosong = hari ini.', type: String },
    ],
    [
      { value: 'Distributor', type: String },
      { value: 'Wajib', type: String },
      {
        value:
          'Isi Kode atau Nama Distributor (lihat sheet Daftar_Distributor). Jika nama baru, distributor otomatis dibuatkan saat impor.',
        type: String,
      },
    ],
    [
      { value: 'Metode Bayar', type: String },
      { value: 'Opsional', type: String },
      { value: 'Isi Tunai, Transfer, atau Tempo (kosong = Tunai).', type: String },
    ],
    [
      { value: 'Jatuh Tempo', type: String },
      { value: 'Opsional', type: String },
      { value: 'Diisi jika Metode Bayar = Tempo (format YYYY-MM-DD).', type: String },
    ],
    [
      { value: 'SKU / Barcode / Nama Barang', type: String },
      { value: 'Wajib', type: String },
      {
        value:
          'Copy dari sheet Daftar_Barang_Master (bisa pakai SKU, Barcode, atau Nama Barang persis).',
        type: String,
      },
    ],
    [
      { value: 'Qty & Satuan', type: String },
      { value: 'Wajib', type: String },
      {
        value:
          'Jika Satuan diisi Satuan Pack barang (mis. BOX/DUS/PACK), Qty otomatis dikali Isi Pack dan Harga Beli dianggap harga per pack.',
        type: String,
      },
    ],
    [
      { value: 'Harga Beli', type: String },
      { value: 'Opsional', type: String },
      {
        value:
          'Harga beli sesuai Satuan yang dipilih. Jika dikosongkan (0), otomatis memakai HPP di Master Data Barang.',
        type: String,
      },
    ],
  ];

  await writeXlsxFile([
    {
      sheet: 'Template_Pembelian',
      data: templateData,
      columns: [
        { width: 20 },
        { width: 14 },
        { width: 26 },
        { width: 16 },
        { width: 14 },
        { width: 16 },
        { width: 32 },
        { width: 10 },
        { width: 14 },
        { width: 16 },
        { width: 34 },
      ],
    },
    {
      sheet: 'Daftar_Barang_Master',
      data: productRefData,
      columns: [
        { width: 18 },
        { width: 18 },
        { width: 34 },
        { width: 14 },
        { width: 14 },
        { width: 10 },
        { width: 16 },
      ],
    },
    {
      sheet: 'Daftar_Distributor',
      data: distributorRefData,
      columns: [{ width: 18 }, { width: 30 }, { width: 20 }],
    },
    {
      sheet: 'Panduan_Pengisian',
      data: guideData,
      columns: [{ width: 28 }, { width: 12 }, { width: 72 }],
    },
  ]).toFile('Template_Import_Pembelian.xlsx');
}

export async function parsePurchaseExcelFile(
  file: File,
  products: Product[],
  distributors: Distributor[]
): Promise<ParsedPurchaseExcelResult> {
  let matrix: unknown[][] = [];
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const text = await file.text();
    matrix = parseCsvLines(text);
  } else {
    matrix = (await readSheet(file)) as unknown[][];
  }

  if (!matrix || matrix.length < 2) {
    throw new Error('File Excel/CSV kosong atau hanya berisi baris judul.');
  }

  // Locate header row within first 10 rows
  let headerIdx = -1;
  let headers: string[] = [];
  for (let r = 0; r < Math.min(10, matrix.length); r += 1) {
    const candidate = (matrix[r] || []).map((cell) => normalizeText(cell));
    const hasProductCol = candidate.some(
      (h) => h.includes('sku') || h.includes('barang') || h.includes('produk') || h.includes('barcode')
    );
    const hasQtyCol = candidate.some(
      (h) => h === 'qty' || h.includes('jumlah') || h.includes('kuantitas')
    );
    if (hasProductCol && hasQtyCol) {
      headerIdx = r;
      headers = candidate;
      break;
    }
  }

  if (headerIdx < 0) {
    throw new Error(
      'Header kolom tidak dikenali. Gunakan "Download Template Excel" agar kolom (No Faktur, Distributor, SKU / Nama Barang, Qty, Harga Beli) sesuai.'
    );
  }

  const invoiceCol = findColumnIndex(headers, [
    ['no faktur', 'nomor faktur', 'faktur', 'invoice', 'no po', 'nomor po'],
  ]);
  const dateCol = findColumnIndex(headers, [['tanggal', 'tgl', 'date']]);
  const distCol = findColumnIndex(headers, [['distributor', 'supplier', 'pemasok', 'vendor']]);
  const payCol = findColumnIndex(headers, [['metode bayar', 'pembayaran', 'metode', 'bayar', 'payment']]);
  const dueCol = findColumnIndex(headers, [['jatuh tempo', 'tempo', 'due']]);
  const discountCol = findColumnIndex(headers, [['diskon', 'discount', 'potongan']]);
  const productCol = findColumnIndex(headers, [
    ['sku barcode nama barang', 'sku', 'barcode', 'kode barang'],
    ['nama barang', 'barang', 'produk', 'item'],
  ]);
  const qtyCol = findColumnIndex(headers, [['qty', 'jumlah', 'kuantitas', 'masuk']]);
  const unitCol = findColumnIndex(headers, [['satuan', 'unit']]);
  const costCol = findColumnIndex(headers, [
    ['harga beli', 'hpp', 'harga satuan', 'harga', 'cost', 'modal'],
  ]);
  const notesCol = findColumnIndex(headers, [['catatan', 'keterangan', 'notes', 'note']]);

  if (productCol < 0 || qtyCol < 0) {
    throw new Error('Kolom wajib "SKU / Nama Barang" dan "Qty" tidak ditemukan di file.');
  }

  const groupsMap = new Map<string, ParsedPurchaseInvoiceGroup>();
  let totalRows = 0;
  let matchedItemCount = 0;
  let unmatchedItemCount = 0;

  for (let r = headerIdx + 1; r < matrix.length; r += 1) {
    const row = matrix[r];
    if (!row || row.every((c) => !String(c ?? '').trim())) continue;

    const rawProductKey = String(row[productCol] ?? '').trim();
    const rawQty = parseNumberCell(row[qtyCol]);
    if (!rawProductKey && rawQty <= 0) continue;

    // Skip footer summary rows
    const normProd = normalizeText(rawProductKey);
    if (normProd === 'total' || normProd === 'grand total' || normProd === 'subtotal') continue;

    totalRows += 1;

    const rawInvoice = invoiceCol >= 0 ? String(row[invoiceCol] ?? '').trim() : '';
    const purchaseDate = dateCol >= 0 ? parseDateCell(row[dateCol]) : new Date().toISOString().slice(0, 10);
    const rawDistributor = distCol >= 0 ? String(row[distCol] ?? '').trim() : '';
    const paymentMethod = payCol >= 0 ? parsePaymentMethodCell(row[payCol]) : 'cash';
    const dueDate =
      dueCol >= 0 && String(row[dueCol] ?? '').trim() ? parseDateCell(row[dueCol]) : '';
    const discountAmount = discountCol >= 0 ? parseNumberCell(row[discountCol]) : 0;
    const rawUnit = unitCol >= 0 ? String(row[unitCol] ?? '').trim().toUpperCase() : '';
    const rawUnitCost = costCol >= 0 ? parseNumberCell(row[costCol]) : 0;
    const notes = notesCol >= 0 ? String(row[notesCol] ?? '').trim() : '';

    const matchedProd = matchProduct(rawProductKey, products);
    const matchedDist = matchDistributor(rawDistributor, distributors);

    const safeQty = Math.max(1, rawQty || 1);
    let usedPackConversion = 1;
    let baseQty = safeQty;
    let baseUnitCost = rawUnitCost;

    if (matchedProd) {
      const hasPack = Boolean(matchedProd.packUnit && (matchedProd.packConversion || 1) > 1);
      if (hasPack && rawUnit && normalizeCode(rawUnit) === normalizeCode(matchedProd.packUnit)) {
        usedPackConversion = matchedProd.packConversion || 1;
        baseQty = safeQty * usedPackConversion;
        baseUnitCost =
          rawUnitCost > 0
            ? Math.round(rawUnitCost / usedPackConversion)
            : matchedProd.costPrice || 0;
      } else {
        baseQty = safeQty;
        baseUnitCost = rawUnitCost > 0 ? rawUnitCost : matchedProd.costPrice || 0;
      }
      matchedItemCount += 1;
    } else {
      unmatchedItemCount += 1;
    }

    const lineTotal = Math.round(baseQty * baseUnitCost);
    const groupKey = rawInvoice
      ? `INV::${normalizeCode(rawInvoice)}`
      : `AUTO::${purchaseDate}::${normalizeText(rawDistributor) || 'default'}`;

    let grp = groupsMap.get(groupKey);
    if (!grp) {
      grp = {
        key: groupKey,
        invoiceNumber: rawInvoice || `PO-IMP-${purchaseDate.replace(/-/g, '')}-${String(groupsMap.size + 1).padStart(2, '0')}`,
        purchaseDate,
        rawDistributor: rawDistributor || matchedProd?.distributorId
          ? rawDistributor ||
            distributors.find((d) => d.id === matchedProd?.distributorId)?.name ||
            ''
          : '',
        matchedDistributorId: matchedDist?.id || matchedProd?.distributorId || undefined,
        matchedDistributorName:
          matchedDist?.name ||
          (matchedProd?.distributorId
            ? distributors.find((d) => d.id === matchedProd.distributorId)?.name
            : undefined),
        paymentMethod,
        dueDate,
        discountAmount,
        notes,
        items: [],
        subtotal: 0,
        totalAmount: 0,
        matchedCount: 0,
        unmatchedCount: 0,
      };
      groupsMap.set(groupKey, grp);
    } else {
      if (!grp.rawDistributor && rawDistributor) grp.rawDistributor = rawDistributor;
      if (!grp.matchedDistributorId && matchedDist) {
        grp.matchedDistributorId = matchedDist.id;
        grp.matchedDistributorName = matchedDist.name;
      }
      if (discountAmount > 0 && grp.discountAmount === 0) grp.discountAmount = discountAmount;
      if (notes && !grp.notes) grp.notes = notes;
    }

    grp.items.push({
      id: makeLocalId('pi'),
      rowNumber: r + 1,
      rawProductKey,
      matchedProductId: matchedProd?.id,
      matchedProductName: matchedProd?.name,
      matchedSku: matchedProd?.sku,
      matchedUnit: matchedProd?.unit,
      rawQty: safeQty,
      rawUnit: rawUnit || matchedProd?.unit || 'PCS',
      usedPackConversion,
      baseQty,
      rawUnitCost: rawUnitCost > 0 ? rawUnitCost : baseUnitCost * usedPackConversion,
      baseUnitCost,
      lineTotal,
      warning: matchedProd ? undefined : `Barang "${rawProductKey}" belum ditemukan di Master Data`,
    });
  }

  const groups = Array.from(groupsMap.values()).map((g) => {
    const subtotal = g.items.reduce((s, it) => s + (it.matchedProductId ? it.lineTotal : 0), 0);
    const matchedCount = g.items.filter((it) => Boolean(it.matchedProductId)).length;
    const unmatchedCount = g.items.length - matchedCount;
    const safeDisc = Math.min(subtotal, Math.max(0, g.discountAmount));
    return {
      ...g,
      subtotal,
      discountAmount: safeDisc,
      totalAmount: Math.max(0, subtotal - safeDisc),
      matchedCount,
      unmatchedCount,
    };
  });

  if (groups.length === 0) {
    throw new Error('Tidak ditemukan baris data pembelian yang valid pada file Excel/CSV.');
  }

  return {
    fileName: file.name,
    totalRows,
    groups,
    matchedItemCount,
    unmatchedItemCount,
  };
}
