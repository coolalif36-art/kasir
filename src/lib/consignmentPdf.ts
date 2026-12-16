import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import writeXlsxFile, { SheetData } from 'write-excel-file/browser';
import {
  CONSIGNMENT_STATUS_LABELS,
  ConsignmentRecord,
  PAYMENT_METHOD_LABELS,
  StoreConfig,
} from '../types/pos';
import { openPdfPreview } from './pdfPreviewBus';

function fmtNum(n: number): string {
  return Math.round(n || 0).toLocaleString('id-ID');
}

function fmtDateId(iso: string): string {
  if (!iso) return '-';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function exportConsignmentPdf(
  store: StoreConfig,
  record: ConsignmentRecord,
  mode: 'delivery' | 'settlement'
): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  let y = 15;

  // Store Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(17, 24, 39);
  doc.text(store.name || 'TOKO', marginX, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(75, 85, 99);
  if (store.address) {
    y += 5;
    doc.text(store.address, marginX, y);
  }
  if (store.phone) {
    y += 4.5;
    doc.text(`Telp: ${store.phone}`, marginX, y);
  }

  // Document Title on Right
  const titleText =
    mode === 'delivery'
      ? 'SURAT TITIP BARANG (KONSINYASI)'
      : 'LAPORAN PENYELESAIAN & SETORAN KONSINYASI';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 118, 110);
  doc.text(titleText, pageWidth - marginX, 15, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(55, 65, 81);
  doc.text(`No. Nota: ${record.consignmentNumber}`, pageWidth - marginX, 20.5, {
    align: 'right',
  });
  doc.text(
    `Status: ${CONSIGNMENT_STATUS_LABELS[record.status]}`,
    pageWidth - marginX,
    25,
    { align: 'right' }
  );

  y = Math.max(y + 5, 30);
  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 6;

  // Metadata Box (2 columns)
  doc.setFontSize(9);
  doc.setTextColor(31, 41, 55);

  const leftMeta = [
    ['Toko Mitra', record.partnerStoreName],
    ['Telepon', record.partnerPhone || '-'],
    ['Alamat', record.partnerAddress || '-'],
  ];
  const rightMeta = [
    ['Tanggal Titip', fmtDateId(record.consignmentDate)],
    ['Jadwal Cek / Tarik', record.dueDate ? fmtDateId(record.dueDate) : '-'],
    ['Sales Pengantar', record.salesName],
    ['Cabang Asal', record.branchName],
  ];

  const metaStartY = y;
  leftMeta.forEach(([label, val], idx) => {
    const rowY = metaStartY + idx * 5;
    doc.setFont('helvetica', 'bold');
    doc.text(`${label}`, marginX, rowY);
    doc.setFont('helvetica', 'normal');
    doc.text(`: ${val}`, marginX + 26, rowY);
  });

  const rightX = pageWidth / 2 + 6;
  rightMeta.forEach(([label, val], idx) => {
    const rowY = metaStartY + idx * 5;
    doc.setFont('helvetica', 'bold');
    doc.text(`${label}`, rightX, rowY);
    doc.setFont('helvetica', 'normal');
    doc.text(`: ${val}`, rightX + 34, rowY);
  });

  y = metaStartY + Math.max(leftMeta.length, rightMeta.length) * 5 + 4;

  // Items Table
  if (mode === 'delivery') {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['No', 'SKU', 'Nama Barang', 'Qty Titip', 'Satuan', 'Harga (Rp)', 'Nilai Titip (Rp)']],
      body: record.items.map((item, idx) => [
        String(idx + 1),
        item.sku || '-',
        item.name,
        fmtNum(item.qtyConsigned),
        item.unit,
        fmtNum(item.unitPrice),
        fmtNum(item.qtyConsigned * item.unitPrice),
      ]),
      foot: [
        [
          '',
          '',
          'TOTAL BARANG DITITIPKAN',
          fmtNum(record.totalConsignedQty),
          '',
          '',
          fmtNum(record.totalConsignedValue),
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 2.2, textColor: [17, 24, 39] },
      headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
      footStyles: { fillColor: [243, 244, 246], textColor: [17, 24, 39], fontStyle: 'bold' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        1: { cellWidth: 24 },
        3: { halign: 'center', cellWidth: 18 },
        4: { halign: 'center', cellWidth: 18 },
        5: { halign: 'right', cellWidth: 26 },
        6: { halign: 'right', cellWidth: 30 },
      },
    });
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [
        [
          'No',
          'Nama Barang',
          'Titip',
          'Laku',
          'Kembali',
          'Sisa',
          'Satuan',
          'Harga',
          'Total Laku',
        ],
      ],
      body: record.items.map((item, idx) => [
        String(idx + 1),
        item.name,
        fmtNum(item.qtyConsigned),
        fmtNum(item.qtySold),
        fmtNum(item.qtyReturned),
        fmtNum(item.qtyRemaining),
        item.unit,
        fmtNum(item.unitPrice),
        fmtNum(item.soldAmount),
      ]),
      foot: [
        [
          '',
          'TOTAL',
          fmtNum(record.totalConsignedQty),
          fmtNum(record.totalSoldQty),
          fmtNum(record.totalReturnedQty),
          fmtNum(record.totalRemainingQty),
          '',
          '',
          fmtNum(record.grossSoldAmount),
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 8.2, cellPadding: 2, textColor: [17, 24, 39] },
      headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
      footStyles: { fillColor: [243, 244, 246], textColor: [17, 24, 39], fontStyle: 'bold' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 9 },
        2: { halign: 'center', cellWidth: 13 },
        3: { halign: 'center', cellWidth: 13 },
        4: { halign: 'center', cellWidth: 16 },
        5: { halign: 'center', cellWidth: 13 },
        6: { halign: 'center', cellWidth: 16 },
        7: { halign: 'right', cellWidth: 22 },
        8: { halign: 'right', cellWidth: 26 },
      },
    });
  }

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 40;
  y = finalY + 7;

  // Settlement Financial Summary
  if (mode === 'settlement') {
    const summaryRows: Array<[string, string]> = [
      ['Total Penjualan Bruto (Barang Laku)', `Rp ${fmtNum(record.grossSoldAmount)}`],
    ];
    if (record.commissionPercent > 0) {
      summaryRows.push([
        `Komisi Toko Mitra (${record.commissionPercent}%)`,
        `- Rp ${fmtNum(record.commissionAmount)}`,
      ]);
    }
    summaryRows.push(
      ['Total Hak Setoran (Netto)', `Rp ${fmtNum(record.netReceivableAmount)}`],
      ['Sudah Disetor Sales', `Rp ${fmtNum(record.amountPaid)}`],
      ['Sisa Tagihan Belum Disetor', `Rp ${fmtNum(record.remainingPayment)}`]
    );

    autoTable(doc, {
      startY: y,
      margin: { left: pageWidth - marginX - 96, right: marginX },
      body: summaryRows,
      theme: 'plain',
      styles: { fontSize: 8.8, cellPadding: 1.8, textColor: [17, 24, 39] },
      columnStyles: {
        0: { fontStyle: 'bold' },
        1: { halign: 'right', fontStyle: 'bold' },
      },
    });

    const sumEndY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 25;
    y = sumEndY + 8;
  }

  // Notes
  if (record.notes) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(75, 85, 99);
    doc.text(`Catatan: ${record.notes}`, marginX, y);
    y += 7;
  }

  // Ensure enough room for signatures
  if (y > 250) {
    doc.addPage();
    y = 25;
  } else {
    y += 6;
  }

  const col1 = marginX + 26;
  const col2 = pageWidth / 2;
  const col3 = pageWidth - marginX - 26;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(31, 41, 55);
  doc.text('Admin / Gudang,', col1, y, { align: 'center' });
  doc.text('Sales Pengantar,', col2, y, { align: 'center' });
  doc.text('Toko Mitra / Penerima,', col3, y, { align: 'center' });

  const sigY = y + 20;
  doc.setFont('helvetica', 'bold');
  doc.text(record.createdByName || '( ...................... )', col1, sigY, { align: 'center' });
  doc.text(record.salesName || '( ...................... )', col2, sigY, { align: 'center' });
  doc.text(record.partnerStoreName || '( ...................... )', col3, sigY, {
    align: 'center',
  });

  const safeNo = record.consignmentNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
  const prefix = mode === 'delivery' ? 'Surat_Titip_Konsinyasi' : 'Setoran_Konsinyasi';
  openPdfPreview(
    doc,
    `${prefix}_${safeNo}.pdf`,
    `${mode === 'delivery' ? 'Surat Titip' : 'Rekap Setoran'} Konsinyasi — ${record.partnerStoreName}`
  );
}

