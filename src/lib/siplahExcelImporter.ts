import { readSheet } from 'read-excel-file/browser';
import {
  SiplahMarketplace,
  SiplahOrderRecord,
} from '../types/pos';

export type SiplahExcelPoSyncAction = 'new' | 'update_received' | 'duplicate';

export interface ParsedSiplahExcelPoRow {
  id: string;
  rowIndex: number;
  poNumber: string;
  date: string; // YYYY-MM-DD
  schoolName: string;
  city: string;
  qtyCount: number;
  invoiceAmount: number; // Nilai Pesanan
  paidAmount: number; // Jumlah Dibayarkan
  ppnAmount: number; // PPN
  pph22Amount: number; // PPH 22
  adminFee: number; // Biaya Admin
  receivedAmount: number; // Uang yang diterima Penyedia
  picName: string;
  isSettled: boolean;
  syncAction: SiplahExcelPoSyncAction;
  existingOrderId?: string;
  existingInvoiceNumber?: string;
  existingReceivedAmount?: number;
}

export interface ParsedSiplahExcelSchoolGroup {
  key: string;
  schoolName: string;
  city: string;
  latestDate: string;
  pos: ParsedSiplahExcelPoRow[];
  totalInvoiceAmount: number;
  totalReceivedAmount: number;
  totalTaxAndAdmin: number;
  settledCount: number;
  unsettledCount: number;
  newCount: number;
  updateCount: number;
  duplicateCount: number;
  matchedExistingOrderId?: string;
  matchedExistingInvoiceNumber?: string;
}

export interface ParsedSiplahExcelResult {
  fileName: string;
  detectedMarketplace?: SiplahMarketplace;
  totalRows: number;
  groups: ParsedSiplahExcelSchoolGroup[];
  detectedColumns: {
    po?: string;
    school?: string;
    date?: string;
    invoice?: string;
    received?: string;
  };
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSchoolKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePoKey(po: string): string {
  const upper = String(po || '').toUpperCase().trim();
  if (!upper || upper === '-' || upper === '—') return '';
  const siplahCode = upper.match(/\bPO[A-Z0-9]{6,}\b/);
  if (siplahCode) return siplahCode[0];
  return upper.replace(/[^A-Z0-9]/g, '').trim();
}

export function parseExcelNumericCell(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  const str = String(val ?? '')
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!str || str === '-' || str === '—') return 0;
  // Handle Indonesian "1.250.000,00" or US/Excel "1,250,000.00"
  const cleaned =
    str.includes('.') && str.includes(',')
      ? str.lastIndexOf(',') > str.lastIndexOf('.')
        ? str.replace(/\./g, '').replace(',', '.')
        : str.replace(/,/g, '')
      : str.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num) : 0;
}

