import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  FileSpreadsheet,
  FileText,
  Package,
  Printer,
  RotateCcw,
  Store,
  TrendingUp,
  Truck,
} from 'lucide-react';
import {
  BranchRecord,
  CONSIGNMENT_STATUS_LABELS,
  ConsignmentRecord,
  ConsignmentStatus,
  PAYMENT_METHOD_LABELS,
  Product,
  StoreConfig,
} from '../types/pos';
import { formatNumber, formatRupiah } from '../lib/pricing';
import {
  ConsignmentReportExportInput,
  ConsignmentReportPartnerRow,
  ConsignmentReportProductRow,
  ConsignmentReportSalesRow,
  ConsignmentReportVisitRow,
  exportConsignmentPdf,
  exportConsignmentReportExcel,
  exportConsignmentReportPdf,
} from '../lib/consignmentPdf';
import { SearchableSelect } from './SearchableSelect';

interface ConsignmentReportViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  products: Product[];
  consignments: ConsignmentRecord[];
  canViewProfit: boolean;
  onOpenConsignments?: () => void;
}

type PeriodKey = 'month' | '30d' | '90d' | 'all' | 'custom';
type ReportTabKey = 'partner' | 'sales' | 'product' | 'due_visits';

function formatDateShort(iso?: string): string {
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

function getIsoDateOnly(iso?: string): string {
  if (!iso) return '';
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function daysUntil(isoDate?: string): number | null {
  const clean = getIsoDateOnly(isoDate);
  if (!clean) return null;
  const target = new Date(`${clean}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

export const ConsignmentReportView: React.FC<ConsignmentReportViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  products,
  consignments,
  canViewProfit,
  onOpenConsignments,
}) => {
  const [period, setPeriod] = useState<PeriodKey>('all');
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchFilter, setBranchFilter] = useState<string>(
    isBranchLocked ? activeBranch.id : 'all'
  );
  const [partnerFilter, setPartnerFilter] = useState<string>('all');
  const [salesFilter, setSalesFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'active_all' | 'settled' | 'all'>('all');
  const [activeTab, setActiveTab] = useState<ReportTabKey>('partner');
  const [productSort, setProductSort] = useState<'sold' | 'return' | 'remaining'>('sold');
  const [exportingExcel, setExportingExcel] = useState(false);

  const activeBranches = useMemo(() => branches.filter((b) => b.active), [branches]);

  const productCostMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      map.set(p.id, p.costPrice || 0);
    }
    return map;
  }, [products]);

  const uniquePartnerNames = useMemo(() => {
    const set = new Set<string>();
    consignments.forEach((c) => {
      if (c.partnerStoreName.trim()) set.add(c.partnerStoreName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [consignments]);

  const uniqueSalesNames = useMemo(() => {
    const set = new Set<string>();
    consignments.forEach((c) => {
      if (c.salesName.trim()) set.add(c.salesName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [consignments]);

  const dateBounds = useMemo(() => {
    const today = new Date();
    const todayIso = today.toISOString().slice(0, 10);
    if (period === 'month') {
      const start = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10);
      return { from: start, to: todayIso, label: `Bulan Ini (${formatDateShort(start)} – ${formatDateShort(todayIso)})` };
    }
    if (period === '30d') {
      const start = new Date(today.getTime() - 29 * 86400000).toISOString().slice(0, 10);
      return { from: start, to: todayIso, label: `30 Hari Terakhir (${formatDateShort(start)} – ${formatDateShort(todayIso)})` };
    }
    if (period === '90d') {
      const start = new Date(today.getTime() - 89 * 86400000).toISOString().slice(0, 10);
      return { from: start, to: todayIso, label: `90 Hari Terakhir (${formatDateShort(start)} – ${formatDateShort(todayIso)})` };
    }
    if (period === 'custom') {
      return {
        from: startDate || '',
        to: endDate || '',
        label: `${formatDateShort(startDate)} – ${formatDateShort(endDate)}`,
      };
    }
    return { from: '', to: '', label: 'Semua Periode' };
  }, [period, startDate, endDate]);

  // Filtered non-voided consignment records
  const scopedRecords = useMemo(() => {
    const effectiveBranch = isBranchLocked ? activeBranch.id : branchFilter;
    return consignments.filter((rec) => {
      if (rec.status === 'voided') return false;
      if (effectiveBranch !== 'all' && rec.branchId !== effectiveBranch) return false;
      if (
        partnerFilter !== 'all' &&
        rec.partnerStoreName.trim().toLowerCase() !== partnerFilter.toLowerCase()
      ) {
        return false;
      }
      if (salesFilter !== 'all' && rec.salesName.trim() !== salesFilter) return false;
      if (statusFilter === 'active_all' && rec.status === 'settled') return false;
      if (statusFilter === 'settled' && rec.status !== 'settled') return false;

      const recDate = getIsoDateOnly(rec.consignmentDate);
      if (dateBounds.from && recDate && recDate < dateBounds.from) return false;
      if (dateBounds.to && recDate && recDate > dateBounds.to) return false;
      return true;
    });
  }, [
    consignments,
    isBranchLocked,
    activeBranch.id,
    branchFilter,
    partnerFilter,
    salesFilter,
    statusFilter,
    dateBounds,
  ]);

  // Aggregate KPIs
  const kpi = useMemo(() => {
    const partnersSet = new Set<string>();
    const salesSet = new Set<string>();
    let activeNotaCount = 0;
    let settledNotaCount = 0;
    let totalConsignedQty = 0;
    let totalConsignedValue = 0;
    let totalSoldQty = 0;
    let totalReturnedQty = 0;
    let totalRemainingQty = 0;
    let circulatingValue = 0;
    let grossSoldAmount = 0;
    let commissionAmount = 0;
    let netReceivableAmount = 0;
    let totalPaid = 0;
    let totalRemainingPayment = 0;
    let estimatedCostOfSold = 0;

    for (const rec of scopedRecords) {
      if (rec.partnerStoreName.trim()) partnersSet.add(rec.partnerStoreName.trim().toLowerCase());
      if (rec.salesName.trim()) salesSet.add(rec.salesName.trim().toLowerCase());
      if (rec.status === 'settled') settledNotaCount += 1;
      else activeNotaCount += 1;

      totalConsignedQty += rec.totalConsignedQty;
      totalConsignedValue += rec.totalConsignedValue;
      totalSoldQty += rec.totalSoldQty;
      totalReturnedQty += rec.totalReturnedQty;
      totalRemainingQty += rec.totalRemainingQty;
      grossSoldAmount += rec.grossSoldAmount;
      commissionAmount += rec.commissionAmount;
      netReceivableAmount += rec.netReceivableAmount;
      totalPaid += rec.amountPaid;
      totalRemainingPayment += rec.remainingPayment;

      for (const it of rec.items) {
        circulatingValue += it.qtyRemaining * it.unitPrice;
        const unitCost = productCostMap.get(it.productId) || 0;
        const mult = it.baseQtyMultiplier || 1;
        estimatedCostOfSold += it.qtySold * mult * unitCost;
      }
    }

    const estimatedProfit = netReceivableAmount - estimatedCostOfSold;
    const sellThroughPct =
      totalConsignedQty > 0 ? (totalSoldQty / totalConsignedQty) * 100 : 0;

    return {
      notaCount: scopedRecords.length,
      activeNotaCount,
      settledNotaCount,
      partnerCount: partnersSet.size,
      salesCount: salesSet.size,
      totalConsignedQty,
      totalConsignedValue,
      totalSoldQty,
      totalReturnedQty,
      totalRemainingQty,
      circulatingValue,
      grossSoldAmount,
      commissionAmount,
      netReceivableAmount,
      totalPaid,
      totalRemainingPayment,
      estimatedProfit,
      sellThroughPct,
    };
  }, [scopedRecords, productCostMap]);

  // Tab 1: Rekap Per Toko Mitra
  const partnerRows = useMemo<ConsignmentReportPartnerRow[]>(() => {
    const map = new Map<
      string,
      {
        partnerName: string;
        phone: string;
        salesSet: Set<string>;
        notaCount: number;
        activeCount: number;
        settledCount: number;
        consignedQty: number;
        soldQty: number;
        returnedQty: number;
        remainingQty: number;
        circulatingValue: number;
        grossSold: number;
        commissionAmount: number;
        netReceivable: number;
        amountPaid: number;
        remainingPayment: number;
        overdueCount: number;
      }
    >();

    for (const rec of scopedRecords) {
      const key = rec.partnerStoreName.trim().toLowerCase() || rec.id;
      let row = map.get(key);
      if (!row) {
        row = {
          partnerName: rec.partnerStoreName.trim() || 'Toko Mitra',
          phone: rec.partnerPhone || '',
          salesSet: new Set<string>(),
          notaCount: 0,
          activeCount: 0,
          settledCount: 0,
          consignedQty: 0,
          soldQty: 0,
          returnedQty: 0,
          remainingQty: 0,
          circulatingValue: 0,
          grossSold: 0,
          commissionAmount: 0,
          netReceivable: 0,
          amountPaid: 0,
          remainingPayment: 0,
          overdueCount: 0,
        };
        map.set(key, row);
      }
      if (!row.phone && rec.partnerPhone) row.phone = rec.partnerPhone;
      if (rec.salesName.trim()) row.salesSet.add(rec.salesName.trim());
      row.notaCount += 1;
      if (rec.status === 'settled') row.settledCount += 1;
      else {
        row.activeCount += 1;
        const du = daysUntil(rec.dueDate);
        if (du !== null && du < 0) row.overdueCount += 1;
      }
      row.consignedQty += rec.totalConsignedQty;
      row.soldQty += rec.totalSoldQty;
      row.returnedQty += rec.totalReturnedQty;
      row.remainingQty += rec.totalRemainingQty;
      row.circulatingValue += rec.items.reduce((s, it) => s + it.qtyRemaining * it.unitPrice, 0);
      row.grossSold += rec.grossSoldAmount;
      row.commissionAmount += rec.commissionAmount;
      row.netReceivable += rec.netReceivableAmount;
      row.amountPaid += rec.amountPaid;
      row.remainingPayment += rec.remainingPayment;
    }

    return Array.from(map.values())
      .map((r) => ({
        partnerName: r.partnerName,
        phone: r.phone,
        salesList: Array.from(r.salesSet).join(', ') || '-',
        notaCount: r.notaCount,
        activeCount: r.activeCount,
        settledCount: r.settledCount,
        consignedQty: r.consignedQty,
        soldQty: r.soldQty,
        returnedQty: r.returnedQty,
        remainingQty: r.remainingQty,
        sellThroughPct: r.consignedQty > 0 ? (r.soldQty / r.consignedQty) * 100 : 0,
        circulatingValue: r.circulatingValue,
        grossSold: r.grossSold,
        commissionAmount: r.commissionAmount,
        netReceivable: r.netReceivable,
        amountPaid: r.amountPaid,
        remainingPayment: r.remainingPayment,
        overdueCount: r.overdueCount,
      }))
      .sort(
        (a, b) =>
          b.remainingPayment - a.remainingPayment ||
          b.circulatingValue - a.circulatingValue ||
          b.netReceivable - a.netReceivable
      );
  }, [scopedRecords]);

  // Tab 2: Rekap Per Sales Pengantar
  const salesRows = useMemo<ConsignmentReportSalesRow[]>(() => {
    const map = new Map<
      string,
      {
        salesName: string;
        partnersSet: Set<string>;
        notaCount: number;
        activeCount: number;
        settledCount: number;
        consignedQty: number;
        soldQty: number;
        returnedQty: number;
        remainingQty: number;
        circulatingValue: number;
        netReceivable: number;
        amountPaid: number;
        remainingPayment: number;
      }
    >();

    for (const rec of scopedRecords) {
      const cleanSales = rec.salesName.trim() || 'Tanpa Sales';
      const key = cleanSales.toLowerCase();
      let row = map.get(key);
      if (!row) {
        row = {
          salesName: cleanSales,
          partnersSet: new Set<string>(),
          notaCount: 0,
          activeCount: 0,
          settledCount: 0,
          consignedQty: 0,
          soldQty: 0,
          returnedQty: 0,
          remainingQty: 0,
          circulatingValue: 0,
          netReceivable: 0,
          amountPaid: 0,
          remainingPayment: 0,
        };
        map.set(key, row);
      }
      if (rec.partnerStoreName.trim()) row.partnersSet.add(rec.partnerStoreName.trim().toLowerCase());
      row.notaCount += 1;
      if (rec.status === 'settled') row.settledCount += 1;
      else row.activeCount += 1;
      row.consignedQty += rec.totalConsignedQty;
      row.soldQty += rec.totalSoldQty;
      row.returnedQty += rec.totalReturnedQty;
      row.remainingQty += rec.totalRemainingQty;
      row.circulatingValue += rec.items.reduce((s, it) => s + it.qtyRemaining * it.unitPrice, 0);
      row.netReceivable += rec.netReceivableAmount;
      row.amountPaid += rec.amountPaid;
      row.remainingPayment += rec.remainingPayment;
    }

    return Array.from(map.values())
      .map((r) => ({
        salesName: r.salesName,
        partnerCount: r.partnersSet.size,
        notaCount: r.notaCount,
        activeCount: r.activeCount,
        settledCount: r.settledCount,
        consignedQty: r.consignedQty,
        soldQty: r.soldQty,
        returnedQty: r.returnedQty,
        remainingQty: r.remainingQty,
        sellThroughPct: r.consignedQty > 0 ? (r.soldQty / r.consignedQty) * 100 : 0,
        circulatingValue: r.circulatingValue,
        netReceivable: r.netReceivable,
        amountPaid: r.amountPaid,
        remainingPayment: r.remainingPayment,
      }))
      .sort((a, b) => b.amountPaid - a.amountPaid || b.circulatingValue - a.circulatingValue);
  }, [scopedRecords]);

  // Tab 3: Analisa Per Produk (Laku vs Retur)
  const productRows = useMemo<ConsignmentReportProductRow[]>(() => {
    const map = new Map<
      string,
      {
        productId: string;
        sku: string;
        name: string;
        unit: string;
        consignedQty: number;
        soldQty: number;
        returnedQty: number;
        remainingQty: number;
        soldRevenue: number;
        estimatedCost: number;
        circulatingValue: number;
      }
    >();

    for (const rec of scopedRecords) {
      const commFactor = Math.max(0, 1 - (rec.commissionPercent || 0) / 100);
      for (const it of rec.items) {
        const key = it.productId || it.name.trim().toLowerCase();
        let row = map.get(key);
        if (!row) {
          row = {
            productId: it.productId,
            sku: it.sku || '',
            name: it.name,
            unit: it.unit || 'PCS',
            consignedQty: 0,
            soldQty: 0,
            returnedQty: 0,
            remainingQty: 0,
            soldRevenue: 0,
            estimatedCost: 0,
            circulatingValue: 0,
          };
          map.set(key, row);
        }
        const unitCost = productCostMap.get(it.productId) || 0;
        const mult = it.baseQtyMultiplier || 1;
        row.consignedQty += it.qtyConsigned;
        row.soldQty += it.qtySold;
        row.returnedQty += it.qtyReturned;
        row.remainingQty += it.qtyRemaining;
        row.soldRevenue += Math.round(it.soldAmount * commFactor);
        row.estimatedCost += it.qtySold * mult * unitCost;
        row.circulatingValue += it.qtyRemaining * it.unitPrice;
      }
    }

    const list = Array.from(map.values()).map((r) => ({
      productId: r.productId,
      sku: r.sku,
      name: r.name,
      unit: r.unit,
      consignedQty: r.consignedQty,
      soldQty: r.soldQty,
      returnedQty: r.returnedQty,
      remainingQty: r.remainingQty,
      sellThroughPct: r.consignedQty > 0 ? (r.soldQty / r.consignedQty) * 100 : 0,
      returnRatePct: r.consignedQty > 0 ? (r.returnedQty / r.consignedQty) * 100 : 0,
      soldRevenue: r.soldRevenue,
      estimatedProfit: r.soldRevenue - r.estimatedCost,
      circulatingValue: r.circulatingValue,
    }));

    return list.sort((a, b) => {
      if (productSort === 'return') return b.returnedQty - a.returnedQty || b.returnRatePct - a.returnRatePct;
      if (productSort === 'remaining') return b.circulatingValue - a.circulatingValue || b.remainingQty - a.remainingQty;
      return b.soldQty - a.soldQty || b.soldRevenue - a.soldRevenue;
    });
  }, [scopedRecords, productCostMap, productSort]);

  // Tab 4a: Due / Overdue Active Consignments
  const dueConsignments = useMemo(() => {
    return scopedRecords
      .filter((r) => r.status !== 'settled' && r.status !== 'voided')
      .map((rec) => ({
        rec,
        daysLeft: daysUntil(rec.dueDate),
      }))
      .sort((a, b) => {
        const da = a.daysLeft === null ? 9999 : a.daysLeft;
        const db = b.daysLeft === null ? 9999 : b.daysLeft;
        return da - db;
      });
  }, [scopedRecords]);

  // Tab 4b: Flattened Visit / Payment / Return History
  const visitRows = useMemo<ConsignmentReportVisitRow[]>(() => {
    const list: ConsignmentReportVisitRow[] = [];
    for (const rec of scopedRecords) {
      for (const v of rec.visitLogs || []) {
        list.push({
          id: `${rec.id}_${v.id}`,
          visitedAt: v.visitedAt,
          consignmentNumber: rec.consignmentNumber,
          partnerStoreName: rec.partnerStoreName,
          salesName: v.salesName || rec.salesName,
          soldQtyDelta: v.totalSoldQty,
          returnedQtyDelta: v.totalReturnedQty,
          paymentReceived: v.paymentReceived,
          paymentMethod: v.paymentMethod,
          note: v.note,
        });
      }
    }
    return list.sort((a, b) => b.visitedAt.localeCompare(a.visitedAt));
  }, [scopedRecords]);

  const filterSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (branchFilter !== 'all') {
      const br = branches.find((b) => b.id === branchFilter);
      if (br) parts.push(`Cabang: ${br.name}`);
    } else {
      parts.push('Semua Cabang');
    }
    if (partnerFilter !== 'all') parts.push(`Mitra: ${partnerFilter}`);
    if (salesFilter !== 'all') parts.push(`Sales: ${salesFilter}`);
    if (statusFilter === 'active_all') parts.push('Status: Berjalan');
    else if (statusFilter === 'settled') parts.push('Status: Selesai/Lunas');
    return parts.join(' · ');
  }, [branchFilter, branches, partnerFilter, salesFilter, statusFilter]);

  const buildExportInput = (): ConsignmentReportExportInput => ({
    store,
    periodLabel: dateBounds.label,
    filterSummary: filterSummaryText,
    canViewProfit,
    kpi,
    partners: partnerRows,
    sales: salesRows,
    products: productRows,
    records: scopedRecords,
    visits: visitRows,
  });

  const handleExportPdf = () => {
    exportConsignmentReportPdf(buildExportInput());
  };

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      await exportConsignmentReportExcel(buildExportInput());
    } finally {
      setExportingExcel(false);
    }
  };

  const overdueCount = useMemo(
    () => dueConsignments.filter((d) => d.daysLeft !== null && d.daysLeft < 0).length,
    [dueConsignments]
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 font-[var(--font-display)]">
            Laporan Konsinyasi / Titip Jual
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Pantau barang beredar di toko mitra, kinerja sales pengantar, produk paling laku vs sering retur, tagihan setoran, dan jadwal jatuh tempo cek.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenConsignments && (
            <button
              type="button"
              onClick={onOpenConsignments}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 cursor-pointer"
            >
              Kelola Transaksi
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={exportingExcel || scopedRecords.length === 0}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exportingExcel ? 'Menyusun Excel...' : 'Export Excel (.xlsx)'}
          </button>
          <button
            type="button"
            disabled={scopedRecords.length === 0}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak Laporan PDF
          </button>
        </div>
      </div>

      {/* Filters Card */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Period Quick Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl">
              {(
                [
                  ['month', 'Bulan Ini'],
                  ['30d', '30 Hari'],
                  ['90d', '90 Hari'],
                  ['all', 'Semua'],
                  ['custom', 'Tanggal'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPeriod(key)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-colors ${
                    period === key
                      ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {period === 'custom' && (
              <div className="flex items-center gap-1.5 text-xs">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="px-2.5 py-1.5 font-mono text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                />
                <span className="text-zinc-400">s/d</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="px-2.5 py-1.5 font-mono text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                />
              </div>
            )}
          </div>

          {/* Status Scope */}
          <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl self-start">
            {(
              [
                ['all', 'Semua Nota'],
                ['active_all', 'Masih Berjalan'],
                ['settled', 'Selesai / Lunas'],
              ] as const
            ).map(([st, label]) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs font-semibold'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Searchable Mitra, Sales & Branch Filters */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-800/70">
          <SearchableSelect
            value={partnerFilter}
            onChange={setPartnerFilter}
            options={uniquePartnerNames.map((pName) => ({ value: pName, label: pName }))}
            allLabel={`Semua Toko Mitra (${uniquePartnerNames.length})`}
            placeholder="Ketik nama toko mitra..."
            ariaLabel="Filter Toko Mitra"
            className="w-full md:w-64"
          />

          <SearchableSelect
            value={salesFilter}
            onChange={setSalesFilter}
            options={uniqueSalesNames.map((s) => ({ value: s, label: s }))}
            allLabel={`Semua Sales (${uniqueSalesNames.length})`}
            placeholder="Ketik nama sales..."
            ariaLabel="Filter Sales Pengantar"
            className="w-full md:w-56"
          />

          {!isBranchLocked && activeBranches.length > 1 && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-xl focus:outline-none focus:border-brand-600"
            >
              <option value="all">Semua Cabang</option>
              {activeBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  Cabang: {b.name}
                </option>
              ))}
            </select>
          )}

          {(partnerFilter !== 'all' ||
            salesFilter !== 'all' ||
            statusFilter !== 'all' ||
            period !== 'all' ||
            (!isBranchLocked && branchFilter !== 'all')) && (
            <button
              type="button"
              onClick={() => {
                setPartnerFilter('all');
                setSalesFilter('all');
                setStatusFilter('all');
                setPeriod('all');
                if (!isBranchLocked) setBranchFilter('all');
              }}
              className="px-3 py-2 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer self-start md:self-auto"
            >
              Reset Filter
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Nilai Barang Masih Beredar</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-brand-700 dark:text-brand-400 mt-1 truncate">
            {formatRupiah(kpi.circulatingValue)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Sisa {formatNumber(kpi.totalRemainingQty)} item di {formatNumber(kpi.partnerCount)} mitra
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Hak Setoran Netto (Laku)</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1 truncate">
            {formatRupiah(kpi.netReceivableAmount)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Laku {formatNumber(kpi.totalSoldQty)} / {formatNumber(kpi.totalConsignedQty)} item ({kpi.sellThroughPct.toFixed(1)}%)
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Setoran Masuk vs Sisa Tagihan</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1 truncate">
            {formatRupiah(kpi.totalPaid)}
          </p>
          <p className="text-xs mt-1 font-mono tabular-nums truncate">
            {kpi.totalRemainingPayment > 0 ? (
              <span className="text-amber-700 dark:text-amber-400 font-semibold">
                Sisa tagihan: {formatRupiah(kpi.totalRemainingPayment)}
              </span>
            ) : (
              <span className="text-emerald-600 dark:text-emerald-400">Semua setoran lunas</span>
            )}
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {canViewProfit ? 'Estimasi Laba & Barang Retur' : 'Retur Masuk Stok & Jatuh Tempo'}
          </p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1 truncate">
            {canViewProfit
              ? formatRupiah(kpi.estimatedProfit)
              : `${formatNumber(kpi.totalReturnedQty)} item`}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            {canViewProfit
              ? `Retur: ${formatNumber(kpi.totalReturnedQty)} item · ${overdueCount} lewat jadwal`
              : `${formatNumber(kpi.notaCount)} nota (${overdueCount} lewat jadwal cek)`}
          </p>
        </div>
      </div>

      {/* Main Report Tabs */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-zinc-200/90 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl overflow-x-auto self-start">
            <button
              type="button"
              onClick={() => setActiveTab('partner')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                activeTab === 'partner'
                  ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              Per Toko Mitra ({partnerRows.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sales')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                activeTab === 'sales'
                  ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              Per Sales ({salesRows.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('product')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                activeTab === 'product'
                  ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Analisa Produk ({productRows.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('due_visits')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                activeTab === 'due_visits'
                  ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Jatuh Tempo &amp; Riwayat ({dueConsignments.length})
              {overdueCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-mono">
                  {overdueCount}
                </span>
              )}
            </button>
          </div>

          {activeTab === 'product' && (
            <div className="inline-flex items-center gap-1.5 text-xs">
              <span className="text-zinc-500">Urutkan:</span>
              <select
                value={productSort}
                onChange={(e) => setProductSort(e.target.value as 'sold' | 'return' | 'remaining')}
                className="px-2.5 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="sold">Paling Laku</option>
                <option value="return">Paling Sering Retur / Kembali</option>
                <option value="remaining">Nilai Sisa Terbesar di Mitra</option>
              </select>
            </div>
          )}
        </div>

        {/* Empty State */}
        {scopedRecords.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <TrendingUp className="w-8 h-8 mx-auto text-zinc-300 dark:text-zinc-700" />
            <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              Belum ada data konsinyasi pada periode atau filter ini
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Ubah rentang periode, toko mitra, sales, atau catat titipan konsinyasi terlebih dahulu.
            </p>
          </div>
        ) : activeTab === 'partner' ? (
          /* TAB 1: REKAP PER TOKO MITRA */
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="py-3 px-4">Toko Mitra &amp; Sales</th>
                  <th className="py-3 px-3 text-center">Nota</th>
                  <th className="py-3 px-3 text-center">Titip / Laku / Retur / Sisa</th>
                  <th className="py-3 px-3 text-center">Rasio Laku</th>
                  <th className="py-3 px-3 text-right">Barang Beredar</th>
                  <th className="py-3 px-3 text-right">Hak Setoran</th>
                  <th className="py-3 px-3 text-right">Sudah Disetor</th>
                  <th className="py-3 px-4 text-right">Sisa Tagihan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {partnerRows.map((row) => (
                  <tr key={row.partnerName} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {row.partnerName}
                        </span>
                        {row.overdueCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {row.overdueCount} lewat jadwal
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        Sales: <span className="text-brand-700 dark:text-brand-400 font-medium">{row.salesList}</span>
                        {row.phone ? ` · ${row.phone}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center font-mono">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100">{row.notaCount}</div>
                      <div className="text-[10px] text-zinc-500">
                        {row.activeCount} aktif · {row.settledCount} lunas
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                      {formatNumber(row.consignedQty)} /{' '}
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {formatNumber(row.soldQty)}
                      </span>{' '}
                      /{' '}
                      <span className="text-sky-700 dark:text-sky-400">
                        {formatNumber(row.returnedQty)}
                      </span>{' '}
                      /{' '}
                      <span className="text-amber-700 dark:text-amber-400 font-bold">
                        {formatNumber(row.remainingQty)}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md font-mono font-semibold text-[11px] ${
                          row.sellThroughPct >= 70
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : row.sellThroughPct >= 35
                              ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {row.sellThroughPct.toFixed(0)}%
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {formatRupiah(row.circulatingValue)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                      {formatRupiah(row.netReceivable)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">
                      {formatRupiah(row.amountPaid)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                      <span
                        className={
                          row.remainingPayment > 0
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-zinc-400'
                        }
                      >
                        {formatRupiah(row.remainingPayment)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : activeTab === 'sales' ? (
          /* TAB 2: REKAP PER SALES PENGANTAR */
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="py-3 px-4">Nama Sales Pengantar</th>
                  <th className="py-3 px-3 text-center">Mitra &amp; Nota</th>
                  <th className="py-3 px-3 text-center">Titip / Laku / Retur / Sisa</th>
                  <th className="py-3 px-3 text-center">Rasio Laku</th>
                  <th className="py-3 px-3 text-right">Barang Beredar</th>
                  <th className="py-3 px-3 text-right">Hak Setoran</th>
                  <th className="py-3 px-3 text-right">Sudah Disetor</th>
                  <th className="py-3 px-4 text-right">Sisa Harus Ditagih</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {salesRows.map((row) => (
                  <tr key={row.salesName} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400 shrink-0" />
                        {row.salesName}
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        {row.activeCount} nota berjalan · {row.settledCount} selesai/lunas
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center font-mono">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {row.partnerCount} mitra
                      </div>
                      <div className="text-[10px] text-zinc-500">{row.notaCount} nota</div>
                    </td>
                    <td className="py-3 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                      {formatNumber(row.consignedQty)} /{' '}
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {formatNumber(row.soldQty)}
                      </span>{' '}
                      /{' '}
                      <span className="text-sky-700 dark:text-sky-400">
                        {formatNumber(row.returnedQty)}
                      </span>{' '}
                      /{' '}
                      <span className="text-amber-700 dark:text-amber-400 font-bold">
                        {formatNumber(row.remainingQty)}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span className="inline-block px-2 py-0.5 rounded-md font-mono font-semibold text-[11px] bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300">
                        {row.sellThroughPct.toFixed(0)}%
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {formatRupiah(row.circulatingValue)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100 font-medium whitespace-nowrap">
                      {formatRupiah(row.netReceivable)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">
                      {formatRupiah(row.amountPaid)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                      <span
                        className={
                          row.remainingPayment > 0
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-zinc-400'
                        }
                      >
                        {formatRupiah(row.remainingPayment)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : activeTab === 'product' ? (
          /* TAB 3: ANALISA PER PRODUK KONSINYASI */
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="py-3 px-4">Barang / Aksesoris</th>
                  <th className="py-3 px-3 text-right">Titip</th>
                  <th className="py-3 px-3 text-right">Laku</th>
                  <th className="py-3 px-3 text-right">Retur</th>
                  <th className="py-3 px-3 text-right">Sisa di Mitra</th>
                  <th className="py-3 px-3 text-center">% Laku vs % Retur</th>
                  <th className="py-3 px-3 text-right">Nilai Beredar</th>
                  <th className="py-3 px-3 text-right">Omzet Laku</th>
                  {canViewProfit && <th className="py-3 px-4 text-right">Est. Laba</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {productRows.map((pr) => (
                  <tr
                    key={pr.productId || pr.name}
                    className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100">{pr.name}</div>
                      <div className="text-[11px] font-mono text-zinc-500">
                        {pr.sku || '-'} · {pr.unit}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                      {formatNumber(pr.consignedQty)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatNumber(pr.soldQty)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-sky-700 dark:text-sky-400">
                      {formatNumber(pr.returnedQty)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                      {formatNumber(pr.remainingQty)}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-[11px] whitespace-nowrap">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">
                        Laku {pr.sellThroughPct.toFixed(0)}%
                      </span>{' '}
                      <span
                        className={`px-1.5 py-0.5 rounded font-semibold ${
                          pr.returnRatePct >= 40
                            ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                            : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        Retur {pr.returnRatePct.toFixed(0)}%
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {formatRupiah(pr.circulatingValue)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                      {formatRupiah(pr.soldRevenue)}
                    </td>
                    {canViewProfit && (
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatRupiah(pr.estimatedProfit)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          /* TAB 4: JATUH TEMPO CEK & RIWAYAT SETORAN / RETUR */
          <div className="p-4 space-y-6">
            {/* 4A: Daftar Nota Berjalan & Jatuh Tempo Cek */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  Jadwal Cek / Tarik Nota Berjalan ({dueConsignments.length})
                </h2>
                <span className="text-xs text-zinc-500">
                  Diurutkan dari yang paling mendesak / lewat jadwal
                </span>
              </div>

              {dueConsignments.length === 0 ? (
                <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 p-6 text-center text-xs text-zinc-500">
                  Tidak ada nota konsinyasi yang masih berjalan pada filter ini.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-zinc-200/80 dark:border-zinc-800">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400">
                        <th className="py-2.5 px-3">Nota &amp; Mitra</th>
                        <th className="py-2.5 px-3">Sales</th>
                        <th className="py-2.5 px-3">Jadwal Cek</th>
                        <th className="py-2.5 px-3 text-right">Sisa Barang</th>
                        <th className="py-2.5 px-3 text-right">Sisa Tagihan</th>
                        <th className="py-2.5 px-3 text-right">PDF</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                      {dueConsignments.map(({ rec, daysLeft }) => {
                        const isOverdue = daysLeft !== null && daysLeft < 0;
                        const isSoon = daysLeft !== null && daysLeft >= 0 && daysLeft <= 3;
                        const remainingVal = rec.items.reduce(
                          (s, it) => s + it.qtyRemaining * it.unitPrice,
                          0
                        );
                        return (
                          <tr key={rec.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                {rec.partnerStoreName}
                              </div>
                              <div className="text-[11px] font-mono text-zinc-500">
                                {rec.consignmentNumber} · Titip {formatDateShort(rec.consignmentDate)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-brand-700 dark:text-brand-400 font-medium">
                              {rec.salesName}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-mono text-zinc-800 dark:text-zinc-200">
                                {rec.dueDate ? formatDateShort(rec.dueDate) : 'Belum dijadwalkan'}
                              </div>
                              {daysLeft !== null && (
                                <div
                                  className={`text-[10px] font-semibold mt-0.5 ${
                                    isOverdue
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : isSoon
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-zinc-500'
                                  }`}
                                >
                                  {isOverdue
                                    ? `Terlambat ${Math.abs(daysLeft)} hari`
                                    : daysLeft === 0
                                      ? 'Jadwal hari ini'
                                      : `${daysLeft} hari lagi`}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-amber-700 dark:text-amber-400">
                                {formatNumber(rec.totalRemainingQty)} item
                              </div>
                              <div className="text-[10px] text-zinc-500">
                                {formatRupiah(remainingVal)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                              <span
                                className={
                                  rec.remainingPayment > 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-zinc-400'
                                }
                              >
                                {formatRupiah(rec.remainingPayment)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => exportConsignmentPdf(store, rec, 'settlement')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <FileText className="w-3 h-3" />
                                Rekap
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 4B: Riwayat Kunjungan Setoran & Retur Barang */}
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-brand-700 dark:text-brand-400" />
                Riwayat Kunjungan Sales, Setoran &amp; Retur Barang ({visitRows.length})
              </h2>

              {visitRows.length === 0 ? (
                <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 p-6 text-center text-xs text-zinc-500">
                  Belum ada catatan kunjungan cek/setoran/retur pada filter ini.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-zinc-200/80 dark:border-zinc-800">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400">
                        <th className="py-2.5 px-3">Tanggal</th>
                        <th className="py-2.5 px-3">Toko Mitra &amp; Nota</th>
                        <th className="py-2.5 px-3">Sales</th>
                        <th className="py-2.5 px-3 text-right">Laku</th>
                        <th className="py-2.5 px-3 text-right">Retur ke Stok</th>
                        <th className="py-2.5 px-3 text-right">Setoran Masuk</th>
                        <th className="py-2.5 px-3">Metode &amp; Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                      {visitRows.slice(0, 100).map((v) => (
                        <tr key={v.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap text-zinc-700 dark:text-zinc-300">
                            {formatDateShort(v.visitedAt)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                              {v.partnerStoreName}
                            </div>
                            <div className="text-[11px] font-mono text-zinc-500">
                              {v.consignmentNumber}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-brand-700 dark:text-brand-400 font-medium">
                            {v.salesName}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                            {v.soldQtyDelta > 0 ? `+${formatNumber(v.soldQtyDelta)}` : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-sky-700 dark:text-sky-400">
                            {v.returnedQtyDelta > 0 ? `+${formatNumber(v.returnedQtyDelta)}` : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                            {v.paymentReceived > 0 ? formatRupiah(v.paymentReceived) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-zinc-600 dark:text-zinc-400">
                            <span className="font-medium text-zinc-800 dark:text-zinc-200">
                              {PAYMENT_METHOD_LABELS[v.paymentMethod] || v.paymentMethod}
                            </span>
                            {v.note ? ` · ${v.note}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