export interface ConsignmentReportPartnerRow {
  partnerName: string;
  phone: string;
  salesList: string;
  notaCount: number;
  activeCount: number;
  settledCount: number;
  consignedQty: number;
  soldQty: number;
  returnedQty: number;
  remainingQty: number;
  sellThroughPct: number;
  circulatingValue: number;
  grossSold: number;
  commissionAmount: number;
  netReceivable: number;
  amountPaid: number;
  remainingPayment: number;
  overdueCount: number;
}

export interface ConsignmentReportSalesRow {
  salesName: string;
  partnerCount: number;
  notaCount: number;
  activeCount: number;
  settledCount: number;
  consignedQty: number;
  soldQty: number;
  returnedQty: number;
  remainingQty: number;
  sellThroughPct: number;
  circulatingValue: number;
  netReceivable: number;
  amountPaid: number;
  remainingPayment: number;
}

export interface ConsignmentReportProductRow {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  consignedQty: number;
  soldQty: number;
  returnedQty: number;
  remainingQty: number;
  sellThroughPct: number;
  returnRatePct: number;
  soldRevenue: number;
  estimatedProfit: number;
  circulatingValue: number;
}

export interface ConsignmentReportVisitRow {
  id: string;
  visitedAt: string;
  consignmentNumber: string;
  partnerStoreName: string;
  salesName: string;
  soldQtyDelta: number;
  returnedQtyDelta: number;
  paymentReceived: number;
  paymentMethod: keyof typeof PAYMENT_METHOD_LABELS;
  note: string;
}

