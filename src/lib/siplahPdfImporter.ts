import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Product, SiplahMarketplace } from '../types/pos';

// Configure pdf.js worker once using Vite's static asset URL (works on localhost & static Vercel)
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedSiplahPoEntry {
  keterangan: string;
  serviceFeePercent: number;
  invoiceAmount: number;
  receivedAmount: number;
  picName: string;
  sourceFileName: string;
}

export interface ParsedSiplahGoodsItem {
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
  matchedProduct?: Product;
}

export interface ParsedSiplahPdfResult {
  fileName: string;
  pageCount: number;
  marketplace?: SiplahMarketplace;
  schoolName?: string;
  invoiceDate?: string; // YYYY-MM-DD
  invoiceNumber?: string;
  poEntries: ParsedSiplahPoEntry[];
  goodsItems: ParsedSiplahGoodsItem[];
  rawLineCount: number;
}

interface PositionedToken {
  text: string;
  x: number;
  y: number;
  width: number;
}

interface PdfVisualLine {
  page: number;
  y: number;
  tokens: PositionedToken[];
  text: string;
}

const ID_MONTHS: Record<string, string> = {
  jan: '01',
  januari: '01',
  january: '01',
  feb: '02',
  februari: '02',
  february: '02',
  mar: '03',
  maret: '03',
  march: '03',
  apr: '04',
  april: '04',
  mei: '05',
  may: '05',
  jun: '06',
  juni: '06',
  june: '06',
  jul: '07',
  juli: '07',
  july: '07',
  agu: '08',
  ags: '08',
  agustus: '08',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  okt: '10',
  oktober: '10',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  des: '12',
  desember: '12',
  dec: '12',
  december: '12',
};

const KNOWN_UNITS = new Set([
  'PCS',
  'BUAH',
  'UNIT',
  'PAK',
  'PACK',
  'BOX',
  'DUS',
  'KOTAK',
  'RIM',
  'SET',
  'LEMBAR',
  'LBR',
  'LUSIN',
  'LSN',
  'BOTOL',
  'BTL',
  'ROLL',
  'ROL',
  'EKS',
  'EKSEMPLAR',
  'BUKU',
  'JILID',
  'KG',
  'GRAM',
  'GR',
  'LITER',
  'LTR',
  'METER',
  'MTR',
  'TUBE',
  'KALENG',
  'STRIP',
  'SACHET',
  'BAL',
  'BUNGKUS',
  'BKS',
  'KARTON',
  'KRG',
  'PASANG',
  'PSG',
]);

function parseRupiahValue(raw: string): number {
  const cleaned = raw
    .replace(/rp\.?/gi, '')
    .replace(/idr/gi, '')
    .replace(/[^0-9.,-]/g, '')
    .trim();
  if (!cleaned) return 0;

  // Reject bare hyphens or dates accidentally passed
  if (/^[-.,]+$/.test(cleaned)) return 0;

  let normalized = cleaned;
  if (normalized.includes('.') && normalized.includes(',')) {
    if (normalized.lastIndexOf(',') > normalized.lastIndexOf('.')) {
      // Indonesian: 1.250.000,00
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      // US: 1,250,000.00
      normalized = normalized.replace(/,/g, '');
    }
  } else if (/^\d{1,3}(\.\d{3})+$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(normalized)) {
    normalized = normalized.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(normalized)) {
    normalized = normalized.replace(',', '.');
  } else {
    normalized = normalized.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  }

  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : 0;
}

function extractMoneyNumbersFromLine(line: string): number[] {
  // Match Rp-prefixed or grouped thousand numbers (at least 4 digits or Rp prefix)
  const matches = line.match(
    /(?:rp\.?\s*)?\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?\b|rp\.?\s*\d+(?:[.,]\d+)?/gi
  );
  if (!matches) return [];
  return matches
    .map((m) => parseRupiahValue(m))
    .filter((v) => v >= 100);
}

