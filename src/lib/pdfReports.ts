import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  APPLIED_TIER_LABELS,
  CASH_MOVEMENT_CATEGORY_LABELS,
  CASH_MOVEMENT_SOURCE_LABELS,
  CashMovementRecord,
  CashierShiftRecord,
  Distributor,
  DistributorPurchase,
  getProductBranchStock,
  Member,
  MEMBER_TIER_LABELS,
  PAYMENT_METHOD_LABELS,
  Product,
  ProductType,
  resolveProductType,
  STOCK_LOG_LABELS,
  StockLogRecord,
  StockOpnameRecord,
  StoreConfig,
  TransactionRecord,
} from '../types/pos';
import { formatDateTime, formatNumber, formatRupiah } from './pricing';
import { openPdfPreview } from './pdfPreviewBus';
import { printReceiptWeb } from './webPrint';
import { terbilangRupiah } from './siplahPdf';

function addPdfHeader(
  doc: jsPDF,
  store: StoreConfig,
  reportTitle: string,
  subtitle: string,
  operatorName: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(store.name, 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const contactLine = [store.address, store.phone ? `Telp: ${store.phone}` : '']
    .filter(Boolean)
    .join('  |  ');
  if (contactLine) {
    doc.text(contactLine, 14, 21.5);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(4, 120, 87);
  doc.text(reportTitle, pageWidth - 14, 16, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(subtitle, pageWidth - 14, 21.5, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(14, 25, pageWidth - 14, 25);

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Dicetak: ${formatDateTime(new Date().toISOString())}  ·  Oleh: ${operatorName}`, 14, 30);

  return 35;
}

function addPageFooters(doc: jsPDF) {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('KasirNusa — Sistem Laporan Otomatis', 14, pageHeight - 9);
    doc.text(`Halaman ${i} dari ${pageCount}`, pageWidth - 14, pageHeight - 9, {
      align: 'right',
    });
  }
}

export function exportSalesReportPdf(params: {
  store: StoreConfig;
  operatorName: string;
  periodLabel: string;
  branchLabel?: string;
  cashierLabel?: string;
  categoryLabel?: string;
  taxFilterLabel?: string;
  transactions: TransactionRecord[];
  includeProfit: boolean;
  categorySummaryOverride?: {
    txCount: number;
    totalQty: number;
    totalRevenue: number;
    totalCost: number;
    totalProfit: number;
    totalTax: number;
    totalDiscount: number;
  };
  categoryRows?: Array<{
    invoiceNumber: string;
    createdAt: string;
    status: 'completed' | 'voided';
    memberName: string;
    memberTier: TransactionRecord['memberTier'];
    cashierName: string;
    itemsSummary: string;
    paymentMethod: TransactionRecord['paymentMethod'];
    taxLabel: string;
    grandTotal: number;
    totalCost: number;
    grossProfit: number;
  }>;
}) {
  const {
    store,
    operatorName,
    periodLabel,
    branchLabel,
    cashierLabel,
    categoryLabel,
    taxFilterLabel,
    transactions,
    includeProfit,
    categorySummaryOverride,
    categoryRows,
  } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const subtitleParts = [`Periode: ${periodLabel}`];
  if (branchLabel && branchLabel !== 'Semua Cabang') {
    subtitleParts.push(`Cabang: ${branchLabel}`);
  }
  if (cashierLabel && cashierLabel !== 'Semua Kasir') {
    subtitleParts.push(`Kasir: ${cashierLabel}`);
  }
  if (categoryLabel && categoryLabel !== 'Semua Kategori') {
    subtitleParts.push(`Kategori: ${categoryLabel}`);
  }
  if (taxFilterLabel && taxFilterLabel !== 'Semua') {
    subtitleParts.push(`Pajak: ${taxFilterLabel}`);
  }

  const startY = addPdfHeader(
    doc,
    store,
    'LAPORAN PENJUALAN',
    subtitleParts.join('  |  '),
    operatorName
  );

  const completed = transactions.filter((t) => t.status === 'completed');
  const txCount = categorySummaryOverride ? categorySummaryOverride.txCount : completed.length;
  const totalRevenue = categorySummaryOverride
    ? categorySummaryOverride.totalRevenue
    : completed.reduce((s, t) => s + t.grandTotal, 0);
  const totalDiscount = categorySummaryOverride
    ? categorySummaryOverride.totalDiscount
    : completed.reduce((s, t) => s + t.discountAmount, 0);
  const totalTax = categorySummaryOverride
    ? categorySummaryOverride.totalTax
    : completed.reduce((s, t) => s + t.taxAmount, 0);
  const totalCost = categorySummaryOverride
    ? categorySummaryOverride.totalCost
    : completed.reduce((s, t) => s + t.totalCost, 0);
  const totalProfit = categorySummaryOverride
    ? categorySummaryOverride.totalProfit
    : completed.reduce((s, t) => s + t.grossProfit, 0);

  const summaryRows = [
    [
      'Transaksi Selesai',
      `${formatNumber(txCount)} transaksi`,
      categorySummaryOverride ? 'Total Qty Terjual' : 'Total Diskon / Hemat',
      categorySummaryOverride
        ? `${formatNumber(categorySummaryOverride.totalQty)} unit`
        : formatRupiah(totalDiscount),
    ],
    [
      categoryLabel && categoryLabel !== 'Semua Kategori'
        ? `Omzet (${categoryLabel})`
        : 'Total Omzet',
      formatRupiah(totalRevenue),
      'Total PPN',
      formatRupiah(totalTax),
    ],
    ...(includeProfit
      ? [
          [
            'Total Modal (HPP)',
            formatRupiah(totalCost),
            'Laba Kotor Otomatis',
            formatRupiah(totalProfit),
          ],
        ]
      : []),
  ];

  autoTable(doc, {
    startY,
    body: summaryRows,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 48 },
      1: { halign: 'right', cellWidth: 55 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 46 },
      3: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  const head = [
    [
      'No. Nota',
      'Waktu',
      'Status',
      'Pelanggan & Level',
      'Kasir',
      'Ringkasan Item',
      'Metode / Pajak',
      'Total',
      ...(includeProfit ? ['HPP', 'Laba Kotor'] : []),
    ],
  ];

  const body = categoryRows
    ? categoryRows.map((row) => [
        row.invoiceNumber,
        formatDateTime(row.createdAt),
        row.status === 'completed' ? 'Selesai' : 'Void',
        `${row.memberName} (${MEMBER_TIER_LABELS[row.memberTier]})`,
        row.cashierName,
        row.itemsSummary,
        `${PAYMENT_METHOD_LABELS[row.paymentMethod]} · ${row.taxLabel}`,
        formatRupiah(row.grandTotal),
        ...(includeProfit
          ? [
              row.status === 'voided' ? 'Rp 0' : formatRupiah(row.totalCost),
              row.status === 'voided' ? 'Rp 0' : formatRupiah(row.grossProfit),
            ]
          : []),
      ])
    : transactions.map((tx) => [
        tx.invoiceNumber,
        formatDateTime(tx.createdAt),
        tx.status === 'completed' ? 'Selesai' : 'Void',
        `${tx.memberName} (${MEMBER_TIER_LABELS[tx.memberTier]})`,
        tx.cashierName,
        tx.itemsSummary,
        `${PAYMENT_METHOD_LABELS[tx.paymentMethod]} · ${tx.taxAmount > 0 ? `PPN ${tx.taxRate}%` : 'Non PPN'}`,
        formatRupiah(tx.grandTotal),
        ...(includeProfit
          ? [
              tx.status === 'voided' ? 'Rp 0' : formatRupiah(tx.totalCost),
              tx.status === 'voided' ? 'Rp 0' : formatRupiah(tx.grossProfit),
            ]
          : []),
      ]);

  const lastY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 22;

  autoTable(doc, {
    startY: lastY + 6,
    head,
    body,
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 2.2, textColor: [30, 41, 59] },
    columnStyles: {
      7: { halign: 'right', fontStyle: 'bold' },
      ...(includeProfit
        ? { 8: { halign: 'right' }, 9: { halign: 'right', textColor: [4, 120, 87] } }
        : {}),
    },
    margin: { left: 14, right: 14 },
  });

  addPageFooters(doc);
  const slugBranch =
    branchLabel && branchLabel !== 'Semua Cabang'
      ? `-${branchLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`
      : '';
  const slugCat =
    categoryLabel && categoryLabel !== 'Semua Kategori'
      ? `-${categoryLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`
      : '';
  const slugCashier =
    cashierLabel && cashierLabel !== 'Semua Kasir'
      ? `-${cashierLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)}`
      : '';
  const filename = `laporan-penjualan${slugBranch}${slugCashier}${slugCat}-${new Date().toISOString().slice(0, 10)}.pdf`;
  openPdfPreview(doc, filename, `Laporan Penjualan — ${periodLabel}`);
}

export function exportInventoryReportPdf(params: {
  store: StoreConfig;
  operatorName: string;
  products: Product[];
  includeCost: boolean;
  scope?: 'all' | ProductType;
  categoryLabel?: string;
  branchId?: string;
  branchLabel?: string;
}) {
  const {
    store,
    operatorName,
    products,
    includeCost,
    scope = 'all',
    categoryLabel,
    branchId,
    branchLabel,
  } = params;
  const scopedProducts =
    scope === 'all' ? products : products.filter((p) => resolveProductType(p) === scope);
  const getQty = (p: Product) => (branchId ? getProductBranchStock(p, branchId) : p.stock);

  const reportTitle =
    scope === 'book'
      ? 'LAPORAN DATA BUKU & MULTI-HARGA'
      : scope === 'atk'
        ? 'LAPORAN DATA ATK & KATEGORI LAIN'
        : 'LAPORAN STOK & MULTI-HARGA';

  const subtitleParts = [`Total SKU: ${scopedProducts.length}`];
  if (branchLabel) {
    subtitleParts.push(`Cabang: ${branchLabel}`);
  }
  if (categoryLabel && categoryLabel !== 'Semua Kategori') {
    subtitleParts.push(`Kategori: ${categoryLabel}`);
  }

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const startY = addPdfHeader(
    doc,
    store,
    reportTitle,
    subtitleParts.join('  |  '),
    operatorName
  );

  const totalAsset = scopedProducts.reduce((s, p) => s + getQty(p) * p.costPrice, 0);
  const totalQty = scopedProducts.reduce((s, p) => s + getQty(p), 0);
  const lowCount = scopedProducts.filter((p) => {
    const qty = getQty(p);
    return qty > 0 && qty <= p.minStock;
  }).length;
  const outCount = scopedProducts.filter((p) => getQty(p) <= 0).length;

  autoTable(doc, {
    startY,
    body: [
      [
        scope === 'book' ? 'Total Judul Buku' : scope === 'atk' ? 'Total Item ATK' : 'Total SKU',
        `${formatNumber(scopedProducts.length)} SKU (${formatNumber(totalQty)} unit)`,
        'Stok Menipis / Habis',
        `${lowCount} menipis / ${outCount} habis`,
        ...(includeCost ? ['Total Nilai Aset (HPP)', formatRupiah(totalAsset)] : []),
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    margin: { left: 14, right: 14 },
  });

  const lastY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 14;

  if (scope === 'book') {
    autoTable(doc, {
      startY: lastY + 5,
      head: [
        [
          'SKU / ISBN',
          'Judul Buku',
          'Pengarang',
          'Penerbit',
          'Kategori',
          'Rak',
          'Stok',
          ...(includeCost ? ['HPP'] : []),
          'Eceran',
          'Member',
          'Instansi',
          'Grosir',
        ],
      ],
      body: scopedProducts.map((p) => [
        p.barcode ? `${p.sku}\n${p.barcode}` : p.sku,
        p.name,
        p.authorVariant || '-',
        p.publisherBrand || p.distributorName || '-',
        p.category,
        p.shelfLocation || '-',
        `${formatNumber(getQty(p))} ${p.unit}`,
        ...(includeCost ? [formatRupiah(p.costPrice)] : []),
        formatRupiah(p.priceRetail),
        formatRupiah(p.priceMember),
        formatRupiah(p.priceGold),
        `${formatRupiah(p.priceWholesale)} (>=${p.wholesaleMinQty})`,
      ]),
      theme: 'striped',
      headStyles: { fillColor: [15, 23, 42], fontSize: 7.3 },
      styles: { fontSize: 7, cellPadding: 1.8 },
      columnStyles: {
        6: { halign: 'right', fontStyle: 'bold' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right' },
        10: { halign: 'right' },
        11: { halign: 'right' },
      },
      margin: { left: 14, right: 14 },
    });
  } else if (scope === 'atk') {
    autoTable(doc, {
      startY: lastY + 5,
      head: [
        [
          'SKU / Barcode',
          'Nama Barang ATK',
          'Merek / Varian',
          'Kategori',
          'Kemasan',
          'Rak',
          'Stok',
          ...(includeCost ? ['HPP'] : []),
          'Eceran',
          'Member',
          'Instansi',
          'Grosir',
        ],
      ],
      body: scopedProducts.map((p) => [
        p.barcode ? `${p.sku}\n${p.barcode}` : p.sku,
        p.name,
        [p.publisherBrand, p.authorVariant].filter(Boolean).join(' · ') || '-',
        p.category,
        p.packUnit && (p.packConversion || 1) > 1
          ? `1 ${p.packUnit} = ${p.packConversion} ${p.unit}`
          : p.unit,
        p.shelfLocation || '-',
        `${formatNumber(getQty(p))} ${p.unit}`,
        ...(includeCost ? [formatRupiah(p.costPrice)] : []),
        formatRupiah(p.priceRetail),
        formatRupiah(p.priceMember),
        formatRupiah(p.priceGold),
        `${formatRupiah(p.priceWholesale)} (>=${p.wholesaleMinQty})`,
      ]),
      theme: 'striped',
      headStyles: { fillColor: [15, 23, 42], fontSize: 7.3 },
      styles: { fontSize: 7, cellPadding: 1.8 },
      columnStyles: {
        6: { halign: 'right', fontStyle: 'bold' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right' },
        10: { halign: 'right' },
        11: { halign: 'right' },
      },
      margin: { left: 14, right: 14 },
    });
  } else {
    autoTable(doc, {
      startY: lastY + 5,
      head: [
        [
          'SKU',
          'Tipe',
          'Judul / Nama Barang',
          'Kategori',
          'Rak',
          'Penerbit / Merek',
          'Stok',
          ...(includeCost ? ['HPP'] : []),
          'Eceran',
          'Member',
          'Instansi',
          'Grosir',
        ],
      ],
      body: scopedProducts.map((p) => [
        p.sku,
        resolveProductType(p) === 'book' ? 'Buku' : 'ATK',
        p.name,
        p.category,
        p.shelfLocation || '-',
        p.publisherBrand || p.distributorName || '-',
        `${formatNumber(getQty(p))} ${p.unit}`,
        ...(includeCost ? [formatRupiah(p.costPrice)] : []),
        formatRupiah(p.priceRetail),
        formatRupiah(p.priceMember),
        formatRupiah(p.priceGold),
        `${formatRupiah(p.priceWholesale)} (>=${p.wholesaleMinQty})`,
      ]),
      theme: 'striped',
      headStyles: { fillColor: [15, 23, 42], fontSize: 7.3 },
      styles: { fontSize: 7, cellPadding: 1.8 },
      columnStyles: {
        6: { halign: 'right', fontStyle: 'bold' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right' },
        10: { halign: 'right' },
        11: { halign: 'right' },
      },
      margin: { left: 14, right: 14 },
    });
  }

  addPageFooters(doc);
  const filePrefix =
    scope === 'book'
      ? 'laporan-data-buku'
      : scope === 'atk'
        ? 'laporan-data-atk'
        : 'laporan-stok-produk';
  const branchSlug =
    branchId && branchLabel
      ? `-${branchLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`
      : '';
  const filename = `${filePrefix}${branchSlug}-${new Date().toISOString().slice(0, 10)}.pdf`;
  openPdfPreview(doc, filename, reportTitle);
}

export function exportStockLogsPdf(params: {
  store: StoreConfig;
  operatorName: string;
  logs: StockLogRecord[];
}) {
  const { store, operatorName, logs } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = addPdfHeader(
    doc,
    store,
    'LAPORAN MUTASI STOK',
    `Total Catatan: ${logs.length}`,
    operatorName
  );

  autoTable(doc, {
    startY,
    head: [['Waktu', 'Produk', 'Jenis', 'Perubahan', 'Stok Akhir', 'Keterangan', 'Pelaksana']],
    body: logs.map((l) => [
      formatDateTime(l.createdAt),
      l.productName,
      STOCK_LOG_LABELS[l.type],
      l.quantityChange > 0 ? `+${l.quantityChange}` : String(l.quantityChange),
      `${l.stockBefore} -> ${l.stockAfter}`,
      l.reason,
      l.branchName ? `${l.actorName} (${l.branchName})` : l.actorName,
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 2 },
    columnStyles: { 3: { halign: 'right', fontStyle: 'bold' }, 4: { halign: 'right' } },
    margin: { left: 14, right: 14 },
  });

  addPageFooters(doc);
  openPdfPreview(
    doc,
    `laporan-mutasi-stok-${new Date().toISOString().slice(0, 10)}.pdf`,
    'Laporan Mutasi Stok'
  );
}

export function exportProductStockCardPdf(params: {
  store: StoreConfig;
  operatorName: string;
  product: Product;
  branchLabel: string;
  currentStock: number;
  logs: StockLogRecord[];
}) {
  const { store, operatorName, product, branchLabel, currentStock, logs } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  const totalIn = logs
    .filter((l) => l.quantityChange > 0)
    .reduce((sum, l) => sum + l.quantityChange, 0);
  const totalOut = logs
    .filter((l) => l.quantityChange < 0)
    .reduce((sum, l) => sum + Math.abs(l.quantityChange), 0);

  const startY = addPdfHeader(
    doc,
    store,
    `KARTU MUTASI BARANG — ${product.name}`,
    `SKU: ${product.sku}${product.barcode ? ` · Barcode/ISBN: ${product.barcode}` : ''} · Cabang: ${branchLabel} · Stok Saat Ini: ${formatNumber(currentStock)} ${product.unit} · Masuk: +${formatNumber(totalIn)} · Keluar: -${formatNumber(totalOut)}`,
    operatorName
  );

  autoTable(doc, {
    startY,
    head: [
      [
        'Waktu',
        'Cabang',
        'Jenis Mutasi',
        'No. Ref',
        'Stok Awal',
        'Masuk',
        'Keluar',
        'Stok Akhir',
        'Keterangan & Pelaksana',
      ],
    ],
    body: logs.map((l) => [
      formatDateTime(l.createdAt),
      l.branchName || branchLabel,
      STOCK_LOG_LABELS[l.type] || l.type,
      l.referenceId || '-',
      formatNumber(l.stockBefore),
      l.quantityChange > 0 ? `+${formatNumber(l.quantityChange)}` : '-',
      l.quantityChange < 0 ? `-${formatNumber(Math.abs(l.quantityChange))}` : '-',
      formatNumber(l.stockAfter),
      `${l.reason || '-'} (${l.actorName})`,
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 2 },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold', textColor: [4, 120, 87] },
      6: { halign: 'right', fontStyle: 'bold', textColor: [190, 18, 60] },
      7: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  addPageFooters(doc);
  const safeSku = (product.sku || product.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  openPdfPreview(
    doc,
    `kartu-mutasi-${safeSku}-${new Date().toISOString().slice(0, 10)}.pdf`,
    `Kartu Mutasi — ${product.name}`
  );
}

export function exportMembersReportPdf(params: {
  store: StoreConfig;
  operatorName: string;
  members: Member[];
}) {
  const { store, operatorName, members } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = addPdfHeader(
    doc,
    store,
    'LAPORAN MEMBER & LOYALITAS',
    `Total Member: ${members.length}`,
    operatorName
  );

  autoTable(doc, {
    startY,
    head: [['Kode', 'Nama Member', 'Level', 'Telepon', 'Poin', 'Transaksi', 'Total Belanja']],
    body: members.map((m) => [
      m.memberCode,
      m.name,
      MEMBER_TIER_LABELS[m.tier],
      m.phone || '-',
      formatNumber(m.points),
      `${formatNumber(m.transactionCount)}x`,
      formatRupiah(m.totalSpent),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2.2 },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  addPageFooters(doc);
  openPdfPreview(
    doc,
    `laporan-member-${new Date().toISOString().slice(0, 10)}.pdf`,
    'Laporan Member & Loyalitas'
  );
}

export function exportDistributorsReportPdf(params: {
  store: StoreConfig;
  operatorName: string;
  distributors: Distributor[];
  purchases: DistributorPurchase[];
}) {
  const { store, operatorName, distributors, purchases } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = addPdfHeader(
    doc,
    store,
    'LAPORAN DISTRIBUTOR & PEMBELIAN',
    `${distributors.length} Distributor · ${purchases.length} Faktur`,
    operatorName
  );

  autoTable(doc, {
    startY,
    head: [['Kode', 'Nama Distributor', 'PIC', 'Telepon', 'Kategori Suplai', 'Termin']],
    body: distributors.map((d) => [
      d.code,
      d.name,
      d.contactPerson || '-',
      d.phone || '-',
      d.supplyCategory || '-',
      d.paymentTerms || '-',
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2.2 },
    margin: { left: 14, right: 14 },
  });

  if (purchases.length > 0) {
    const lastY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 30;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Riwayat Pembelian Stok dari Distributor', 14, lastY + 10);

    autoTable(doc, {
      startY: lastY + 13,
      head: [['No. Faktur', 'Tanggal', 'Distributor', 'Item', 'Total Pembelian', 'Dicatat Oleh']],
      body: purchases.map((po) => [
        po.invoiceNumber,
        formatDateTime(po.createdAt),
        po.distributorName,
        po.items.map((i) => `${i.productName} (${i.qty})`).join(', '),
        formatRupiah(po.totalAmount),
        po.actorName,
      ]),
      theme: 'striped',
      headStyles: { fillColor: [4, 120, 87], fontSize: 8 },
      styles: { fontSize: 7.5, cellPadding: 2 },
      columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
  }

  addPageFooters(doc);
  openPdfPreview(
    doc,
    `laporan-distributor-${new Date().toISOString().slice(0, 10)}.pdf`,
    'Laporan Distributor & Pembelian'
  );
}

export function exportPurchaseInvoicePdf(params: {
  store: StoreConfig;
  operatorName: string;
  purchase: DistributorPurchase;
}) {
  const { store, operatorName, purchase } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = addPdfHeader(
    doc,
    store,
    'FAKTUR PEMBELIAN STOK',
    `No: ${purchase.invoiceNumber}${purchase.branchName ? `  |  Cabang: ${purchase.branchName}` : ''}`,
    operatorName
  );

  const methodLabel =
    purchase.paymentMethod === 'credit'
      ? 'Tempo / Hutang Dagang'
      : purchase.paymentMethod === 'transfer'
        ? 'Transfer Bank'
        : 'Tunai / COD';
  const statusLabel = purchase.paymentStatus === 'unpaid' ? 'BELUM LUNAS (TEMPO)' : 'LUNAS';

  autoTable(doc, {
    startY,
    body: [
      ['Distributor', purchase.distributorName, 'Tanggal Masuk', formatDateTime(purchase.createdAt)],
      ['Metode Bayar', methodLabel, 'Status Pembayaran', statusLabel],
      [
        'Jatuh Tempo',
        purchase.dueDate || '-',
        'Petugas Penerima',
        purchase.actorName,
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 32 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 34 },
    },
    margin: { left: 14, right: 14 },
  });

  const afterMetaY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 24;

  autoTable(doc, {
    startY: afterMetaY + 5,
    head: [['No', 'SKU', 'Nama Barang', 'Qty Masuk', 'Harga Beli (HPP)', 'Subtotal']],
    body: purchase.items.map((item, idx) => [
      String(idx + 1),
      item.sku,
      item.productName,
      `${formatNumber(item.qty)} ${item.unit || 'pcs'}`,
      formatRupiah(item.unitCost),
      formatRupiah(item.lineTotal),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2.4 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  const afterItemsY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || afterMetaY + 30;

  const subtotalVal = purchase.subtotal ?? purchase.totalAmount;
  const discountVal = purchase.discountAmount ?? 0;

  autoTable(doc, {
    startY: afterItemsY + 4,
    body: [
      ['Subtotal Pembelian', formatRupiah(subtotalVal)],
      ...(discountVal > 0 ? [['Diskon Faktur', `-${formatRupiah(discountVal)}`]] : []),
      ['TOTAL PEMBELIAN', formatRupiah(purchase.totalAmount)],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252] },
      1: { halign: 'right', fontStyle: 'bold', cellWidth: 48 },
    },
    margin: { left: 105, right: 14 },
  });

  if (purchase.notes) {
    const noteY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || afterItemsY + 22;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Catatan: ${purchase.notes}`, 14, noteY + 8);
  }

  addPageFooters(doc);
  openPdfPreview(
    doc,
    `faktur-pembelian-${purchase.invoiceNumber}.pdf`,
    `Faktur Pembelian ${purchase.invoiceNumber}`
  );
}

export function exportStockOpnamePdf(params: {
  store: StoreConfig;
  operatorName: string;
  opname: StockOpnameRecord;
  includeCost: boolean;
}) {
  const { store, operatorName, opname, includeCost } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const startY = addPdfHeader(
    doc,
    store,
    'BERITA ACARA STOK OPNAME',
    `No: ${opname.opnameNumber}${opname.branchName ? `  |  Cabang: ${opname.branchName}` : ''}`,
    operatorName
  );

  autoTable(doc, {
    startY,
    body: [
      [
        'Tanggal Opname',
        formatDateTime(opname.createdAt),
        'Lokasi / Gudang',
        opname.location || 'Toko Utama',
        'Petugas',
        opname.actorName,
      ],
      [
        'Item Dicek',
        `${formatNumber(opname.totalChecked)} SKU`,
        'Sesuai / Lebih / Kurang',
        `${opname.matchedCount} sesuai · ${opname.surplusCount} lebih · ${opname.shortageCount} kurang`,
        includeCost ? 'Nilai Selisih (HPP)' : 'Total Selisih Qty',
        includeCost
          ? formatRupiah(opname.totalDiffValue)
          : `${opname.totalDiffQty > 0 ? '+' : ''}${formatNumber(opname.totalDiffQty)}`,
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 8.2, cellPadding: 2.3, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252] },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252] },
      4: { fontStyle: 'bold', fillColor: [248, 250, 252] },
    },
    margin: { left: 14, right: 14 },
  });

  const lastY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 20;

  autoTable(doc, {
    startY: lastY + 5,
    head: [
      [
        'SKU',
        'Nama Barang',
        'Kategori',
        'Satuan',
        'Stok Sistem',
        'Stok Fisik',
        'Selisih',
        ...(includeCost ? ['HPP', 'Nilai Selisih'] : []),
        'Keterangan',
      ],
    ],
    body: opname.items.map((item) => [
      item.sku,
      item.productName,
      item.category,
      item.unit,
      formatNumber(item.systemStock),
      formatNumber(item.physicalStock),
      item.diffQty > 0 ? `+${item.diffQty}` : String(item.diffQty),
      ...(includeCost ? [formatRupiah(item.costPrice), formatRupiah(item.diffValue)] : []),
      item.note || (item.diffQty === 0 ? 'Sesuai' : item.diffQty > 0 ? 'Lebih' : 'Kurang'),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 2.1 },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right', fontStyle: 'bold' },
      ...(includeCost ? { 7: { halign: 'right' }, 8: { halign: 'right', fontStyle: 'bold' } } : {}),
    },
    margin: { left: 14, right: 14 },
  });

  addPageFooters(doc);
  openPdfPreview(
    doc,
    `stok-opname-${opname.opnameNumber}.pdf`,
    `Berita Acara Stok Opname ${opname.opnameNumber}`
  );
}

export function exportReceiptPdf(store: StoreConfig, transaction: TransactionRecord) {
  const widthMm = store.receipt.paperWidth === '80mm' ? 80 : 58;
  const estimatedHeight = Math.max(125, 88 + transaction.items.length * 11);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [widthMm, estimatedHeight],
  });

  const center = widthMm / 2;
  const margin = 4;
  const rightX = widthMm - margin;
  let y = 7;

  doc.setFont('courier', 'bold');
  doc.setFontSize(10);
  doc.text(store.name, center, y, { align: 'center' });
  y += 4;

  if (transaction.branchName) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(8);
    doc.text(transaction.branchName, center, y, { align: 'center' });
    y += 3.5;
  }

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  if (store.receipt.headerSubtitle) {
    doc.text(store.receipt.headerSubtitle, center, y, { align: 'center' });
    y += 3.5;
  }
  const receiptAddress = transaction.branchAddress || store.address;
  if (receiptAddress) {
    const addrLines = doc.splitTextToSize(receiptAddress, widthMm - margin * 2);
    doc.text(addrLines, center, y, { align: 'center' });
    y += addrLines.length * 3.2;
  }
  const receiptPhone = transaction.branchPhone || store.phone;
  if (receiptPhone) {
    doc.text(`Telp: ${receiptPhone}`, center, y, { align: 'center' });
    y += 3.5;
  }

  doc.line(margin, y, rightX, y);
  y += 4;

  const kv = (k: string, v: string, bold = false) => {
    doc.setFont('courier', bold ? 'bold' : 'normal');
    doc.text(k, margin, y);
    doc.text(v, rightX, y, { align: 'right' });
    y += 3.6;
  };

  kv('Nota', transaction.invoiceNumber);
  if (transaction.branchName) kv('Cabang', transaction.branchName);
  kv('Waktu', formatDateTime(transaction.createdAt));
  if (store.receipt.showCashier) kv('Kasir', transaction.cashierName);
  if (store.receipt.showMember) {
    kv('Plg', `${transaction.memberName} (${MEMBER_TIER_LABELS[transaction.memberTier]})`);
  }

  doc.line(margin, y - 1, rightX, y - 1);
  y += 3;

  for (const item of transaction.items) {
    doc.setFont('courier', 'bold');
    const nameLines = doc.splitTextToSize(item.productName, widthMm - margin * 2);
    doc.text(nameLines, margin, y);
    y += nameLines.length * 3.3;

    doc.setFont('courier', 'normal');
    const qtyText = `${item.qty} ${item.unit} x ${formatRupiah(item.unitPrice)}`;
    doc.text(qtyText, margin, y);
    doc.text(formatRupiah(item.lineTotal), rightX, y, { align: 'right' });
    y += 3.4;

    if (store.receipt.showPriceTier && item.appliedTier !== 'retail') {
      doc.text(`[${APPLIED_TIER_LABELS[item.appliedTier]}]`, margin, y);
      y += 3.2;
    }
  }

  doc.line(margin, y - 1, rightX, y - 1);
  y += 3;

  kv(`Subtotal (${transaction.itemCount})`, formatRupiah(transaction.subtotal));
  if (store.receipt.showSavings && transaction.discountAmount > 0) {
    kv('Diskon', `-${formatRupiah(transaction.discountAmount)}`);
  }
  if (store.receipt.showTax) {
    kv(
      transaction.taxAmount > 0 ? `PPN (${transaction.taxRate}%)` : 'Pajak (Non PPN)',
      transaction.taxAmount > 0 ? formatRupiah(transaction.taxAmount) : 'Rp 0'
    );
  }
  kv('TOTAL', formatRupiah(transaction.grandTotal), true);
  kv('Bayar', PAYMENT_METHOD_LABELS[transaction.paymentMethod]);
  kv('Tunai/Diterima', formatRupiah(transaction.amountPaid));
  kv('Kembali', formatRupiah(transaction.changeAmount));

  y += 2;
  doc.line(margin, y - 1, rightX, y - 1);
  y += 3.5;

  doc.setFont('courier', 'normal');
  doc.setFontSize(7);
  if (store.receipt.promoMessage) {
    const promoLines = doc.splitTextToSize(store.receipt.promoMessage, widthMm - margin * 2);
    doc.text(promoLines, center, y, { align: 'center' });
    y += promoLines.length * 3.2;
  }
  if (store.receipt.footerMessage) {
    const footerLines = doc.splitTextToSize(store.receipt.footerMessage, widthMm - margin * 2);
    doc.text(footerLines, center, y, { align: 'center' });
  }

  openPdfPreview(
    doc,
    `nota-${transaction.invoiceNumber}.pdf`,
    `Nota Transaksi ${transaction.invoiceNumber}`,
    {
      customPrintHandler: () => printReceiptWeb(store, transaction),
    }
  );
}