export interface ConsignmentReportExportInput {
  store: StoreConfig;
  periodLabel: string;
  filterSummary: string;
  canViewProfit: boolean;
  kpi: {
    notaCount: number;
    activeNotaCount: number;
    settledNotaCount: number;
    partnerCount: number;
    salesCount: number;
    totalConsignedQty: number;
    totalConsignedValue: number;
    totalSoldQty: number;
    totalReturnedQty: number;
    totalRemainingQty: number;
    circulatingValue: number;
    grossSoldAmount: number;
    commissionAmount: number;
    netReceivableAmount: number;
    totalPaid: number;
    totalRemainingPayment: number;
    estimatedProfit: number;
    sellThroughPct: number;
  };
  partners: ConsignmentReportPartnerRow[];
  sales: ConsignmentReportSalesRow[];
  products: ConsignmentReportProductRow[];
  records: ConsignmentRecord[];
  visits: ConsignmentReportVisitRow[];
}

export function exportConsignmentReportPdf(input: ConsignmentReportExportInput): void {
  const { store, periodLabel, filterSummary, canViewProfit, kpi, partners, sales, products } =
    input;
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 12;
  let y = 13;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(17, 24, 39);
  doc.text(store.name || 'TOKO', marginX, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 118, 110);
  doc.text('LAPORAN REKAPITULASI KONSINYASI / TITIP JUAL', pageWidth - marginX, y, {
    align: 'right',
  });

  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(75, 85, 99);
  doc.text(`Periode: ${periodLabel}  |  Filter: ${filterSummary}`, marginX, y);
  doc.text(
    `Dicetak: ${new Date().toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}`,
    pageWidth - marginX,
    y,
    { align: 'right' }
  );

  y += 3.5;
  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.35);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 4.5;

  // Summary KPI Table
  const kpiHead = [
    'Nota (Aktif/Lunas)',
    'Total Titip',
    'Laku / Retur / Sisa',
    'Rasio Laku',
    'Nilai Barang Beredar',
    'Hak Setoran Netto',
    'Sudah Disetor',
    'Sisa Tagihan',
    ...(canViewProfit ? ['Est. Laba Laku'] : []),
  ];
  const kpiRow = [
    `${fmtNum(kpi.notaCount)} (${fmtNum(kpi.activeNotaCount)} / ${fmtNum(kpi.settledNotaCount)})`,
    `${fmtNum(kpi.totalConsignedQty)} pcs\nRp ${fmtNum(kpi.totalConsignedValue)}`,
    `${fmtNum(kpi.totalSoldQty)} / ${fmtNum(kpi.totalReturnedQty)} / ${fmtNum(kpi.totalRemainingQty)}`,
    `${kpi.sellThroughPct.toFixed(1)}%`,
    `Rp ${fmtNum(kpi.circulatingValue)}`,
    `Rp ${fmtNum(kpi.netReceivableAmount)}`,
    `Rp ${fmtNum(kpi.totalPaid)}`,
    `Rp ${fmtNum(kpi.totalRemainingPayment)}`,
    ...(canViewProfit ? [`Rp ${fmtNum(kpi.estimatedProfit)}`] : []),
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [kpiHead],
    body: [kpiRow],
    theme: 'grid',
    styles: { fontSize: 7.8, cellPadding: 2.2, halign: 'center', textColor: [17, 24, 39] },
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 18) + 6;

  // Section 1: Rekap Per Toko Mitra
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(17, 24, 39);
  doc.text(`1. Rekap Per Toko Mitra (${partners.length} Mitra)`, marginX, y);
  y += 2.5;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [
      [
        'No',
        'Toko Mitra',
        'Sales',
        'Nota',
        'Titip',
        'Laku',
        'Retur',
        'Sisa',
        '% Laku',
        'Barang Beredar',
        'Hak Setoran',
        'Disetor',
        'Sisa Tagihan',
      ],
    ],
    body:
      partners.length > 0
        ? partners.map((p, idx) => [
            String(idx + 1),
            p.partnerName,
            p.salesList,
            fmtNum(p.notaCount),
            fmtNum(p.consignedQty),
            fmtNum(p.soldQty),
            fmtNum(p.returnedQty),
            fmtNum(p.remainingQty),
            `${p.sellThroughPct.toFixed(0)}%`,
            fmtNum(p.circulatingValue),
            fmtNum(p.netReceivable),
            fmtNum(p.amountPaid),
            fmtNum(p.remainingPayment),
          ])
        : [['-', 'Belum ada data konsinyasi pada filter ini', '', '', '', '', '', '', '', '', '', '', '']],
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.7, textColor: [17, 24, 39] },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      3: { halign: 'center', cellWidth: 11 },
      4: { halign: 'right', cellWidth: 13 },
      5: { halign: 'right', cellWidth: 13 },
      6: { halign: 'right', cellWidth: 13 },
      7: { halign: 'right', cellWidth: 13 },
      8: { halign: 'right', cellWidth: 14 },
      9: { halign: 'right', cellWidth: 25 },
      10: { halign: 'right', cellWidth: 25 },
      11: { halign: 'right', cellWidth: 25 },
      12: { halign: 'right', cellWidth: 25 },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 25) + 7;
  if (y > 165) {
    doc.addPage();
    y = 14;
  }

  // Section 2: Rekap Per Sales Pengantar
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(17, 24, 39);
  doc.text(`2. Rekap Kinerja Per Sales Pengantar (${sales.length} Sales)`, marginX, y);
  y += 2.5;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [
      [
        'No',
        'Nama Sales',
        'Mitra',
        'Nota',
        'Titip',
        'Laku',
        'Retur',
        'Sisa',
        '% Laku',
        'Nilai Beredar',
        'Hak Setoran',
        'Disetor',
        'Sisa Tagihan',
      ],
    ],
    body:
      sales.length > 0
        ? sales.map((s, idx) => [
            String(idx + 1),
            s.salesName,
            fmtNum(s.partnerCount),
            fmtNum(s.notaCount),
            fmtNum(s.consignedQty),
            fmtNum(s.soldQty),
            fmtNum(s.returnedQty),
            fmtNum(s.remainingQty),
            `${s.sellThroughPct.toFixed(0)}%`,
            fmtNum(s.circulatingValue),
            fmtNum(s.netReceivable),
            fmtNum(s.amountPaid),
            fmtNum(s.remainingPayment),
          ])
        : [['-', 'Belum ada data sales pada filter ini', '', '', '', '', '', '', '', '', '', '', '']],
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.7, textColor: [17, 24, 39] },
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      2: { halign: 'center', cellWidth: 13 },
      3: { halign: 'center', cellWidth: 12 },
      4: { halign: 'right', cellWidth: 14 },
      5: { halign: 'right', cellWidth: 14 },
      6: { halign: 'right', cellWidth: 14 },
      7: { halign: 'right', cellWidth: 14 },
      8: { halign: 'right', cellWidth: 15 },
      9: { halign: 'right', cellWidth: 26 },
      10: { halign: 'right', cellWidth: 26 },
      11: { halign: 'right', cellWidth: 26 },
      12: { halign: 'right', cellWidth: 26 },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 25) + 7;
  if (y > 165) {
    doc.addPage();
    y = 14;
  }

  // Section 3: Analisa Per Barang (Top 30)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(17, 24, 39);
  doc.text(`3. Analisa Barang Konsinyasi — Laku vs Retur (${products.length} Produk)`, marginX, y);
  y += 2.5;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [
      [
        'No',
        'SKU',
        'Nama Barang',
        'Titip',
        'Laku',
        'Retur',
        'Sisa',
        '% Laku',
        '% Retur',
        'Nilai Beredar',
        'Omzet Laku',
        ...(canViewProfit ? ['Est. Laba'] : []),
      ],
    ],
    body:
      products.length > 0
        ? products.slice(0, 40).map((pr, idx) => [
            String(idx + 1),
            pr.sku || '-',
            pr.name,
            fmtNum(pr.consignedQty),
            fmtNum(pr.soldQty),
            fmtNum(pr.returnedQty),
            fmtNum(pr.remainingQty),
            `${pr.sellThroughPct.toFixed(0)}%`,
            `${pr.returnRatePct.toFixed(0)}%`,
            fmtNum(pr.circulatingValue),
            fmtNum(pr.soldRevenue),
            ...(canViewProfit ? [fmtNum(pr.estimatedProfit)] : []),
          ])
        : [['-', '', 'Belum ada produk konsinyasi pada filter ini', '', '', '', '', '', '', '', '']],
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.7, textColor: [17, 24, 39] },
    headStyles: { fillColor: [51, 65, 85], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      1: { cellWidth: 24 },
      3: { halign: 'right', cellWidth: 14 },
      4: { halign: 'right', cellWidth: 14 },
      5: { halign: 'right', cellWidth: 14 },
      6: { halign: 'right', cellWidth: 14 },
      7: { halign: 'right', cellWidth: 15 },
      8: { halign: 'right', cellWidth: 15 },
      9: { halign: 'right', cellWidth: 25 },
      10: { halign: 'right', cellWidth: 25 },
      ...(canViewProfit ? { 11: { halign: 'right' as const, cellWidth: 25 } } : {}),
    },
  });

  const stamp = new Date().toISOString().slice(0, 10);
  openPdfPreview(
    doc,
    `Laporan_Konsinyasi_${stamp}.pdf`,
    `Laporan Konsinyasi — ${periodLabel}`
  );
}

