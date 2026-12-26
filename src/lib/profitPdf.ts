import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import writeXlsxFile, { SheetData } from 'write-excel-file/browser';
import { CASH_MOVEMENT_CATEGORY_LABELS, StoreConfig } from '../types/pos';
import { openPdfPreview } from './pdfPreviewBus';
import { ProfitReportResult } from './profitReport';

function fmtRp(n: number): string {
  const rounded = Math.round(n || 0);
  const prefix = rounded < 0 ? '-Rp ' : 'Rp ';
  return `${prefix}${Math.abs(rounded).toLocaleString('id-ID')}`;
}

function fmtPct(n: number): string {
  return `${(n || 0).toFixed(1)}%`;
}

function fmtDateShort(iso: string): string {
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

export function exportProfitReportPdf(params: {
  store: StoreConfig;
  branchLabel: string;
  channelLabel: string;
  categoryLabel: string;
  operatorName: string;
  report: ProfitReportResult;
}): void {
  const { store, branchLabel, channelLabel, categoryLabel, operatorName, report } = params;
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
  doc.setFontSize(8.5);
  doc.setTextColor(75, 85, 99);
  if (store.address) {
    y += 4.8;
    doc.text(store.address, marginX, y);
  }
  if (store.phone) {
    y += 4.2;
    doc.text(`Telp: ${store.phone}`, marginX, y);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 118, 110);
  doc.text('LAPORAN KEUNTUNGAN (LABA RUGI)', pageWidth - marginX, 15, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(55, 65, 81);
  doc.text(`Periode: ${report.periodLabel}`, pageWidth - marginX, 20, { align: 'right' });
  doc.text(`Cabang: ${branchLabel} | Saluran: ${channelLabel}`, pageWidth - marginX, 24.5, {
    align: 'right',
  });
  doc.text(`Kategori: ${categoryLabel}`, pageWidth - marginX, 29, { align: 'right' });

  y = Math.max(y + 5, 33);
  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 6;

  // Section 1: Formal Laba Rugi Statement
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(17, 24, 39);
  doc.text('1. Ringkasan Laporan Laba Rugi', marginX, y);
  y += 3;

  const plRows: Array<[string, string]> = [
    ['Pendapatan Bersih Kasir POS (ex-PPN)', fmtRp(report.pos.netRevenue)],
    ['Pendapatan Bersih Konsinyasi (Setelah Komisi)', fmtRp(report.consignment.netRevenue)],
    ['Pendapatan SIPLah Sekolah (Jasa + Barang ex-PPN)', fmtRp(report.siplah.netRevenue)],
  ];
  if (report.returnsRevenueImpact !== 0) {
    plRows.push(['Pengurang Retur Penjualan Bersih', fmtRp(-report.returnsRevenueImpact)]);
  }
  plRows.push(
    ['TOTAL PENDAPATAN BERSIH', fmtRp(report.totalNetRevenue)],
    ['Total Harga Pokok Penjualan (HPP / Modal)', fmtRp(-report.totalCogs)],
    [
      `LABA KOTOR (Margin ${fmtPct(report.grossMarginPercent)})`,
      fmtRp(report.totalGrossProfit),
    ]
  );
  if (!report.isCategoryScoped) {
    plRows.push(
      ['Total Beban Operasional (Pengeluaran Kas)', fmtRp(-report.totalOperatingExpenses)],
      [
        `LABA BERSIH (Net Margin ${fmtPct(report.netMarginPercent)})`,
        fmtRp(report.netProfit),
      ]
    );
  }
  if (report.totalTaxCollected > 0) {
    plRows.push(['Catatan: PPN Dipungut (Titipan Pajak, di luar Laba)', fmtRp(report.totalTaxCollected)]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Komponen Laba Rugi', 'Nominal (Rp)']],
    body: plRows,
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [31, 41, 55] },
    columnStyles: {
      1: { halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const rawRow = Array.isArray(data.row.raw) ? data.row.raw : [];
        const label = String(rawRow[0] || '');
        if (
          label.startsWith('TOTAL PENDAPATAN') ||
          label.startsWith('LABA KOTOR') ||
          label.startsWith('LABA BERSIH')
        ) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = label.startsWith('LABA BERSIH')
            ? [236, 253, 245]
            : [243, 244, 246];
        }
      }
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((doc as any).lastAutoTable?.finalY || y + 40) + 8;

  // Section 2: Per Channel
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(17, 24, 39);
  doc.text('2. Rincian Keuntungan per Saluran Penjualan', marginX, y);
  y += 3;

  const channels = [report.pos, report.consignment, report.siplah];
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Saluran', 'Nota', 'Qty', 'Omzet Bersih', 'HPP / Modal', 'Laba Kotor', 'Margin']],
    body: channels.map((c) => [
      c.label,
      c.count.toLocaleString('id-ID'),
      c.qtySold.toLocaleString('id-ID'),
      fmtRp(c.netRevenue),
      fmtRp(c.cogs),
      fmtRp(c.grossProfit),
      fmtPct(c.marginPercent),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [39, 39, 42], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 8, textColor: [31, 41, 55] },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((doc as any).lastAutoTable?.finalY || y + 30) + 8;

  // Section 3: Category Summary
  if (report.categoryRows.length > 0) {
    if (y > 235) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(17, 24, 39);
    doc.text('3. Keuntungan per Kategori Barang', marginX, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['Kategori', 'Jenis', 'Qty', 'Omzet Bersih', 'HPP', 'Laba Kotor', 'Margin']],
      body: report.categoryRows.slice(0, 20).map((cat) => [
        cat.category,
        cat.productType === 'book' ? 'Buku' : 'ATK',
        cat.qtySold.toLocaleString('id-ID'),
        fmtRp(cat.netRevenue),
        fmtRp(cat.cogs),
        fmtRp(cat.grossProfit),
        fmtPct(cat.marginPercent),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [39, 39, 42], textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 8, textColor: [31, 41, 55] },
      columnStyles: {
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
        6: { halign: 'right' },
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 30) + 8;
  }

  // Section 4: Top 25 Most Profitable Products
  if (report.productRows.length > 0) {
    if (y > 220) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(17, 24, 39);
    doc.text('4. Top 25 Produk dengan Keuntungan Tertinggi', marginX, y);
    y += 3;

    const topProducts = [...report.productRows]
      .sort((a, b) => b.grossProfit - a.grossProfit)
      .slice(0, 25);

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['SKU', 'Nama Barang', 'Qty', 'Omzet', 'HPP', 'Laba Kotor', 'Margin']],
      body: topProducts.map((p) => [
        p.sku,
        p.name.slice(0, 36),
        `${p.qtySold.toLocaleString('id-ID')} ${p.unit}`,
        fmtRp(p.netRevenue),
        fmtRp(p.cogs),
        fmtRp(p.grossProfit),
        fmtPct(p.marginPercent),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 7.5 },
      bodyStyles: { fontSize: 7.5, textColor: [31, 41, 55] },
      columnStyles: {
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
        6: { halign: 'right' },
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 30) + 8;
  }

  // Section 5: Operating Expenses
  if (!report.isCategoryScoped && report.expenseByCategory.length > 0) {
    if (y > 235) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(17, 24, 39);
    doc.text('5. Rincian Beban Operasional (Pengeluaran Kas)', marginX, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['Kategori Beban', 'Frekuensi', 'Total Pengeluaran']],
      body: report.expenseByCategory.map((e) => [
        e.label,
        `${e.count}x`,
        fmtRp(e.amount),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [185, 28, 28], textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 8, textColor: [31, 41, 55] },
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right', fontStyle: 'bold' },
      },
    });
  }

  // Footer page numbers
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(107, 114, 128);
    doc.text(
      `Dicetak oleh ${operatorName} pada ${new Date().toLocaleString('id-ID')}`,
      marginX,
      doc.internal.pageSize.getHeight() - 8
    );
    doc.text(
      `Halaman ${i} / ${pageCount}`,
      pageWidth - marginX,
      doc.internal.pageSize.getHeight() - 8,
      { align: 'right' }
    );
  }

  const fileSlug = new Date().toISOString().slice(0, 10);
  openPdfPreview(
    doc,
    `Laporan_Keuntungan_${fileSlug}.pdf`,
    `Laporan Keuntungan (${report.periodLabel})`
  );
}

export async function exportProfitReportExcel(params: {
  store: StoreConfig;
  branchLabel: string;
  channelLabel: string;
  report: ProfitReportResult;
}): Promise<void> {
  const { store, branchLabel, channelLabel, report } = params;

  const summarySheet: SheetData = [
    [{ value: `LAPORAN KEUNTUNGAN (LABA RUGI) - ${store.name || 'TOKO'}`, fontWeight: 'bold' }],
    [{ value: `Periode: ${report.periodLabel} | Cabang: ${branchLabel} | Saluran: ${channelLabel}` }],
    [],
    [
      { value: 'Komponen', fontWeight: 'bold' },
      { value: 'Nominal (Rp)', fontWeight: 'bold' },
      { value: 'Keterangan', fontWeight: 'bold' },
    ],
    [
      { value: 'Pendapatan Bersih Kasir POS' },
      { value: Math.round(report.pos.netRevenue), type: Number },
      { value: `${report.pos.count} nota, Margin ${fmtPct(report.pos.marginPercent)}` },
    ],
    [
      { value: 'Pendapatan Bersih Konsinyasi' },
      { value: Math.round(report.consignment.netRevenue), type: Number },
      { value: `${report.consignment.count} nota, Margin ${fmtPct(report.consignment.marginPercent)}` },
    ],
    [
      { value: 'Pendapatan SIPLah Sekolah' },
      { value: Math.round(report.siplah.netRevenue), type: Number },
      { value: `${report.siplah.count} invoice, Margin ${fmtPct(report.siplah.marginPercent)}` },
    ],
    [
      { value: 'Pengurang Retur Penjualan' },
      { value: -Math.round(report.returnsRevenueImpact), type: Number },
      { value: `${report.returnsCount} retur` },
    ],
    [
      { value: 'TOTAL PENDAPATAN BERSIH', fontWeight: 'bold' },
      { value: Math.round(report.totalNetRevenue), type: Number, fontWeight: 'bold' },
      { value: `${report.totalTransactions} transaksi` },
    ],
    [
      { value: 'TOTAL HPP / MODAL BARANG', fontWeight: 'bold' },
      { value: Math.round(report.totalCogs), type: Number, fontWeight: 'bold' },
      { value: `${report.totalQtySold} unit terjual` },
    ],
    [
      { value: 'LABA KOTOR (GROSS PROFIT)', fontWeight: 'bold' },
      { value: Math.round(report.totalGrossProfit), type: Number, fontWeight: 'bold' },
      { value: `Margin Kotor ${fmtPct(report.grossMarginPercent)}` },
    ],
    [
      { value: 'TOTAL BEBAN OPERASIONAL', fontWeight: 'bold' },
      { value: Math.round(report.totalOperatingExpenses), type: Number, fontWeight: 'bold' },
      { value: `${report.expenseCount} catatan kas keluar` },
    ],
    [
      { value: 'LABA BERSIH (NET PROFIT)', fontWeight: 'bold' },
      { value: Math.round(report.netProfit), type: Number, fontWeight: 'bold' },
      { value: `Margin Bersih ${fmtPct(report.netMarginPercent)}` },
    ],
  ];

  const productSheet: SheetData = [
    [
      { value: 'SKU', fontWeight: 'bold' },
      { value: 'Nama Produk', fontWeight: 'bold' },
      { value: 'Kategori', fontWeight: 'bold' },
      { value: 'Jenis', fontWeight: 'bold' },
      { value: 'Qty Terjual', fontWeight: 'bold' },
      { value: 'Satuan', fontWeight: 'bold' },
      { value: 'Omzet Bersih (Rp)', fontWeight: 'bold' },
      { value: 'Total HPP (Rp)', fontWeight: 'bold' },
      { value: 'Laba Kotor (Rp)', fontWeight: 'bold' },
      { value: 'Margin (%)', fontWeight: 'bold' },
    ],
    ...[...report.productRows]
      .sort((a, b) => b.grossProfit - a.grossProfit)
      .map((p) => [
        { value: p.sku },
        { value: p.name },
        { value: p.category },
        { value: p.productType === 'book' ? 'Buku' : 'ATK & Lainnya' },
        { value: p.qtySold, type: Number },
        { value: p.unit },
        { value: Math.round(p.netRevenue), type: Number },
        { value: Math.round(p.cogs), type: Number },
        { value: Math.round(p.grossProfit), type: Number },
        { value: Number(p.marginPercent.toFixed(2)), type: Number },
      ]),
  ];

  const categorySheet: SheetData = [
    [
      { value: 'Kategori', fontWeight: 'bold' },
      { value: 'Jenis', fontWeight: 'bold' },
      { value: 'Jumlah Produk', fontWeight: 'bold' },
      { value: 'Qty Terjual', fontWeight: 'bold' },
      { value: 'Omzet Bersih (Rp)', fontWeight: 'bold' },
      { value: 'Total HPP (Rp)', fontWeight: 'bold' },
      { value: 'Laba Kotor (Rp)', fontWeight: 'bold' },
      { value: 'Margin (%)', fontWeight: 'bold' },
      { value: 'Kontribusi Laba (%)', fontWeight: 'bold' },
    ],
    ...report.categoryRows.map((c) => [
      { value: c.category },
      { value: c.productType === 'book' ? 'Buku' : 'ATK & Lainnya' },
      { value: c.itemCount, type: Number },
      { value: c.qtySold, type: Number },
      { value: Math.round(c.netRevenue), type: Number },
      { value: Math.round(c.cogs), type: Number },
      { value: Math.round(c.grossProfit), type: Number },
      { value: Number(c.marginPercent.toFixed(2)), type: Number },
      { value: Number(c.profitSharePercent.toFixed(2)), type: Number },
    ]),
  ];

  const expenseSheet: SheetData = [
    [
      { value: 'Tanggal', fontWeight: 'bold' },
      { value: 'Cabang', fontWeight: 'bold' },
      { value: 'Kategori Beban', fontWeight: 'bold' },
      { value: 'Keterangan', fontWeight: 'bold' },
      { value: 'Penerima', fontWeight: 'bold' },
      { value: 'Petugas', fontWeight: 'bold' },
      { value: 'Nominal (Rp)', fontWeight: 'bold' },
    ],
    ...report.expenseRecords.map((e) => [
      { value: fmtDateShort(e.createdAt) },
      { value: e.branchName || '-' },
      { value: CASH_MOVEMENT_CATEGORY_LABELS[e.category] || e.category },
      { value: e.description || '-' },
      { value: e.recipient || '-' },
      { value: e.actorName || '-' },
      { value: Math.round(e.amount), type: Number },
    ]),
  ];

  const fileSlug = new Date().toISOString().slice(0, 10);
  await writeXlsxFile([
    {
      sheet: 'Ringkasan_Laba_Rugi',
      data: summarySheet,
      columns: [{ width: 38 }, { width: 20 }, { width: 36 }],
    },
    {
      sheet: 'Laba_per_Produk',
      data: productSheet,
      columns: [
        { width: 16 },
        { width: 34 },
        { width: 22 },
        { width: 14 },
        { width: 12 },
        { width: 10 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
        { width: 12 },
      ],
    },
    {
      sheet: 'Laba_per_Kategori',
      data: categorySheet,
      columns: [
        { width: 26 },
        { width: 14 },
        { width: 14 },
        { width: 12 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
        { width: 12 },
        { width: 18 },
      ],
    },
    {
      sheet: 'Beban_Operasional',
      data: expenseSheet,
      columns: [
        { width: 14 },
        { width: 18 },
        { width: 30 },
        { width: 32 },
        { width: 20 },
        { width: 18 },
        { width: 18 },
      ],
    },
  ]).toFile(`Laporan_Keuntungan_${fileSlug}.xlsx`);
}