export function exportLargeInvoicePdf(
  store: StoreConfig,
  transaction: TransactionRecord,
  paperFormat: 'a4' | 'a5' = 'a4'
) {
  const isA5 = paperFormat === 'a5';
  const doc = new jsPDF({
    orientation: isA5 ? 'landscape' : 'portrait',
    unit: 'mm',
    format: isA5 ? 'a5' : 'a4',
  });

  const cfg = store.receipt;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = isA5 ? 11 : 14;
  let y = isA5 ? 12 : 15;

  // Left: Store Identity (Kop Toko)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 13 : 15);
  doc.setTextColor(15, 23, 42);
  doc.text(store.name || 'TOKO', marginX, y);

  let leftY = y + (isA5 ? 4.5 : 5.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 8 : 9);
  doc.setTextColor(71, 85, 105);

  if (transaction.branchName) {
    doc.setFont('helvetica', 'bold');
    doc.text(transaction.branchName, marginX, leftY);
    doc.setFont('helvetica', 'normal');
    leftY += isA5 ? 3.8 : 4.4;
  }
  if (cfg.headerSubtitle) {
    doc.text(cfg.headerSubtitle, marginX, leftY);
    leftY += isA5 ? 3.8 : 4.4;
  }
  const addr = transaction.branchAddress || store.address;
  if (addr) {
    const addrLines = doc.splitTextToSize(addr, pageWidth * 0.5);
    doc.text(addrLines, marginX, leftY);
    leftY += addrLines.length * (isA5 ? 3.6 : 4.2);
  }
  const phone = transaction.branchPhone || store.phone;
  if (phone) {
    doc.text(`Telp: ${phone}`, marginX, leftY);
    leftY += isA5 ? 3.8 : 4.4;
  }

  // Right: Document Title & Metadata
  const docTitle =
    transaction.status === 'voided'
      ? 'NOTA PENJUALAN (DIBATALKAN / VOID)'
      : transaction.paymentMethod === 'credit'
        ? 'FAKTUR PENJUALAN (TEMPO)'
        : 'NOTA PENJUALAN';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 11.5 : 13);
  if (transaction.status === 'voided') {
    doc.setTextColor(185, 28, 28);
  } else {
    doc.setTextColor(15, 118, 110);
  }
  doc.text(docTitle, pageWidth - marginX, y, { align: 'right' });

  let rightY = y + (isA5 ? 4.8 : 5.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 8 : 9);
  doc.setTextColor(30, 41, 59);
  doc.text(`No. Nota : ${transaction.invoiceNumber}`, pageWidth - marginX, rightY, {
    align: 'right',
  });
  rightY += isA5 ? 4 : 4.6;
  doc.text(`Tanggal  : ${formatDateTime(transaction.createdAt)}`, pageWidth - marginX, rightY, {
    align: 'right',
  });
  if (cfg.showCashier) {
    rightY += isA5 ? 4 : 4.6;
    doc.text(`Kasir    : ${transaction.cashierName}`, pageWidth - marginX, rightY, {
      align: 'right',
    });
  }
  rightY += isA5 ? 4 : 4.6;
  doc.text(
    `Bayar    : ${PAYMENT_METHOD_LABELS[transaction.paymentMethod]}`,
    pageWidth - marginX,
    rightY,
    { align: 'right' }
  );

  y = Math.max(leftY, rightY + 3) + 2;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.45);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += isA5 ? 4.5 : 5.5;

  // Customer / Recipient Bar
  doc.setFontSize(isA5 ? 8.2 : 9);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text('Kepada Yth:', marginX, y);
  doc.setFont('helvetica', 'normal');
  const customerLabel = `${transaction.memberName || 'Pelanggan Umum'} (${MEMBER_TIER_LABELS[transaction.memberTier]})`;
  doc.text(customerLabel, marginX + (isA5 ? 21 : 23), y);

  if (transaction.paymentMethod === 'credit' && transaction.dueDate) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(180, 83, 9);
    doc.text(`Jatuh Tempo: ${transaction.dueDate}`, pageWidth - marginX, y, { align: 'right' });
    doc.setTextColor(15, 23, 42);
  }

  y += isA5 ? 3.5 : 4.5;

  // Items Table
  const headCols = cfg.showSku
    ? [['No', 'SKU / Kode', 'Nama Barang', 'Qty', 'Satuan', 'Harga (Rp)', 'Jumlah (Rp)']]
    : [['No', 'Nama Barang', 'Qty', 'Satuan', 'Harga (Rp)', 'Jumlah (Rp)']];

  const bodyRows = transaction.items.map((item, idx) => {
    const tierSuffix =
      cfg.showPriceTier && item.appliedTier !== 'retail'
        ? ` [${APPLIED_TIER_LABELS[item.appliedTier]}]`
        : '';
    if (cfg.showSku) {
      return [
        String(idx + 1),
        item.sku || '-',
        `${item.productName}${tierSuffix}`,
        formatNumber(item.qty),
        (item.unit || 'PCS').toUpperCase(),
        formatNumber(item.unitPrice),
        formatNumber(item.lineTotal),
      ];
    }
    return [
      String(idx + 1),
      `${item.productName}${tierSuffix}`,
      formatNumber(item.qty),
      (item.unit || 'PCS').toUpperCase(),
      formatNumber(item.unitPrice),
      formatNumber(item.lineTotal),
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: headCols,
    body: bodyRows,
    theme: 'grid',
    styles: {
      fontSize: isA5 ? 7.8 : 8.8,
      cellPadding: isA5 ? 1.8 : 2.4,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: cfg.showSku
      ? {
          0: { halign: 'center', cellWidth: isA5 ? 9 : 10 },
          1: { cellWidth: isA5 ? 24 : 26, font: 'courier' },
          3: { halign: 'center', cellWidth: isA5 ? 14 : 15 },
          4: { halign: 'center', cellWidth: isA5 ? 16 : 18 },
          5: { halign: 'right', cellWidth: isA5 ? 25 : 28 },
          6: { halign: 'right', cellWidth: isA5 ? 28 : 30, fontStyle: 'bold' },
        }
      : {
          0: { halign: 'center', cellWidth: isA5 ? 9 : 10 },
          2: { halign: 'center', cellWidth: isA5 ? 15 : 16 },
          3: { halign: 'center', cellWidth: isA5 ? 18 : 20 },
          4: { halign: 'right', cellWidth: isA5 ? 27 : 30 },
          5: { halign: 'right', cellWidth: isA5 ? 30 : 32, fontStyle: 'bold' },
        },
  });

  const tableEndY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 35;
  let bottomY = tableEndY + (isA5 ? 4 : 6);

  // Check if we need a page break before summary + signatures
  if (bottomY > pageHeight - (isA5 ? 42 : 55)) {
    doc.addPage();
    bottomY = isA5 ? 14 : 18;
  }

  // Left: Terbilang + Notes
  const leftBoxWidth = pageWidth - marginX * 2 - (isA5 ? 76 : 84);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  const terbilangText = `Terbilang: ${terbilangRupiah(transaction.grandTotal)}`;
  const terbilangLines = doc.splitTextToSize(terbilangText, leftBoxWidth - 6);
  const boxHeight = Math.max(isA5 ? 10 : 12, terbilangLines.length * (isA5 ? 3.8 : 4.5) + 4);
  doc.roundedRect(marginX, bottomY, leftBoxWidth, boxHeight, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(isA5 ? 7.8 : 8.6);
  doc.setTextColor(30, 41, 59);
  doc.text(terbilangLines, marginX + 3, bottomY + (isA5 ? 4.2 : 5));

  let noteCursorY = bottomY + boxHeight + (isA5 ? 3.5 : 4.5);
  if (transaction.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA5 ? 7.6 : 8.3);
    doc.setTextColor(71, 85, 105);
    const noteLines = doc.splitTextToSize(`Catatan: ${transaction.notes}`, leftBoxWidth);
    doc.text(noteLines, marginX, noteCursorY);
    noteCursorY += noteLines.length * (isA5 ? 3.5 : 4.1) + 2;
  }

  // Right: Financial Summary Table
  const summaryRows: Array<[string, string]> = [
    [`Subtotal (${transaction.itemCount} item)`, formatRupiah(transaction.subtotal)],
  ];
  if (transaction.bundleDiscount && transaction.bundleDiscount > 0) {
    summaryRows.push(['Potongan Bundling', `-${formatRupiah(transaction.bundleDiscount)}`]);
  }
  if (cfg.showSavings && transaction.discountAmount > 0) {
    summaryRows.push(['Diskon / Hemat', `-${formatRupiah(transaction.discountAmount)}`]);
  }
  if (cfg.showTax) {
    summaryRows.push([
      transaction.taxAmount > 0 ? `PPN (${transaction.taxRate}%)` : 'Pajak (Non PPN)',
      transaction.taxAmount > 0 ? formatRupiah(transaction.taxAmount) : 'Rp 0',
    ]);
  }
  summaryRows.push(['TOTAL BAYAR', formatRupiah(transaction.grandTotal)]);
  summaryRows.push([
    transaction.paymentMethod === 'credit' ? 'Uang Muka / DP' : 'Dibayar',
    formatRupiah(transaction.amountPaid),
  ]);
  if (transaction.paymentMethod === 'credit') {
    const remaining =
      typeof transaction.remainingBalance === 'number'
        ? Math.max(0, transaction.remainingBalance)
        : Math.max(0, transaction.grandTotal - transaction.amountPaid);
    summaryRows.push(['Sisa Piutang', formatRupiah(remaining)]);
  } else {
    summaryRows.push(['Kembalian', formatRupiah(transaction.changeAmount)]);
  }

  const totalIdx = summaryRows.findIndex((r) => r[0] === 'TOTAL BAYAR');

  autoTable(doc, {
    startY: bottomY,
    margin: { left: marginX + leftBoxWidth + 4, right: marginX },
    body: summaryRows,
    theme: 'plain',
    styles: {
      fontSize: isA5 ? 8 : 9,
      cellPadding: isA5 ? 1.2 : 1.6,
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: { halign: 'left' },
      1: { halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.row.index === totalIdx) {
        data.cell.styles.fillColor = [240, 253, 250];
        data.cell.styles.textColor = [15, 118, 110];
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = isA5 ? 9 : 10.2;
      }
    },
  });

  const sumEndY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || bottomY + 25;
  let sigTopY = Math.max(noteCursorY, sumEndY) + (isA5 ? 5 : 9);

  if (sigTopY > pageHeight - (isA5 ? 24 : 30)) {
    doc.addPage();
    sigTopY = isA5 ? 16 : 22;
  }

  // Signatures
  const leftSigX = marginX + 28;
  const rightSigX = pageWidth - marginX - 30;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 8 : 9);
  doc.setTextColor(51, 65, 85);
  doc.text('Penerima / Pembeli,', leftSigX, sigTopY, { align: 'center' });
  doc.text('Hormat Kami,', rightSigX, sigTopY, { align: 'center' });

  const sigLineY = sigTopY + (isA5 ? 14 : 18);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(
    transaction.memberName && transaction.memberName !== 'Pembeli Umum'
      ? transaction.memberName
      : '( ............................ )',
    leftSigX,
    sigLineY,
    { align: 'center' }
  );
  doc.text(transaction.cashierName || store.name, rightSigX, sigLineY, { align: 'center' });

  // Footer message
  const footerParts = [cfg.promoMessage, cfg.footerMessage].filter(Boolean);
  if (footerParts.length > 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(isA5 ? 7 : 7.8);
    doc.setTextColor(100, 116, 139);
    doc.text(footerParts.join('  •  '), pageWidth / 2, pageHeight - (isA5 ? 6 : 8), {
      align: 'center',
    });
  }

  const labelPaper = isA5 ? 'A5' : 'A4';
  openPdfPreview(
    doc,
    `nota-besar-${labelPaper.toLowerCase()}-${transaction.invoiceNumber}.pdf`,
    `Nota Besar (${labelPaper}) — ${transaction.invoiceNumber}`
  );
}