export function parseExcelDateCell(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 80000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Math.round((val - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const raw = String(val ?? '').trim();
  if (!raw) return new Date().toISOString().slice(0, 10);

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY (Indonesian standard used in SIPLah Excel exports)
  const dmyMatch = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, '0');
    const mm = dmyMatch[2].padStart(2, '0');
    const rawYear = dmyMatch[3];
    const yyyy = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  return new Date().toISOString().slice(0, 10);
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const delim =
    tabCount > commaCount && tabCount > semiCount
      ? '\t'
      : semiCount > commaCount
        ? ';'
        : ',';

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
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

function detectMarketplaceFromName(fileName: string): SiplahMarketplace | undefined {
  const lower = fileName.toLowerCase();
  if (lower.includes('blibli')) return 'SIPLah Blibli';
  if (lower.includes('tokoladang') || lower.includes('toko ladang')) return 'SIPLah TokoLadang';
  if (lower.includes('pesona')) return 'SIPLah PesonaEdu';
  if (lower.includes('eureka')) return 'SIPLah Eureka';
  if (lower.includes('inti')) return 'SIPLah Inti';
  if (lower.includes('telkom')) return 'SIPLah Telkom';
  return undefined;
}

function findHeaderRowIndex(matrix: unknown[][]): number {
  const maxScan = Math.min(matrix.length, 12);
  let bestIdx = 0;
  let bestScore = -1;

  for (let r = 0; r < maxScan; r += 1) {
    const row = matrix[r];
    if (!row) continue;
    const normCells = row.map(normalizeHeader);
    let score = 0;
    if (normCells.some((h) => h.includes('nomor pesanan') || h.includes('no po') || h.includes('kode po') || h === 'po')) {
      score += 4;
    } else if (normCells.some((h) => h.includes('pesanan') || h.includes('order') || h.includes('invoice'))) {
      score += 2;
    }
    if (normCells.some((h) => h.includes('nama sekolah') || h.includes('sekolah') || h.includes('satdik'))) {
      score += 4;
    }
    if (normCells.some((h) => h.includes('nilai pesanan') || h.includes('nilai') || h.includes('total'))) {
      score += 3;
    }
    if (normCells.some((h) => h.includes('diterima') || h.includes('penyedia') || h.includes('terima') || h.includes('cair'))) {
      score += 3;
    }
    if (normCells.some((h) => h === 'tanggal' || h.includes('tgl'))) {
      score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }
  return bestIdx;
}

function findBestColumn(headers: string[], exactOrPriorityGroups: string[][]): number {
  for (const keywords of exactOrPriorityGroups) {
    const idx = headers.findIndex((h) => keywords.some((kw) => h === kw || h.includes(kw)));
    if (idx >= 0) return idx;
  }
  return -1;
}

export async function parseSiplahExcelFile(
  file: File,
  existingOrders: SiplahOrderRecord[],
  defaultPic: string
): Promise<ParsedSiplahExcelResult> {
  const lowerName = file.name.toLowerCase();
  let matrix: unknown[][] = [];

  if (lowerName.endsWith('.csv')) {
    const text = await file.text();
    matrix = parseCsvLines(text);
  } else {
    matrix = await readSheet(file);
  }

  if (matrix.length < 2) {
    throw new Error(`File ${file.name} kosong atau tidak memiliki baris data PO.`);
  }

  const headerRowIdx = findHeaderRowIndex(matrix);
  const rawHeaders = (matrix[headerRowIdx] || []).map((h) => String(h ?? '').trim());
  const headers = rawHeaders.map(normalizeHeader);

  const dateCol = findBestColumn(headers, [['tanggal'], ['tgl', 'date']]);
  const poCol = findBestColumn(headers, [
    ['nomor pesanan', 'no pesanan', 'nomor po', 'no po', 'kode po'],
    ['pesanan', 'po', 'order', 'kode', 'keterangan'],
  ]);
  const schoolCol = findBestColumn(headers, [
    ['nama sekolah', 'nama satdik', 'sekolah'],
    ['satdik', 'instansi', 'pembeli', 'kepada', 'npsn'],
  ]);
  const cityCol = findBestColumn(headers, [['kota tujuan', 'kabupaten', 'kota', 'alamat', 'wilayah']]);
  const qtyCol = findBestColumn(headers, [['jumlah'], ['qty', 'item', 'kuantitas']]);
  const invoiceCol = findBestColumn(headers, [
    ['nilai pesanan', 'total pesanan', 'total invoice', 'nilai invoice'],
    ['nilai', 'nominal', 'tagihan', 'bruto', 'subtotal', 'total'],
  ]);
  const paidCol = findBestColumn(headers, [
    ['jumlah dibayarkan', 'total dibayarkan', 'dibayarkan'],
    ['pembayaran', 'bayar'],
  ]);
  const ppnCol = findBestColumn(headers, [['ppn'], ['pajak pertambahan']]);
  const pphCol = findBestColumn(headers, [['pph 22', 'pph22', 'pph']]);
  const adminCol = findBestColumn(headers, [['biaya admin', 'admin', 'biaya layanan']]);
  // Strictly prioritize "Uang yang diterima Penyedia" BEFORE generic payment columns
  const receivedCol = findBestColumn(headers, [
    ['uang yang diterima penyedia', 'uang diterima penyedia', 'diterima penyedia', 'total terima uang'],
    ['uang yang diterima', 'uang diterima', 'diterima', 'terima', 'cair', 'netto', 'net'],
  ]);
  const picCol = findBestColumn(headers, [['pic', 'sales', 'marketing', 'petugas']]);

  // Build lookup of existing PO codes from non-voided SIPLah orders
  const existingPoMap = new Map<
    string,
    { orderId: string; invoiceNumber: string; receivedAmount: number }
  >();
  for (const order of existingOrders) {
    if (order.status === 'voided') continue;
    for (const po of order.poEntries) {
      const key = normalizePoKey(po.keterangan);
      if (key) {
        existingPoMap.set(key, {
          orderId: order.id,
          invoiceNumber: order.invoiceNumber,
          receivedAmount: po.receivedAmount,
        });
      }
    }
  }

  const parsedRows: ParsedSiplahExcelPoRow[] = [];

  for (let r = headerRowIdx + 1; r < matrix.length; r += 1) {
    const row = matrix[r];
    if (!row || row.every((c) => !String(c ?? '').trim())) continue;

    const poNumber =
      poCol >= 0 ? String(row[poCol] ?? '').trim() : String(row[0] ?? '').trim();
    const schoolName =
      schoolCol >= 0 ? String(row[schoolCol] ?? '').trim() : '';

    // Skip footer/summary rows like "TOTAL" or "GRAND TOTAL"
    const lowerPo = poNumber.toLowerCase();
    const lowerSchool = schoolName.toLowerCase();
    if (
      lowerPo === 'total' ||
      lowerPo === 'grand total' ||
      lowerSchool === 'total' ||
      (!poNumber && !schoolName)
    ) {
      continue;
    }

    const invoiceAmount =
      invoiceCol >= 0 ? parseExcelNumericCell(row[invoiceCol]) : parseExcelNumericCell(row[1]);
    const paidAmount = paidCol >= 0 ? parseExcelNumericCell(row[paidCol]) : 0;
    const ppnAmount = ppnCol >= 0 ? parseExcelNumericCell(row[ppnCol]) : 0;
    const pph22Amount = pphCol >= 0 ? parseExcelNumericCell(row[pphCol]) : 0;
    const adminFee = adminCol >= 0 ? parseExcelNumericCell(row[adminCol]) : 0;

    // Important: If the Excel explicitly has a "Uang yang diterima Penyedia" column,
    // preserve 0 as 0 (means payment hasn't settled yet!) rather than faking it with Nilai Pesanan.
    const receivedAmount =
      receivedCol >= 0 ? parseExcelNumericCell(row[receivedCol]) : invoiceAmount;

    if (!poNumber && invoiceAmount <= 0 && receivedAmount <= 0) continue;

    const date = dateCol >= 0 ? parseExcelDateCell(row[dateCol]) : new Date().toISOString().slice(0, 10);
    const city = cityCol >= 0 ? String(row[cityCol] ?? '').trim() : '';
    const qtyCount =
      qtyCol >= 0 && qtyCol !== paidCol
        ? Math.max(0, parseExcelNumericCell(row[qtyCol]))
        : 0;
    const picName =
      picCol >= 0 && String(row[picCol] ?? '').trim()
        ? String(row[picCol]).trim().toUpperCase()
        : defaultPic;

    const poKey = normalizePoKey(poNumber);
    const existingMatch = poKey ? existingPoMap.get(poKey) : undefined;
    let syncAction: SiplahExcelPoSyncAction = 'new';
    if (existingMatch) {
      if (receivedAmount > 0 && existingMatch.receivedAmount !== receivedAmount) {
        syncAction = 'update_received';
      } else {
        syncAction = 'duplicate';
      }
    }

    parsedRows.push({
      id: makeId('xpo'),
      rowIndex: r + 1,
      poNumber: poNumber || `PO-${r}`,
      date,
      schoolName: schoolName || 'Sekolah SIPLah',
      city,
      qtyCount,
      invoiceAmount,
      paidAmount,
      ppnAmount,
      pph22Amount,
      adminFee,
      receivedAmount,
      picName,
      isSettled: receivedAmount > 0,
      syncAction,
      existingOrderId: existingMatch?.orderId,
      existingInvoiceNumber: existingMatch?.invoiceNumber,
      existingReceivedAmount: existingMatch?.receivedAmount,
    });
  }

  if (parsedRows.length === 0) {
    throw new Error(
      `Tidak ditemukan baris PO yang valid di ${file.name}. Pastikan terdapat kolom Nomor Pesanan, Nama Sekolah, dan Nilai Pesanan.`
    );
  }

  // Group rows by Nama Sekolah (preserving file order)
  const groupMap = new Map<string, ParsedSiplahExcelSchoolGroup>();

  for (const row of parsedRows) {
    const key = normalizeSchoolKey(row.schoolName);
    let group = groupMap.get(key);
    if (!group) {
      group = {
        key,
        schoolName: row.schoolName,
        city: row.city,
        latestDate: row.date,
        pos: [],
        totalInvoiceAmount: 0,
        totalReceivedAmount: 0,
        totalTaxAndAdmin: 0,
        settledCount: 0,
        unsettledCount: 0,
        newCount: 0,
        updateCount: 0,
        duplicateCount: 0,
      };
      groupMap.set(key, group);
    }

    group.pos.push(row);
    if (!group.city && row.city) group.city = row.city;
    if (row.date > group.latestDate) group.latestDate = row.date;
    group.totalInvoiceAmount += row.invoiceAmount;
    group.totalReceivedAmount += row.receivedAmount;
    group.totalTaxAndAdmin += row.ppnAmount + row.pph22Amount + row.adminFee;
    if (row.isSettled) group.settledCount += 1;
    else group.unsettledCount += 1;

    if (row.syncAction === 'new') group.newCount += 1;
    else if (row.syncAction === 'update_received') group.updateCount += 1;
    else group.duplicateCount += 1;

    if (row.existingOrderId && !group.matchedExistingOrderId) {
      group.matchedExistingOrderId = row.existingOrderId;
      group.matchedExistingInvoiceNumber = row.existingInvoiceNumber;
    }
  }

  return {
    fileName: file.name,
    detectedMarketplace: detectMarketplaceFromName(file.name),
    totalRows: parsedRows.length,
    groups: Array.from(groupMap.values()),
    detectedColumns: {
      po: poCol >= 0 ? rawHeaders[poCol] : undefined,
      school: schoolCol >= 0 ? rawHeaders[schoolCol] : undefined,
      date: dateCol >= 0 ? rawHeaders[dateCol] : undefined,
      invoice: invoiceCol >= 0 ? rawHeaders[invoiceCol] : undefined,
      received: receivedCol >= 0 ? rawHeaders[receivedCol] : undefined,
    },
  };
}