export async function exportConsignmentReportExcel(
  input: ConsignmentReportExportInput
): Promise<void> {
  const { canViewProfit, partners, sales, products, records, visits } = input;
  const bold = (value: string) => ({ value, fontWeight: 'bold' as const });

  const partnerSheet: SheetData = [
    [
      bold('Toko Mitra'),
      bold('Telepon'),
      bold('Sales'),
      bold('Jumlah Nota'),
      bold('Nota Aktif'),
      bold('Nota Lunas'),
      bold('Qty Titip'),
      bold('Qty Laku'),
      bold('Qty Retur'),
      bold('Qty Sisa'),
      bold('Rasio Laku (%)'),
      bold('Nilai Barang Beredar (Rp)'),
      bold('Omzet Laku Bruto (Rp)'),
      bold('Komisi Mitra (Rp)'),
      bold('Hak Setoran Netto (Rp)'),
      bold('Sudah Disetor (Rp)'),
      bold('Sisa Tagihan (Rp)'),
    ],
    ...partners.map((p) => [
      { value: p.partnerName, type: String },
      { value: p.phone || '-', type: String },
      { value: p.salesList, type: String },
      { value: p.notaCount, type: Number },
      { value: p.activeCount, type: Number },
      { value: p.settledCount, type: Number },
      { value: p.consignedQty, type: Number },
      { value: p.soldQty, type: Number },
      { value: p.returnedQty, type: Number },
      { value: p.remainingQty, type: Number },
      { value: Number(p.sellThroughPct.toFixed(1)), type: Number },
      { value: p.circulatingValue, type: Number },
      { value: p.grossSold, type: Number },
      { value: p.commissionAmount, type: Number },
      { value: p.netReceivable, type: Number },
      { value: p.amountPaid, type: Number },
      { value: p.remainingPayment, type: Number },
    ]),
  ];

  const salesSheet: SheetData = [
    [
      bold('Nama Sales'),
      bold('Jumlah Mitra'),
      bold('Jumlah Nota'),
      bold('Nota Aktif'),
      bold('Nota Lunas'),
      bold('Qty Titip'),
      bold('Qty Laku'),
      bold('Qty Retur'),
      bold('Qty Sisa'),
      bold('Rasio Laku (%)'),
      bold('Nilai Barang Beredar (Rp)'),
      bold('Hak Setoran Netto (Rp)'),
      bold('Sudah Disetor (Rp)'),
      bold('Sisa Tagihan (Rp)'),
    ],
    ...sales.map((s) => [
      { value: s.salesName, type: String },
      { value: s.partnerCount, type: Number },
      { value: s.notaCount, type: Number },
      { value: s.activeCount, type: Number },
      { value: s.settledCount, type: Number },
      { value: s.consignedQty, type: Number },
      { value: s.soldQty, type: Number },
      { value: s.returnedQty, type: Number },
      { value: s.remainingQty, type: Number },
      { value: Number(s.sellThroughPct.toFixed(1)), type: Number },
      { value: s.circulatingValue, type: Number },
      { value: s.netReceivable, type: Number },
      { value: s.amountPaid, type: Number },
      { value: s.remainingPayment, type: Number },
    ]),
  ];

  const productSheet: SheetData = [
    [
      bold('SKU'),
      bold('Nama Barang'),
      bold('Satuan'),
      bold('Qty Titip'),
      bold('Qty Laku'),
      bold('Qty Retur'),
      bold('Qty Sisa di Mitra'),
      bold('Rasio Laku (%)'),
      bold('Rasio Retur (%)'),
      bold('Nilai Beredar (Rp)'),
      bold('Omzet Laku (Rp)'),
      ...(canViewProfit ? [bold('Estimasi Laba (Rp)')] : []),
    ],
    ...products.map((pr) => [
      { value: pr.sku || '-', type: String },
      { value: pr.name, type: String },
      { value: pr.unit, type: String },
      { value: pr.consignedQty, type: Number },
      { value: pr.soldQty, type: Number },
      { value: pr.returnedQty, type: Number },
      { value: pr.remainingQty, type: Number },
      { value: Number(pr.sellThroughPct.toFixed(1)), type: Number },
      { value: Number(pr.returnRatePct.toFixed(1)), type: Number },
      { value: pr.circulatingValue, type: Number },
      { value: pr.soldRevenue, type: Number },
      ...(canViewProfit ? [{ value: pr.estimatedProfit, type: Number }] : []),
    ]),
  ];

  const notaSheet: SheetData = [
    [
      bold('No. Nota'),
      bold('Tanggal Titip'),
      bold('Jadwal Cek'),
      bold('Toko Mitra'),
      bold('Sales'),
      bold('Cabang'),
      bold('Status'),
      bold('Titip'),
      bold('Laku'),
      bold('Retur'),
      bold('Sisa'),
      bold('Hak Setoran (Rp)'),
      bold('Disetor (Rp)'),
      bold('Sisa Tagihan (Rp)'),
    ],
    ...records.map((r) => [
      { value: r.consignmentNumber, type: String },
      { value: fmtDateId(r.consignmentDate), type: String },
      { value: r.dueDate ? fmtDateId(r.dueDate) : '-', type: String },
      { value: r.partnerStoreName, type: String },
      { value: r.salesName, type: String },
      { value: r.branchName, type: String },
      { value: CONSIGNMENT_STATUS_LABELS[r.status], type: String },
      { value: r.totalConsignedQty, type: Number },
      { value: r.totalSoldQty, type: Number },
      { value: r.totalReturnedQty, type: Number },
      { value: r.totalRemainingQty, type: Number },
      { value: r.netReceivableAmount, type: Number },
      { value: r.amountPaid, type: Number },
      { value: r.remainingPayment, type: Number },
    ]),
  ];

  const visitSheet: SheetData = [
    [
      bold('Tanggal Kunjungan'),
      bold('No. Nota'),
      bold('Toko Mitra'),
      bold('Sales'),
      bold('Qty Laku'),
      bold('Qty Retur Masuk Stok'),
      bold('Uang Disetor (Rp)'),
      bold('Metode Bayar'),
      bold('Catatan'),
    ],
    ...visits.map((v) => [
      { value: fmtDateId(v.visitedAt), type: String },
      { value: v.consignmentNumber, type: String },
      { value: v.partnerStoreName, type: String },
      { value: v.salesName, type: String },
      { value: v.soldQtyDelta, type: Number },
      { value: v.returnedQtyDelta, type: Number },
      { value: v.paymentReceived, type: Number },
      { value: PAYMENT_METHOD_LABELS[v.paymentMethod] || v.paymentMethod, type: String },
      { value: v.note || '-', type: String },
    ]),
  ];

  const stamp = new Date().toISOString().slice(0, 10);
  await writeXlsxFile([
    {
      sheet: 'Rekap_Per_Mitra',
      data: partnerSheet,
      columns: [
        { width: 26 },
        { width: 15 },
        { width: 20 },
        { width: 12 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 14 },
        { width: 20 },
        { width: 20 },
        { width: 16 },
        { width: 20 },
        { width: 18 },
        { width: 18 },
      ],
    },
    {
      sheet: 'Rekap_Per_Sales',
      data: salesSheet,
      columns: [
        { width: 24 },
        { width: 13 },
        { width: 12 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 14 },
        { width: 20 },
        { width: 20 },
        { width: 18 },
        { width: 18 },
      ],
    },
    {
      sheet: 'Analisa_Barang',
      data: productSheet,
      columns: [
        { width: 16 },
        { width: 32 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 14 },
        { width: 14 },
        { width: 14 },
        { width: 18 },
        { width: 18 },
        ...(canViewProfit ? [{ width: 18 }] : []),
      ],
    },
    {
      sheet: 'Detail_Nota',
      data: notaSheet,
      columns: [
        { width: 22 },
        { width: 14 },
        { width: 14 },
        { width: 24 },
        { width: 18 },
        { width: 16 },
        { width: 16 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 10 },
        { width: 18 },
        { width: 16 },
        { width: 18 },
      ],
    },
    {
      sheet: 'Riwayat_Setoran_Retur',
      data: visitSheet,
      columns: [
        { width: 16 },
        { width: 22 },
        { width: 24 },
        { width: 18 },
        { width: 10 },
        { width: 18 },
        { width: 18 },
        { width: 14 },
        { width: 28 },
      ],
    },
  ]).toFile(`Laporan_Konsinyasi_${stamp}.xlsx`);
}

