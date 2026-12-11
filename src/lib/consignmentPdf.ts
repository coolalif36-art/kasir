import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CONSIGNMENT_STATUS_LABELS,
  ConsignmentRecord,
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