export function exportShiftReportPdf(params: {
  store: StoreConfig;
  operatorName: string;
  shift: CashierShiftRecord;
  transactions?: TransactionRecord[];
  cashMovements?: CashMovementRecord[];
}) {
  const { store, operatorName, shift, transactions = [], cashMovements = [] } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = addPdfHeader(
    doc,
    store,
    shift.status === 'closed'
      ? 'LAPORAN TUTUP KASIR & PENJUALAN SHIFT'
      : 'LAPORAN PENJUALAN & LACI KAS SHIFT (BERJALAN)',
    `No Shift: ${shift.shiftNumber}  |  Cabang: ${shift.branchName}  |  Kasir: ${shift.cashierName}`,
    operatorName
  );

  const drawerIn = shift.drawerCashInTotal || 0;
  const drawerOut = shift.drawerExpenseTotal || 0;
  const nonDrawerOut = shift.nonDrawerExpenseTotal || 0;
  const qris = shift.qrisSalesTotal || 0;
  const transfer = shift.transferSalesTotal || 0;
  const card = shift.cardSalesTotal || 0;
  const credit = shift.creditSalesTotal || 0;
  const gross =
    shift.grossSalesTotal ?? shift.cashSalesTotal + shift.nonCashSalesTotal + credit;
  const discount = shift.discountTotal || 0;
  const tax = shift.taxTotal || 0;

  autoTable(doc, {
    startY,
    body: [
      ['Kasir', shift.cashierName, 'Status Shift', shift.status === 'closed' ? 'SELESAI / DITUTUP' : 'AKTIF'],
      ['Waktu Buka', formatDateTime(shift.openedAt), 'Waktu Tutup', shift.closedAt ? formatDateTime(shift.closedAt) : 'Masih Berjalan'],
      ['Total Nota Penjualan', `${formatNumber(shift.transactionCount)} transaksi`, 'Total Omzet Shift', formatRupiah(gross)],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 36 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 36 },
    },
    margin: { left: 14, right: 14 },
  });

  const afterMetaY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 26;

  const varianceLabel =
    shift.variance === null
      ? 'Belum ditutup'
      : shift.variance === 0
        ? 'Rp 0 (Sesuai / Pas)'
        : shift.variance > 0
          ? `+${formatRupiah(shift.variance)} (Lebih)`
          : `-${formatRupiah(Math.abs(shift.variance))} (Kurang)`;

  // 1. Rekap Laci Kas & Penjualan
  autoTable(doc, {
    startY: afterMetaY + 5,
    head: [['Rekap Laci Kas Fisik & Rincian Penjualan Kasir', 'Nominal']],
    body: [
      ['Modal Awal Laci Kas', formatRupiah(shift.openingCash)],
      ['(+) Penjualan Tunai (Cash)', `+${formatRupiah(shift.cashSalesTotal)}`],
      ['(+) Pelunasan / DP Piutang Tunai', `+${formatRupiah(shift.receivableCashTotal)}`],
      ['(+) Kas Masuk / Tambah Modal ke Laci', `+${formatRupiah(drawerIn)}`],
      ['(-) Pengeluaran Diambil dari Kas Laci', `-${formatRupiah(drawerOut)}`],
      ['(-) Pengembalian Retur Tunai', `-${formatRupiah(shift.cashRefundTotal)}`],
      ['(=) Estimasi Kas Seharusnya di Laci', formatRupiah(shift.expectedCash)],
      ['Kas Fisik Dihitung Saat Tutup Kasir', shift.actualCash !== null ? formatRupiah(shift.actualCash) : '-'],
      ['Selisih Kas (Fisik - Sistem)', varianceLabel],
      ['Penjualan QRIS', formatRupiah(qris)],
      ['Penjualan Transfer Bank', formatRupiah(transfer)],
      ['Penjualan Kartu Debit / Kredit', formatRupiah(card)],
      ['Penjualan Tempo / Piutang B2B', formatRupiah(credit)],
      ['Total Diskon & Potongan Bundling', `-${formatRupiah(discount)}`],
      ['Total PPN Dipungut', formatRupiah(tax)],
      ['Pengeluaran Non-Laci (Bank / Kas Kecil)', formatRupiah(nonDrawerOut)],
    ],
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8.5 },
    styles: { fontSize: 8, cellPadding: 2.2 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold', cellWidth: 52 } },
    margin: { left: 14, right: 14 },
  });

  let cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || afterMetaY + 95) + 6;

  // 2. Rincian Pengeluaran & Mutasi Kas
  if (cashMovements.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [['Waktu', 'Tipe', 'Sumber Dana', 'Kategori & Keterangan (Peruntukan)', 'Nominal']],
      body: cashMovements.map((m) => [
        formatDateTime(m.createdAt),
        m.type === 'cash_in' ? 'Kas Masuk' : 'Kas Keluar',
        CASH_MOVEMENT_SOURCE_LABELS[m.source] || m.source,
        `${(CASH_MOVEMENT_CATEGORY_LABELS[m.category] || m.category).split(' (')[0]} — ${m.description}${m.recipient ? ` (${m.recipient})` : ''}`,
        `${m.type === 'cash_in' ? '+' : '-'}${formatRupiah(m.amount)}`,
      ]),
      theme: 'grid',
      headStyles: { fillColor: [180, 83, 9], fontSize: 8 },
      styles: { fontSize: 7.5, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 18 },
        2: { cellWidth: 30 },
        4: { halign: 'right', fontStyle: 'bold', cellWidth: 28 },
      },
      margin: { left: 14, right: 14 },
    });
    cursorY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || cursorY + 30) + 6;
  }

  // 3. Daftar Transaksi Penjualan Kasir pada Shift Ini
  if (transactions.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [['No Nota', 'Waktu', 'Pelanggan', 'Metode', 'Item', 'Total']],
      body: transactions.map((tx) => [
        tx.invoiceNumber,
        formatDateTime(tx.createdAt),
        tx.memberName,
        PAYMENT_METHOD_LABELS[tx.paymentMethod],
        `${formatNumber(tx.itemCount)} pcs`,
        formatRupiah(tx.grandTotal),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [15, 118, 110], fontSize: 8 },
      styles: { fontSize: 7.5, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 34, fontStyle: 'bold' },
        1: { cellWidth: 28 },
        3: { cellWidth: 26 },
        4: { halign: 'right', cellWidth: 16 },
        5: { halign: 'right', fontStyle: 'bold', cellWidth: 28 },
      },
      margin: { left: 14, right: 14 },
    });
    cursorY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || cursorY + 35) + 6;
  }

  if (shift.openingNotes || shift.closingNotes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    if (shift.openingNotes) {
      doc.text(`Catatan Buka: ${shift.openingNotes}`, 14, cursorY);
      cursorY += 4.5;
    }
    if (shift.closingNotes) {
      doc.text(`Catatan Tutup: ${shift.closingNotes}`, 14, cursorY);
      cursorY += 5;
    }
  }

  // Signature block
  const pageH = doc.internal.pageSize.getHeight();
  if (cursorY + 28 > pageH - 12) {
    doc.addPage();
    cursorY = 20;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text('Diserahkan oleh (Kasir),', 25, cursorY + 4);
  doc.text('Diperiksa & Diterima oleh,', 135, cursorY + 4);
  doc.line(22, cursorY + 22, 78, cursorY + 22);
  doc.line(130, cursorY + 22, 186, cursorY + 22);
  doc.setFont('helvetica', 'bold');
  doc.text(shift.cashierName, 50, cursorY + 26.5, { align: 'center' });
  doc.text('Manajer / Pemilik Toko', 158, cursorY + 26.5, { align: 'center' });

  addPageFooters(doc);
  openPdfPreview(
    doc,
    `laporan-tutup-kasir-${shift.shiftNumber}.pdf`,
    `Laporan Tutup Kasir & Penjualan ${shift.shiftNumber}`
  );
}