function parseIndonesianDate(text: string): string | undefined {
  // 1) YYYY-MM-DD
  const iso = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }

  // 2) DD Bulan YYYY (e.g. 8 Desember 2026 or 08 Des 26)
  const monthPattern = Object.keys(ID_MONTHS).join('|');
  const named = text.match(
    new RegExp(`\\b(0?[1-9]|[12]\\d|3[01])\\s+(${monthPattern})\\.?\\s+(20\\d{2}|\\d{2})\\b`, 'i')
  );
  if (named) {
    const dd = named[1].padStart(2, '0');
    const mm = ID_MONTHS[named[2].toLowerCase()];
    const yy = named[3].length === 2 ? `20${named[3]}` : named[3];
    if (mm) return `${yy}-${mm}-${dd}`;
  }

  // 3) DD-MM-YYYY or DD/MM/YYYY or DD-MM-YY
  const dmy = text.match(/\b(0?[1-9]|[12]\d|3[01])[-/](0?[1-9]|1[0-2])[-/](20\d{2}|\d{2})\b/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yy}-${mm}-${dd}`;
  }

  return undefined;
}

function detectMarketplace(fullText: string): SiplahMarketplace | undefined {
  const lower = fullText.toLowerCase();
  if (lower.includes('blibli')) return 'SIPLah Blibli';
  if (lower.includes('tokoladang') || lower.includes('toko ladang')) return 'SIPLah TokoLadang';
  if (lower.includes('pesonaedu') || lower.includes('pesona edu')) return 'SIPLah PesonaEdu';
  if (lower.includes('eureka')) return 'SIPLah Eureka';
  if (lower.includes('siplah inti') || lower.includes('pt inti') || lower.includes('intibook')) {
    return 'SIPLah Inti';
  }
  if (lower.includes('telkom') || lower.includes('blanja')) return 'SIPLah Telkom';
  if (lower.includes('siplah') || lower.includes('mbizmarket') || lower.includes('kemdikbud')) {
    return 'Lainnya';
  }
  return undefined;
}

function cleanSchoolName(raw: string): string {
  return raw
    .replace(/^[:;\-\s]+/, '')
    .replace(/\b(npsn|npwp|telp|telepon|hp|email|alamat)\b.*$/i, '')
    .replace(/\s*\(\d{6,10}\)\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function looksLikeVendorLine(line: string): boolean {
  return /\b(cv\.?|pt\.?|ud\.?|toko\s+buku|penyedia|penjual|merchant|seller)\b/i.test(line);
}

function looksLikeSchoolName(line: string): boolean {
  return /^(sdn|sd\s+negeri|sd\s+it|sdit|sd\s+muhammadiyah|sd\s+katolik|sd\s+kristen|sd\s+islam|sd\s+|smpn|smp\s+negeri|smp\s+|sman|sma\s+negeri|sma\s+|smkn|smk\s+negeri|smk\s+|tk\s+negeri|tk\s+|paud\s+|kb\s+|ra\s+|mi\s+|mtsn|mts\s+|man\s+|ma\s+|slbn|slb\s+|pkbm\s+|skb\s+|uptd\s+|sd-smp\s+)/i.test(
    line.trim()
  );
}

function detectSchoolName(lines: PdfVisualLine[]): string | undefined {
  const labelRegex =
    /^(?:nama\s+satdik|satuan\s+pendidikan|nama\s+sekolah|nama\s+instansi|kepada\s+yth\.?|kepada|pembeli|nama\s+pembeli|pemesan|penerima|tujuan\s+pengiriman|bill\s+to|ditagihkan\s+kepada)\s*[:\-]?\s*(.*)$/i;

  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i].text.trim();
    const match = text.match(labelRegex);
    if (match) {
      const sameLineVal = cleanSchoolName(match[1] || '');
      if (sameLineVal.length >= 3 && !looksLikeVendorLine(sameLineVal)) {
        return sameLineVal;
      }
      // Look ahead 1-2 lines if label was a section header
      for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j += 1) {
        const nextVal = cleanSchoolName(lines[j].text);
        if (
          nextVal.length >= 3 &&
          !looksLikeVendorLine(nextVal) &&
          !/^(npsn|npwp|alamat|tanggal|no\.|nomor|invoice|pesanan)/i.test(nextVal)
        ) {
          return nextVal;
        }
      }
    }
  }

  // Fallback: look for a line that explicitly starts with a school prefix
  for (const line of lines) {
    const cleaned = cleanSchoolName(line.text);
    if (looksLikeSchoolName(cleaned) && !looksLikeVendorLine(cleaned)) {
      return cleaned;
    }
  }

  return undefined;
}

function detectPoCodeAndInvoiceNo(
  lines: PdfVisualLine[],
  fullText: string
): { poCode?: string; invoiceNumber?: string } {
  let poCode: string | undefined;
  let invoiceNumber: string | undefined;

  // 1) Explicit labeled PO / Order ID
  for (const line of lines) {
    const t = line.text.trim();
    if (!poCode) {
      const poLabel = t.match(
        /(?:no\.?\s*po|nomor\s*po|kode\s*po|no\.?\s*pesanan|nomor\s*pesanan|id\s*pesanan|order\s*id|no\.?\s*order|nomor\s*order|no\.?\s*transaksi|nomor\s*transaksi|no\.?\s*spk|nomor\s*spk)\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\-/._]{4,})/i
      );
      if (poLabel) {
        poCode = poLabel[1].trim();
      }
    }
    if (!invoiceNumber) {
      const invLabel = t.match(
        /(?:no\.?\s*invoice|nomor\s*invoice|no\.?\s*faktur|nomor\s*faktur|invoice\s*no\.?|^invoice)\s*[:#\-]\s*([A-Z0-9][A-Z0-9\-/._]{4,})/i
      );
      if (invLabel) {
        invoiceNumber = invLabel[1].trim();
      }
    }
  }

  // 2) Unlabeled SIPLah PO pattern (e.g., PO6AED41BEA8DB7, PO-2026-00123, PO/2026/123)
  if (!poCode) {
    const directPo = fullText.match(/\b(PO[-/]?[A-Z0-9]{6,}(?:[-/][A-Z0-9]+)*)\b/i);
    if (directPo) {
      poCode = directPo[1].trim();
    }
  }

  // 3) SIPLah Blibli / TokoLadang / Eureka order numbers (e.g., SPK-..., SO-..., INV/...)
  if (!poCode) {
    const altOrder = fullText.match(
      /\b((?:SPK|SO|ORD|SIP|TL|BLI|PBJ)[-/]?[A-Z0-9]{5,}(?:[-/][A-Z0-9]+)*)\b/i
    );
    if (altOrder) {
      poCode = altOrder[1].trim();
    }
  }

  if (!poCode && invoiceNumber) {
    poCode = invoiceNumber;
  }

  return { poCode, invoiceNumber };
}

function detectMultiRowPoSection(
  lines: PdfVisualLine[],
  fileName: string,
  defaultPic: string
): ParsedSiplahPoEntry[] {
  const results: ParsedSiplahPoEntry[] = [];
  let inPoTable = false;

  for (const line of lines) {
    const upper = line.text.toUpperCase();
    if (
      upper.includes('KETERANGAN') &&
      (upper.includes('JASA') || upper.includes('TOTAL INVOICE') || upper.includes('TERIMA UANG'))
    ) {
      inPoTable = true;
      continue;
    }
    if (
      inPoTable &&
      (upper.includes('INVOICE BARANG') ||
        upper.includes('TERBILANG') ||
        upper.startsWith('GRAND TOTAL') ||
        upper.startsWith('NOTE'))
    ) {
      inPoTable = false;
      continue;
    }
    if (!inPoTable) continue;

    // Match rows like: 1  PO6AED41BEA8DB7  5%  372,600  328,992  16,450  RIZKI
    const pctMatch = line.text.match(/(\d+(?:[.,]\d+)?)\s*%/);
    const monies = extractMoneyNumbersFromLine(line.text);
    if (pctMatch && monies.length >= 2) {
      const pct = Number(pctMatch[1].replace(',', '.')) || 5;
      const beforePct = line.text
        .slice(0, pctMatch.index)
        .replace(/^\d+\s+/, '')
        .trim();
      const afterLastNumMatch = line.text.match(/([A-Za-z][A-Za-z\s]{1,20})$/);
      const pic =
        afterLastNumMatch && !/^(rp|idr)$/i.test(afterLastNumMatch[1].trim())
          ? afterLastNumMatch[1].trim().toUpperCase()
          : defaultPic;

      const invoiceAmount = monies[0] || 0;
      const receivedAmount = monies[1] || invoiceAmount;
      if (beforePct || invoiceAmount > 0) {
        results.push({
          keterangan: beforePct || fileName.replace(/\.pdf$/i, ''),
          serviceFeePercent: pct,
          invoiceAmount,
          receivedAmount,
          picName: pic,
          sourceFileName: fileName,
        });
      }
    }
  }

  return results;
}

function detectTotalsFromLines(lines: PdfVisualLine[]): {
  invoiceAmount: number;
  receivedAmount: number;
} {
  let grandTotal = 0;
  let receivedAmount = 0;
  let fallbackTotal = 0;

  const grossPriorityPatterns: RegExp[] = [
    /\bgrand\s*total\b/i,
    /\btotal\s*(?:tagihan|pembayaran|bayar|invoice|pesanan|belanja|transaksi|akhir|keseluruhan)\b/i,
    /\bjumlah\s*(?:tagihan|pembayaran|bayar|harga|keseluruhan)\b/i,
  ];

  const netPatterns: RegExp[] = [
    /\btotal\s*terima\s*uang\b/i,
    /\b(?:dana|jumlah|total)\s*(?:diterima|cair|pencairan|bersih)\b/i,
    /\b(?:netto|nett|diterima\s*penyedia|yang\s*diterima)\b/i,
  ];

  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i].text.trim();
    const nums = extractMoneyNumbersFromLine(text);
    const nextNums = i + 1 < lines.length ? extractMoneyNumbersFromLine(lines[i + 1].text) : [];
    const candidateNums = nums.length > 0 ? nums : nextNums;

    if (netPatterns.some((re) => re.test(text)) && candidateNums.length > 0) {
      receivedAmount = Math.max(receivedAmount, candidateNums[candidateNums.length - 1]);
      continue;
    }

    if (grossPriorityPatterns.some((re) => re.test(text)) && candidateNums.length > 0) {
      // Avoid picking up "Total Invoice (Orderan)" from a 2-section note block as bruto PO if we already have SIPLah total
      if (!/orderan/i.test(text)) {
        grandTotal = Math.max(grandTotal, candidateNums[candidateNums.length - 1]);
      }
      continue;
    }

    if (/\b(?:sub\s*total|total\s*harga|total)\b/i.test(text) && !/jasa|pengembalian|ppn|pph|diskon|ongkir/i.test(text)) {
      if (candidateNums.length > 0) {
        fallbackTotal = Math.max(fallbackTotal, candidateNums[candidateNums.length - 1]);
      }
    }
  }

  let invoiceAmount = grandTotal || fallbackTotal;
  if (!invoiceAmount) {
    // Final fallback: largest realistic Rupiah figure in the document
    let maxVal = 0;
    for (const line of lines) {
      for (const v of extractMoneyNumbersFromLine(line.text)) {
        if (v > maxVal && v < 10_000_000_000) {
          maxVal = v;
        }
      }
    }
    invoiceAmount = maxVal;
  }

  return {
    invoiceAmount,
    receivedAmount: receivedAmount || invoiceAmount,
  };
}

function normalizeForMatch(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchCatalogProduct(itemName: string, products: Product[]): Product | undefined {
  const norm = normalizeForMatch(itemName);
  if (!norm || norm.length < 2) return undefined;

  // 1) Exact normalized name or SKU match
  for (const p of products) {
    if (!p.active) continue;
    const pNorm = normalizeForMatch(p.name);
    if (pNorm === norm) return p;
    if (p.sku && normalizeForMatch(p.sku) === norm) return p;
  }

  // 2) Containment or token overlap scoring
  const itemTokens = norm.split(' ').filter((t) => t.length >= 2);
  if (itemTokens.length === 0) return undefined;

  let bestProduct: Product | undefined;
  let bestScore = 0;

  for (const p of products) {
    if (!p.active) continue;
    const pNorm = normalizeForMatch(p.name);
    if (pNorm.includes(norm) || norm.includes(pNorm)) {
      const lenRatio = Math.min(pNorm.length, norm.length) / Math.max(pNorm.length, norm.length);
      const score = 0.72 + lenRatio * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestProduct = p;
      }
      continue;
    }

    const pTokens = new Set(pNorm.split(' ').filter((t) => t.length >= 2));
    let overlap = 0;
    for (const tok of itemTokens) {
      if (pTokens.has(tok)) overlap += 1;
    }
    const union = new Set([...itemTokens, ...pTokens]).size;
    const jaccard = union > 0 ? overlap / union : 0;
    if (jaccard > bestScore && overlap >= Math.min(2, itemTokens.length)) {
      bestScore = jaccard;
      bestProduct = p;
    }
  }

  return bestScore >= 0.45 ? bestProduct : undefined;
}

function detectGoodsItemsFromLines(
  lines: PdfVisualLine[],
  products: Product[]
): ParsedSiplahGoodsItem[] {
  const items: ParsedSiplahGoodsItem[] = [];
  const skipRegex =
    /\b(grand\s*total|sub\s*total|subtotal|total\s+invoice|total\s+terima|total\s+tagihan|total\s+harga|total\s+pembayaran|total\s+pengembalian|jasa\s+siplah|terbilang|ppn|pph|ongkir|ongkos\s*kirim|biaya\s*kirim|biaya\s*admin|diskon|potongan|catatan|note|marketing|accounting|halaman|page|nama\s+barang|uraian|keterangan\s+jasa)\b/i;

  const normalizeUnitAndName = (rawName: string, rawUnit: string): { name: string; unit: string } => {
    const upUnit = rawUnit.toUpperCase().replace(/[^A-Z]/g, '');
    if (upUnit && KNOWN_UNITS.has(upUnit)) {
      return { name: rawName.trim(), unit: upUnit };
    }
    const words = rawName.trim().split(/\s+/);
    const lastWord = (words[words.length - 1] || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (words.length >= 2 && KNOWN_UNITS.has(lastWord)) {
      return { name: words.slice(0, -1).join(' '), unit: lastWord };
    }
    return { name: rawName.trim(), unit: 'PCS' };
  };

  const pushIfValid = (rawName: string, qty: number, rawUnit: string, unitPrice: number, lineTotal: number) => {
    const cleanedName = rawName.replace(/^\d{1,3}[.)]\s+/, '').trim();
    if (!cleanedName || cleanedName.length < 2 || qty <= 0 || unitPrice <= 0 || lineTotal <= 0) return;
    if (skipRegex.test(cleanedName)) return;

    const expected = Math.round(qty * unitPrice);
    const ratio = expected > 0 ? Math.abs(lineTotal - expected) / expected : 1;
    if (ratio > 0.18 && Math.abs(lineTotal - expected) > 1000) return;

    const { name, unit } = normalizeUnitAndName(cleanedName, rawUnit);
    items.push({
      name,
      qty,
      unit,
      unitPrice,
      lineTotal,
      matchedProduct: matchCatalogProduct(name, products),
    });
  };

  let inItemsSection = false;

  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].text.trim();
    if (!t) continue;

    const upper = t.toUpperCase();
    if (
      (upper.includes('NAMA BARANG') ||
        upper.includes('NAMA PRODUK') ||
        upper.includes('DESKRIPSI') ||
        upper.includes('URAIAN')) &&
      (upper.includes('QTY') ||
        upper.includes('JUMLAH') ||
        upper.includes('HARGA') ||
        upper.includes('VOLUME') ||
        upper.includes('SATUAN'))
    ) {
      inItemsSection = true;
      continue;
    }

    if (skipRegex.test(t)) continue;
    if (/^\d+\s+PO[A-Z0-9]/i.test(t)) continue; // Skip PO summary rows
    if (/\d+\s*%/.test(t) && extractMoneyNumbersFromLine(t).length >= 3) continue; // Skip jasa % rows

    // Pattern A: Numbered row — "1  HVS F4 SIDU  2  RIM  57,000  114,000"
    const rowA = t.match(
      /^(\d{1,3})[.)]?\s+(.+?)\s+(\d+(?:[.,]\d+)?)\s*(?:([A-Za-z]{2,12})\s+)?(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,})\s+(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,})$/i
    );
    if (rowA) {
      pushIfValid(
        rowA[2],
        Number(rowA[3].replace(',', '.')) || 0,
        rowA[4] || '',
        parseRupiahValue(rowA[5]),
        parseRupiahValue(rowA[6])
      );
      continue;
    }

    // Pattern B: Price-before-qty (SIPLah Blibli / TokoLadang) — "1  Kertas HVS  Rp 57.000  2  RIM  Rp 114.000"
    const rowB = t.match(
      /^(?:\d{1,3}[.)]?\s+)?(.+?)\s+(?:rp\.?\s*)(\d{1,3}(?:[.,]\d{3})+|\d{3,})\s+[x×]?\s*(\d+(?:[.,]\d+)?)\s*(?:([A-Za-z]{2,12})\s+)?(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,})$/i
    );
    if (rowB) {
      pushIfValid(
        rowB[1],
        Number(rowB[3].replace(',', '.')) || 0,
        rowB[4] || '',
        parseRupiahValue(rowB[2]),
        parseRupiahValue(rowB[5])
      );
      continue;
    }

    // Pattern C: Unnumbered row inside detected item table — "HVS F4 SIDU  2  RIM  57.000  114.000"
    if (inItemsSection) {
      const rowC = t.match(
        /^([A-Za-z].+?)\s+(\d+(?:[.,]\d+)?)\s*(?:([A-Za-z]{2,12})\s+)?(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,})\s+(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,})$/i
      );
      if (rowC) {
        pushIfValid(
          rowC[1],
          Number(rowC[2].replace(',', '.')) || 0,
          rowC[3] || '',
          parseRupiahValue(rowC[4]),
          parseRupiahValue(rowC[5])
        );
        continue;
      }
    }

    // Pattern D: 2-line wrapped marketplace row (Line 1: "1  Nama Produk Panjang", Line 2: "2 Rim x Rp 57.000  Rp 114.000")
    if (i + 1 < lines.length && extractMoneyNumbersFromLine(t).length === 0) {
      const nextText = lines[i + 1].text.trim();
      const wrapMatch = nextText.match(
        /^(\d+(?:[.,]\d+)?)\s*(?:([A-Za-z]{2,12})\s+)?[x×@]?\s*(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,})\s+(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{3,})$/i
      );
      if (wrapMatch && (/^\d{1,3}[.)]?\s+[A-Za-z]/.test(t) || inItemsSection)) {
        pushIfValid(
          t,
          Number(wrapMatch[1].replace(',', '.')) || 0,
          wrapMatch[2] || '',
          parseRupiahValue(wrapMatch[3]),
          parseRupiahValue(wrapMatch[4])
        );
        i += 1;
        continue;
      }
    }
  }

  return items;
}

async function extractVisualLinesFromPdf(
  file: File
): Promise<{ lines: PdfVisualLine[]; pageCount: number }> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const allLines: PdfVisualLine[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    const tokens: PositionedToken[] = [];
    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const str = String(item.str ?? '').trim();
      if (!str) continue;
      const tx = item.transform;
      const x = Array.isArray(tx) ? Number(tx[4]) || 0 : 0;
      const y = Array.isArray(tx) ? Number(tx[5]) || 0 : 0;
      const width = typeof item.width === 'number' ? item.width : 0;
      tokens.push({ text: str, x, y, width });
    }

    // Sort top-to-bottom (higher Y first in PDF coordinate space), then left-to-right
    tokens.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });

    const pageLines: PdfVisualLine[] = [];
    for (const tok of tokens) {
      const existingLine = pageLines.find((ln) => Math.abs(ln.y - tok.y) <= 3.5);
      if (existingLine) {
        existingLine.tokens.push(tok);
      } else {
        pageLines.push({
          page: pageNum,
          y: tok.y,
          tokens: [tok],
          text: '',
        });
      }
    }

    for (const ln of pageLines) {
      ln.tokens.sort((a, b) => a.x - b.x);
      ln.text = ln.tokens
        .map((t) => t.text)
        .join(' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (ln.text) {
        allLines.push(ln);
      }
    }
  }

  return { lines: allLines, pageCount: pdf.numPages };
}

export async function parseSiplahPdfFile(
  file: File,
  products: Product[],
  defaultPic = ''
): Promise<ParsedSiplahPdfResult> {
  const { lines, pageCount } = await extractVisualLinesFromPdf(file);

  if (lines.length === 0) {
    throw new Error(
      `File "${file.name}" tidak memiliki teks yang bisa dibaca (kemungkinan hasil scan gambar). Gunakan PDF asli unduhan dari dasbor SIPLah.`
    );
  }

  const fullText = lines.map((l) => l.text).join('\n');
  const marketplace = detectMarketplace(fullText);
  const schoolName = detectSchoolName(lines);
  const invoiceDate = parseIndonesianDate(fullText);
  const { poCode, invoiceNumber } = detectPoCodeAndInvoiceNo(lines, fullText);
  const goodsItems = detectGoodsItemsFromLines(lines, products);

  // First check if this PDF already contains a multi-row CV SIPLah PO table
  const multiPos = detectMultiRowPoSection(lines, file.name, defaultPic);
  if (multiPos.length > 0) {
    return {
      fileName: file.name,
      pageCount,
      marketplace,
      schoolName,
      invoiceDate,
      invoiceNumber,
      poEntries: multiPos,
      goodsItems,
      rawLineCount: lines.length,
    };
  }

  // Otherwise treat this PDF as a single SIPLah PO / Invoice document
  const { invoiceAmount, receivedAmount } = detectTotalsFromLines(lines);
  const fallbackKet =
    poCode ||
    (invoiceDate ? invoiceDate.split('-').reverse().join('-') : '') ||
    file.name.replace(/\.pdf$/i, '');

  const poEntries: ParsedSiplahPoEntry[] = [
    {
      keterangan: fallbackKet,
      serviceFeePercent: 5,
      invoiceAmount,
      receivedAmount,
      picName: defaultPic,
      sourceFileName: file.name,
    },
  ];

  return {
    fileName: file.name,
    pageCount,
    marketplace,
    schoolName,
    invoiceDate,
    invoiceNumber,
    poEntries,
    goodsItems,
    rawLineCount: lines.length,
  };
}
