import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { SiplahOrderRecord, StoreConfig } from '../types/pos';
import { openPdfPreview } from './pdfPreviewBus';

const ONES = [
  '',
  'Satu',
  'Dua',
  'Tiga',
  'Empat',
  'Lima',
  'Enam',
  'Tujuh',
  'Delapan',
  'Sembilan',
  'Sepuluh',
  'Sebelas',
];

function terbilangCore(n: number): string {
  const num = Math.floor(Math.abs(n));
  if (num < 12) return ONES[num];
  if (num < 20) return `${terbilangCore(num - 10)} Belas`;
  if (num < 100) {
    const tens = Math.floor(num / 10);
    const rem = num % 10;
    return `${terbilangCore(tens)} Puluh${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 200) {
    const rem = num - 100;
    return `Seratus${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1000) {
    const hundreds = Math.floor(num / 100);
    const rem = num % 100;
    return `${terbilangCore(hundreds)} Ratus${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 2000) {
    const rem = num - 1000;
    return `Seribu${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1_000_000) {
    const thousands = Math.floor(num / 1000);
    const rem = num % 1000;
    return `${terbilangCore(thousands)} Ribu${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1_000_000_000) {
    const millions = Math.floor(num / 1_000_000);
    const rem = num % 1_000_000;
    return `${terbilangCore(millions)} Juta${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1_000_000_000_000) {
    const billions = Math.floor(num / 1_000_000_000);
    const rem = num % 1_000_000_000;
    return `${terbilangCore(billions)} Miliar${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  const trillions = Math.floor(num / 1_000_000_000_000);
  const rem = num % 1_000_000_000_000;
  return `${terbilangCore(trillions)} Triliun${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
}

export function terbilangRupiah(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  if (rounded === 0) return 'Nol Rupiah';
  const prefix = rounded < 0 ? 'Minus ' : '';
  return `${prefix}${terbilangCore(Math.abs(rounded)).replace(/\s+/g, ' ').trim()} Rupiah`;
}

function fmtAmt(value: number): string {
  const n = Math.round(Number(value) || 0);
  if (n === 0) return '-';
  return n.toLocaleString('en-US');
}

function formatShortDate(isoDate: string): string {
  if (!isoDate) return '-';
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    const day = Number(parts[2]);
    const month = Number(parts[1]);
    const yearShort = parts[0].slice(-2);
    return `${day}-${month}-${yearShort}`;
  }
  return isoDate;
}

export function exportSiplahInvoicePdf(store: StoreConfig, order: SiplahOrderRecord): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  let y = 14;

  // Store Header (matches official CV / Toko letterhead)
  doc.setFont('times', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(185, 28, 28);
  doc.text(store.name || 'Toko Buku & ATK', marginX, y);
  y += 5.5;

  doc.setFont('times', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(24, 24, 27);
  const addressLines = doc.splitTextToSize(
    [store.address, store.phone ? `Telp: ${store.phone}` : ''].filter(Boolean).join(' · '),
    pageWidth - marginX * 2
  );
  if (addressLines.length > 0 && addressLines[0]) {
    doc.text(addressLines, marginX, y);
    y += addressLines.length * 4.2 + 2;
  } else {
    y += 2;
  }

  // Centered INVOICE title + rule
  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('INVOICE', pageWidth / 2, y, { align: 'center' });
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, y + 1.8, pageWidth - marginX, y + 1.8);
  y += 7;

  // Invoice Metadata
  doc.setFont('times', 'normal');
  doc.setFontSize(10);
  const metaRows: Array<[string, string]> = [
    ['TANGGAL', formatShortDate(order.invoiceDate)],
    ['INVOICE', order.invoiceNumber],
    ['KEPADA', order.schoolName],
  ];
  metaRows.forEach(([label, val]) => {
    doc.setFont('times', 'normal');
    doc.text(label, marginX + 6, y);
    doc.text(':', marginX + 34, y);
    doc.setFont('times', label === 'KEPADA' ? 'bold' : 'normal');
    doc.text(val || '-', marginX + 38, y);
    y += 5.2;
  });
  y += 1.5;

  // SECTION 1: PO & JASA SIPLAH TABLE
  const poBody = order.poEntries.map((po, idx) => [
    String(idx + 1),
    po.keterangan || '-',
    `${po.serviceFeePercent}%`,
    fmtAmt(po.invoiceAmount),
    fmtAmt(po.receivedAmount),
    fmtAmt(po.serviceFeeAmount),
    po.picName || '',
  ]);

  poBody.push([
    '',
    '',
    '',
    fmtAmt(order.totalSiplahInvoice),
    fmtAmt(order.totalReceivedAmount),
    fmtAmt(order.totalServiceFee),
    '',
  ]);
  poBody.push(['', '', '', '', 'TOTAL', fmtAmt(order.totalServiceFee), '']);
  poBody.push(['', '', '', '', 'PPN', fmtAmt(order.servicePpn), '']);
  poBody.push(['', '', '', '', 'GRAND TOTAL', fmtAmt(order.serviceGrandTotal), '']);

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'times',
      fontSize: 9,
      cellPadding: 1.8,
      textColor: [15, 23, 42],
      lineColor: [39, 39, 42],
      lineWidth: 0.25,
    },
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      halign: 'center',
      valign: 'middle',
    },
    head: [
      [
        'NO',
        'KETERANGAN',
        'JASA (%)',
        'TOTAL INVOICE (Rp)',
        'TOTAL TERIMA UANG (Rp)',
        'TOTAL (Rp)',
        'AKUN SIPLAH',
      ],
    ],
    body: poBody,
    columnStyles: {
      0: { halign: 'center', cellWidth: 9 },
      1: { halign: 'left' },
      2: { halign: 'center', cellWidth: 16 },
      3: { halign: 'right', cellWidth: 28 },
      4: { halign: 'right', cellWidth: 31 },
      5: { halign: 'right', cellWidth: 25 },
      6: { halign: 'center', cellWidth: 26 },
    },
    didParseCell: (data) => {
      const subtotalRowIdx = order.poEntries.length;
      if (data.section === 'body' && data.row.index >= subtotalRowIdx) {
        data.cell.styles.fontStyle = 'bold';
      }
      if (data.section === 'body' && data.row.index > subtotalRowIdx && data.column.index === 4) {
        data.cell.styles.halign = 'left';
      }
    },
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30;

  // Terbilang Jasa SIPLah
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'times',
      fontSize: 9,
      cellPadding: 1.8,
      textColor: [15, 23, 42],
      lineColor: [39, 39, 42],
      lineWidth: 0.25,
    },
    body: [['Terbilang', terbilangRupiah(order.serviceGrandTotal)]],
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 22 },
      1: { fontStyle: 'italic' },
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 10) +
    7;

  // SECTION 2: INVOICE BARANG
  doc.setFont('times', 'bolditalic');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('INVOICE BARANG', pageWidth / 2, y, { align: 'center' });
  const titleW = doc.getTextWidth('INVOICE BARANG');
  doc.setLineWidth(0.3);
  doc.line(pageWidth / 2 - titleW / 2, y + 1, pageWidth / 2 + titleW / 2, y + 1);
  y += 4;

  const goodsBody = order.goodsItems.map((item, idx) => [
    String(idx + 1),
    item.name.toUpperCase(),
    String(item.qty),
    (item.unit || 'PCS').toUpperCase(),
    fmtAmt(item.unitPrice),
    fmtAmt(item.subtotal),
  ]);

  goodsBody.push(['', '', '', '', 'TOTAL', fmtAmt(order.goodsSubtotal)]);
  goodsBody.push(['', '', '', '', 'PPN', fmtAmt(order.goodsPpn)]);
  goodsBody.push(['', '', '', '', 'GRAND TOTAL', fmtAmt(order.goodsGrandTotal)]);

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'times',
      fontSize: 9,
      cellPadding: 1.7,
      textColor: [15, 23, 42],
      lineColor: [39, 39, 42],
      lineWidth: 0.25,
    },
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      halign: 'center',
    },
    head: [['NO', 'NAMA BARANG', 'QTY', 'VOLUME', 'HARGA', 'JUMLAH']],
    body: goodsBody,
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { halign: 'left' },
      2: { halign: 'center', cellWidth: 16 },
      3: { halign: 'center', cellWidth: 24 },
      4: { halign: 'right', cellWidth: 28 },
      5: { halign: 'right', cellWidth: 30 },
    },
    didParseCell: (data) => {
      const summaryStart = order.goodsItems.length;
      if (data.section === 'body' && data.row.index >= summaryStart) {
        data.cell.styles.fontStyle = 'bold';
        if (data.column.index === 4) {
          data.cell.styles.halign = 'left';
        }
      }
    },
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30;

  // Terbilang Barang
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'times',
      fontSize: 9,
      cellPadding: 1.8,
      textColor: [15, 23, 42],
      lineColor: [39, 39, 42],
      lineWidth: 0.25,
    },
    body: [['Terbilang', terbilangRupiah(order.goodsGrandTotal)]],
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 22 },
      1: { fontStyle: 'italic' },
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 10) +
    7;

  // Ensure enough room for NOTE & Signatures
  const pageHeight = doc.internal.pageSize.getHeight();
  if (y + 52 > pageHeight) {
    doc.addPage();
    y = 18;
  }

  // SECTION 3: NOTE RECONCILIATION
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.text('NOTE', marginX, y);

  const noteLines: Array<[string, number]> = [
    ['Total Invoice SIPLAH', order.totalReceivedAmount],
    ['Total Invoice ( Orderan )', order.goodsGrandTotal],
    ['Jasa SIPLAH', order.serviceGrandTotal],
    [
      order.refundAmount >= 0 ? 'Total Pengembalian Uang' : 'Sisa Kurang Bayar',
      Math.abs(order.refundAmount),
    ],
  ];

  noteLines.forEach(([label, val], idx) => {
    const lineY = y + idx * 5.5;
    doc.setFont('times', 'bold');
    doc.text(label, marginX + 18, lineY);
    doc.text(fmtAmt(val), marginX + 128, lineY, { align: 'right' });
  });

  y += noteLines.length * 5.5 + 14;

  // Signatures
  const leftSigX = marginX + 26;
  const rightSigX = pageWidth - marginX - 34;

  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  const mktName = (order.marketingName || 'MARKETING').toUpperCase();
  const accName = (order.accountingName || 'ACCOUNTING').toUpperCase();

  doc.text(mktName, leftSigX, y, { align: 'center' });
  const mktW = Math.max(28, doc.getTextWidth(mktName) + 4);
  doc.line(leftSigX - mktW / 2, y + 1, leftSigX + mktW / 2, y + 1);
  doc.setFont('times', 'normal');
  doc.text('MARKETING', leftSigX, y + 5.5, { align: 'center' });

  doc.setFont('times', 'bold');
  doc.text(accName, rightSigX, y, { align: 'center' });
  const accW = Math.max(28, doc.getTextWidth(accName) + 4);
  doc.line(rightSigX - accW / 2, y + 1, rightSigX + accW / 2, y + 1);
  doc.setFont('times', 'normal');
  doc.text('ACCOUNTING', rightSigX, y + 5.5, { align: 'center' });

  const safeInv = order.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
  openPdfPreview(
    doc,
    `Invoice_SIPLah_${safeInv}.pdf`,
    `Invoice SIPLah — ${order.schoolName}`
  );
}