export function exportReceivableInvoicePdf(params: {
  store: StoreConfig;
  operatorName: string;
  transaction: TransactionRecord;
}) {
  const { store, operatorName, transaction } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const remaining =
    typeof transaction.remainingBalance === 'number'
      ? Math.max(0, transaction.remainingBalance)
      : Math.max(0, transaction.grandTotal - transaction.amountPaid);
  const statusText = remaining === 0 ? 'LUNAS' : transaction.amountPaid > 0 ? 'CICILAN / SEBAGIAN' : 'BELUM BAYAR';

  const startY = addPdfHeader(
    doc,
    store,
    remaining === 0 ? 'KWITANSI PELUNASAN PIUTANG B2B' : 'TAGIHAN / INVOICE TEMPO B2B',
    `No Nota: ${transaction.invoiceNumber}  |  Status: ${statusText}`,
    operatorName
  );

  autoTable(doc, {
    startY,
    body: [
      ['Instansi / Pelanggan', transaction.memberName, 'Tanggal Nota', formatDateTime(transaction.createdAt)],
      ['Cabang Penerbit', transaction.branchName || 'Toko Pusat', 'Jatuh Tempo', transaction.dueDate || '-'],
      ['Total Tagihan', formatRupiah(transaction.grandTotal), 'Sisa Piutang', formatRupiah(remaining)],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 36 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 34 },
    },
    margin: { left: 14, right: 14 },
  });

  const afterMetaY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 26;

  autoTable(doc, {
    startY: afterMetaY + 5,
    head: [['No', 'SKU', 'Nama Buku / ATK', 'Qty', 'Harga Satuan', 'Subtotal']],
    body: transaction.items.map((it, idx) => [
      String(idx + 1),
      it.sku,
      it.productName,
      `${formatNumber(it.qty)} ${it.unit}`,
      formatRupiah(it.unitPrice),
      formatRupiah(it.lineTotal),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2.3 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  const afterItemsY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || afterMetaY + 35;

  const payments = transaction.receivablePayments || [];
  if (payments.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('Riwayat Pembayaran DP & Cicilan', 14, afterItemsY + 8);

    autoTable(doc, {
      startY: afterItemsY + 11,
      head: [['No. Kwitansi', 'Tanggal Bayar', 'Metode', 'Penerima', 'Keterangan', 'Nominal']],
      body: payments.map((p) => [
        p.receiptNumber,
        formatDateTime(p.paidAt),
        PAYMENT_METHOD_LABELS[p.paymentMethod],
        p.actorName,
        p.note || '-',
        formatRupiah(p.amount),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [4, 120, 87], fontSize: 8 },
      styles: { fontSize: 7.8, cellPadding: 2.1 },
      columnStyles: { 5: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
  }

  addPageFooters(doc);
  openPdfPreview(
    doc,
    `piutang-${transaction.invoiceNumber}.pdf`,
    `Tagihan Piutang ${transaction.invoiceNumber}`
  );
}
