import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Edit3,
  FileText,
  Package,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Store,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  CONSIGNMENT_STATUS_LABELS,
  ConsignmentRecord,
  ConsignmentStatus,
  Member,
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
  Product,
  StoreConfig,
  getProductBranchStock,
} from '../types/pos';
import { formatNumber, formatRupiah } from '../lib/pricing';
import {
  bulkDeleteConsignmentsApi,
  createConsignmentApi,
  deleteConsignmentApi,
  settleConsignmentVisitApi,
  updateConsignmentApi,
  voidConsignmentApi,
} from '../lib/apiClient';
import { exportConsignmentPdf } from '../lib/consignmentPdf';
import {
  BulkDeleteConfirmModal,
  BulkSelectionBar,
  DEFAULT_PAGE_SIZE,
  TablePagination,
} from './TablePagination';
import { SearchableSelect } from './SearchableSelect';

interface ConsignmentViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  operatorName: string;
  products: Product[];
  members: Member[];
  consignments: ConsignmentRecord[];
  canManage: boolean;
  canDelete: boolean;
  onRefreshState: () => Promise<void>;
  onOpenReport?: () => void;
}

interface DraftConsignItem {
  id: string;
  existingItemId?: string;
  productId: string;
  sku: string;
  name: string;
  qty: number;
  qtySold?: number;
  qtyReturned?: number;
  unit: string;
  baseQtyMultiplier: number;
  unitPrice: number;
}

interface VisitDraftRow {
  soldDelta: number;
  returnedDelta: number;
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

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

function statusBadgeClass(status: ConsignmentStatus): string {
  switch (status) {
    case 'active':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    case 'partial':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'settled':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'voided':
      return 'bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:border-zinc-800';
  }
}

export const ConsignmentView: React.FC<ConsignmentViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  operatorName,
  products,
  members,
  consignments,
  canManage,
  canDelete,
  onRefreshState,
  onOpenReport,
}) => {
  const [viewMode, setViewMode] = useState<'partner' | 'sales' | 'list'>('partner');
  const [search, setSearch] = useState('');
  const [partnerFilter, setPartnerFilter] = useState<string>('all');
  const [salesFilter, setSalesFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ConsignmentStatus>('all');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [confirmVoidRecord, setConfirmVoidRecord] = useState<ConsignmentRecord | null>(null);
  const [confirmDeleteRecord, setConfirmDeleteRecord] = useState<ConsignmentRecord | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create / Edit Drop Modal State
  const [createOpen, setCreateOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<ConsignmentRecord | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [formBranchId, setFormBranchId] = useState(activeBranch.id);
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formDueDate, setFormDueDate] = useState('');
  const [formPartnerName, setFormPartnerName] = useState('');
  const [formPartnerPhone, setFormPartnerPhone] = useState('');
  const [formPartnerAddress, setFormPartnerAddress] = useState('');
  const [formPartnerMemberId, setFormPartnerMemberId] = useState('');
  const [formSalesName, setFormSalesName] = useState('');
  const [formCommissionPct, setFormCommissionPct] = useState(0);
  const [formNotes, setFormNotes] = useState('');
  const [formItems, setFormItems] = useState<DraftConsignItem[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [swappingRowId, setSwappingRowId] = useState<string | null>(null);
  const [swapQuery, setSwapQuery] = useState('');

  // Visit / Return / Settlement Modal State
  const [visitTarget, setVisitTarget] = useState<ConsignmentRecord | null>(null);
  const [visitSaving, setVisitSaving] = useState(false);
  const [visitError, setVisitError] = useState<string | null>(null);
  const [visitSalesName, setVisitSalesName] = useState('');
  const [visitCommissionPct, setVisitCommissionPct] = useState(0);
  const [visitPaymentReceived, setVisitPaymentReceived] = useState(0);
  const [visitPaymentMethod, setVisitPaymentMethod] =
    useState<Exclude<PaymentMethod, 'credit'>>('cash');
  const [visitNote, setVisitNote] = useState('');
  const [visitRows, setVisitRows] = useState<Record<string, VisitDraftRow>>({});

  const activeProducts = useMemo(
    () =>
      products
        .filter((p) => p.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [products]
  );
  const activeBranches = useMemo(() => branches.filter((b) => b.active), [branches]);

  const uniqueSalesNames = useMemo(() => {
    const set = new Set<string>();
    consignments.forEach((c) => {
      if (c.salesName.trim()) set.add(c.salesName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [consignments]);

  const knownPartners = useMemo(() => {
    const map = new Map<string, { name: string; phone: string; address: string; memberId?: string }>();
    members.forEach((m) => {
      map.set(m.name.toLowerCase(), {
        name: m.name,
        phone: m.phone || '',
        address: m.address || '',
        memberId: m.id,
      });
    });
    consignments.forEach((c) => {
      const key = c.partnerStoreName.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          name: c.partnerStoreName,
          phone: c.partnerPhone || '',
          address: c.partnerAddress || '',
          memberId: c.partnerMemberId,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }, [consignments, members]);

  const uniquePartnerNames = useMemo(() => {
    const set = new Set<string>();
    consignments.forEach((c) => {
      if (c.partnerStoreName.trim()) set.add(c.partnerStoreName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [consignments]);

  const filteredConsignments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return consignments.filter((rec) => {
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
      if (salesFilter !== 'all' && rec.salesName.trim() !== salesFilter) return false;
      if (
        partnerFilter !== 'all' &&
        rec.partnerStoreName.trim().toLowerCase() !== partnerFilter.toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      return (
        rec.consignmentNumber.toLowerCase().includes(q) ||
        rec.partnerStoreName.toLowerCase().includes(q) ||
        rec.salesName.toLowerCase().includes(q) ||
        rec.partnerAddress.toLowerCase().includes(q) ||
        rec.items.some((it) => it.name.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q))
      );
    });
  }, [consignments, search, partnerFilter, salesFilter, statusFilter]);

  const partnerGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        partnerName: string;
        phone: string;
        address: string;
        salesList: Set<string>;
        records: ConsignmentRecord[];
        activeCount: number;
        settledCount: number;
        totalConsignedQty: number;
        totalSoldQty: number;
        totalReturnedQty: number;
        totalRemainingQty: number;
        totalNetReceivable: number;
        totalPaid: number;
        totalRemainingPayment: number;
      }
    >();

    for (const rec of filteredConsignments) {
      const key = rec.partnerStoreName.trim().toLowerCase() || rec.id;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          key,
          partnerName: rec.partnerStoreName.trim() || 'Toko Mitra',
          phone: rec.partnerPhone || '',
          address: rec.partnerAddress || '',
          salesList: new Set<string>(),
          records: [],
          activeCount: 0,
          settledCount: 0,
          totalConsignedQty: 0,
          totalSoldQty: 0,
          totalReturnedQty: 0,
          totalRemainingQty: 0,
          totalNetReceivable: 0,
          totalPaid: 0,
          totalRemainingPayment: 0,
        };
        map.set(key, grp);
      }
      grp.records.push(rec);
      if (!grp.phone && rec.partnerPhone) grp.phone = rec.partnerPhone;
      if (!grp.address && rec.partnerAddress) grp.address = rec.partnerAddress;
      if (rec.salesName.trim()) grp.salesList.add(rec.salesName.trim());
      if (rec.status !== 'voided') {
        if (rec.status === 'settled') grp.settledCount += 1;
        else grp.activeCount += 1;
        grp.totalConsignedQty += rec.totalConsignedQty;
        grp.totalSoldQty += rec.totalSoldQty;
        grp.totalReturnedQty += rec.totalReturnedQty;
        grp.totalRemainingQty += rec.totalRemainingQty;
        grp.totalNetReceivable += rec.netReceivableAmount;
        grp.totalPaid += rec.amountPaid;
        grp.totalRemainingPayment += rec.remainingPayment;
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
      return a.partnerName.localeCompare(b.partnerName, 'id');
    });
  }, [filteredConsignments]);

  const salesGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        salesName: string;
        partnerNames: Set<string>;
        records: ConsignmentRecord[];
        activeCount: number;
        settledCount: number;
        totalConsignedQty: number;
        totalSoldQty: number;
        totalReturnedQty: number;
        totalRemainingQty: number;
        totalNetReceivable: number;
        totalPaid: number;
        totalRemainingPayment: number;
      }
    >();

    for (const rec of filteredConsignments) {
      const cleanSales = rec.salesName.trim() || 'Tanpa Nama Sales';
      const key = cleanSales.toLowerCase();
      let grp = map.get(key);
      if (!grp) {
        grp = {
          key,
          salesName: cleanSales,
          partnerNames: new Set<string>(),
          records: [],
          activeCount: 0,
          settledCount: 0,
          totalConsignedQty: 0,
          totalSoldQty: 0,
          totalReturnedQty: 0,
          totalRemainingQty: 0,
          totalNetReceivable: 0,
          totalPaid: 0,
          totalRemainingPayment: 0,
        };
        map.set(key, grp);
      }
      grp.records.push(rec);
      if (rec.partnerStoreName.trim()) grp.partnerNames.add(rec.partnerStoreName.trim());
      if (rec.status !== 'voided') {
        if (rec.status === 'settled') grp.settledCount += 1;
        else grp.activeCount += 1;
        grp.totalConsignedQty += rec.totalConsignedQty;
        grp.totalSoldQty += rec.totalSoldQty;
        grp.totalReturnedQty += rec.totalReturnedQty;
        grp.totalRemainingQty += rec.totalRemainingQty;
        grp.totalNetReceivable += rec.netReceivableAmount;
        grp.totalPaid += rec.amountPaid;
        grp.totalRemainingPayment += rec.remainingPayment;
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
      return a.salesName.localeCompare(b.salesName, 'id');
    });
  }, [filteredConsignments]);

  const toggleGroupExpand = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  useEffect(() => {
    setCurrentPage(1);
  }, [search, partnerFilter, salesFilter, statusFilter, viewMode]);

  useEffect(() => {
    const valid = new Set(consignments.map((c) => c.id));
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }, [consignments]);

  const totalPages = Math.max(1, Math.ceil(filteredConsignments.length / DEFAULT_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * DEFAULT_PAGE_SIZE;
    return filteredConsignments.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredConsignments, safePage]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allOnPageSelected =
    paginatedRows.length > 0 && paginatedRows.every((r) => selectedSet.has(r.id));
  const someOnPageSelected =
    !allOnPageSelected && paginatedRows.some((r) => selectedSet.has(r.id));

  // KPI Metrics (excluding voided)
  const kpi = useMemo(() => {
    const valid = consignments.filter((c) => c.status !== 'voided');
    const open = valid.filter((c) => c.status === 'active' || c.status === 'partial');
    const partnerSet = new Set(open.map((c) => c.partnerStoreName.toLowerCase()));
    const circulatingValue = valid.reduce(
      (sum, rec) =>
        sum + rec.items.reduce((s, it) => s + Math.round(it.qtyRemaining * it.unitPrice), 0),
      0
    );
    const circulatingQty = valid.reduce((sum, rec) => sum + rec.totalRemainingQty, 0);
    const totalSoldValue = valid.reduce((sum, rec) => sum + rec.netReceivableAmount, 0);
    const totalPaid = valid.reduce((sum, rec) => sum + rec.amountPaid, 0);
    const totalReturnedQty = valid.reduce((sum, rec) => sum + rec.totalReturnedQty, 0);
    const totalRemainingPay = valid.reduce((sum, rec) => sum + rec.remainingPayment, 0);
    return {
      openCount: open.length,
      partnerCount: partnerSet.size,
      circulatingValue,
      circulatingQty,
      totalSoldValue,
      totalPaid,
      totalReturnedQty,
      totalRemainingPay,
    };
  }, [consignments]);

  const matchedProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return activeProducts.slice(0, 12);
    return activeProducts
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      )
      .slice(0, 14);
  }, [activeProducts, productQuery]);

  const swapMatchedProducts = useMemo(() => {
    const q = swapQuery.trim().toLowerCase();
    if (!q) return activeProducts.slice(0, 12);
    return activeProducts
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [activeProducts, swapQuery]);

  // Live stock projection maps for Create / Edit modal (accounting for stock already held by editingRecord)
  const originalHeldByProduct = useMemo(() => {
    const map = new Map<string, number>();
    if (!editingRecord || editingRecord.branchId !== formBranchId) return map;
    for (const it of editingRecord.items) {
      const held = Math.max(0, (it.qtyConsigned - it.qtyReturned) * (it.baseQtyMultiplier || 1));
      map.set(it.productId, (map.get(it.productId) || 0) + held);
    }
    return map;
  }, [editingRecord, formBranchId]);

  const draftHeldByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of formItems) {
      const held = Math.max(0, (Number(it.qty) - (it.qtyReturned || 0)) * (it.baseQtyMultiplier || 1));
      map.set(it.productId, (map.get(it.productId) || 0) + held);
    }
    return map;
  }, [formItems]);

  const createTotalQty = useMemo(
    () => formItems.reduce((sum, it) => sum + (Number(it.qty) || 0), 0),
    [formItems]
  );
  const createTotalValue = useMemo(
    () => formItems.reduce((sum, it) => sum + Math.round((Number(it.qty) || 0) * (Number(it.unitPrice) || 0)), 0),
    [formItems]
  );

  // Live preview for Visit / Settlement modal
  const visitPreview = useMemo(() => {
    if (!visitTarget) {
      return {
        newSoldQty: 0,
        newReturnedQty: 0,
        newReturnedBaseQty: 0,
        newSoldGross: 0,
        projectedGross: 0,
        projectedCommission: 0,
        projectedNet: 0,
        projectedRemainingPay: 0,
        projectedRemainingGoods: 0,
      };
    }
    let newSoldQty = 0;
    let newReturnedQty = 0;
    let newReturnedBaseQty = 0;
    let newSoldGross = 0;

    for (const item of visitTarget.items) {
      const row = visitRows[item.id] || { soldDelta: 0, returnedDelta: 0 };
      const s = Math.max(0, Math.round(Number(row.soldDelta) || 0));
      const r = Math.max(0, Math.round(Number(row.returnedDelta) || 0));
      newSoldQty += s;
      newReturnedQty += r;
      newReturnedBaseQty += r * (item.baseQtyMultiplier || 1);
      newSoldGross += Math.round(s * item.unitPrice);
    }

    const projectedGross = visitTarget.grossSoldAmount + newSoldGross;
    const pct = Math.max(0, Math.min(100, Number(visitCommissionPct) || 0));
    const projectedCommission = Math.round((projectedGross * pct) / 100);
    const projectedNet = Math.max(0, projectedGross - projectedCommission);
    const projectedRemainingPay = Math.max(
      0,
      projectedNet - (visitTarget.amountPaid + (Math.max(0, Number(visitPaymentReceived) || 0)))
    );
    const projectedRemainingGoods = Math.max(
      0,
      visitTarget.totalRemainingQty - newSoldQty - newReturnedQty
    );

    return {
      newSoldQty,
      newReturnedQty,
      newReturnedBaseQty,
      newSoldGross,
      projectedGross,
      projectedCommission,
      projectedNet,
      projectedRemainingPay,
      projectedRemainingGoods,
    };
  }, [visitTarget, visitRows, visitCommissionPct, visitPaymentReceived]);

  const openCreateModal = (prefill?: {
    partnerName?: string;
    partnerPhone?: string;
    partnerAddress?: string;
    salesName?: string;
  }) => {
    const today = new Date();
    const nextCheck = new Date(today.getTime() + 14 * 86400 * 1000);
    setEditingRecord(null);
    setFormBranchId(activeBranch.id);
    setFormDate(today.toISOString().slice(0, 10));
    setFormDueDate(nextCheck.toISOString().slice(0, 10));
    setFormPartnerName(prefill?.partnerName || '');
    setFormPartnerPhone(prefill?.partnerPhone || '');
    setFormPartnerAddress(prefill?.partnerAddress || '');
    const matchedMember = prefill?.partnerName
      ? members.find((m) => m.name.toLowerCase() === prefill.partnerName?.trim().toLowerCase())
      : undefined;
    setFormPartnerMemberId(matchedMember?.id || '');
    setFormSalesName(prefill?.salesName || uniqueSalesNames[0] || '');
    setFormCommissionPct(0);
    setFormNotes('');
    setFormItems([]);
    setProductQuery('');
    setProductPickerOpen(false);
    setSwappingRowId(null);
    setSwapQuery('');
    setCreateError(null);
    setCreateOpen(true);
  };

  const openEditModal = (rec: ConsignmentRecord) => {
    setEditingRecord(rec);
    setFormBranchId(rec.branchId || activeBranch.id);
    setFormDate(rec.consignmentDate.slice(0, 10));
    setFormDueDate(rec.dueDate ? rec.dueDate.slice(0, 10) : '');
    setFormPartnerName(rec.partnerStoreName);
    setFormPartnerPhone(rec.partnerPhone || '');
    setFormPartnerAddress(rec.partnerAddress || '');
    setFormPartnerMemberId(rec.partnerMemberId || '');
    setFormSalesName(rec.salesName || '');
    setFormCommissionPct(rec.commissionPercent || 0);
    setFormNotes(rec.notes || '');
    setFormItems(
      rec.items.map((it) => ({
        id: it.id,
        existingItemId: it.id,
        productId: it.productId,
        sku: it.sku,
        name: it.name,
        qty: it.qtyConsigned,
        qtySold: it.qtySold,
        qtyReturned: it.qtyReturned,
        unit: it.unit,
        baseQtyMultiplier: it.baseQtyMultiplier || 1,
        unitPrice: it.unitPrice,
      }))
    );
    setProductQuery('');
    setProductPickerOpen(false);
    setSwappingRowId(null);
    setSwapQuery('');
    setCreateError(null);
    setCreateOpen(true);
  };

  const swapItemProduct = (rowId: string, prod: Product) => {
    const defaultPrice =
      prod.priceWholesale > 0
        ? prod.priceWholesale
        : prod.priceGold > 0
          ? prod.priceGold
          : prod.priceRetail;
    setFormItems((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              productId: prod.id,
              sku: prod.sku,
              name: prod.name,
              unit: (prod.unit || 'PCS').toUpperCase(),
              baseQtyMultiplier: 1,
              unitPrice: defaultPrice,
            }
          : row
      )
    );
    setSwappingRowId(null);
    setSwapQuery('');
  };

  const addProductToConsignment = (prod: Product) => {
    const defaultPrice =
      prod.priceWholesale > 0
        ? prod.priceWholesale
        : prod.priceGold > 0
          ? prod.priceGold
          : prod.priceRetail;
    setFormItems((prev) => {
      const idx = prev.findIndex(
        (it) => it.productId === prod.id && it.baseQtyMultiplier === 1
      );
      if (idx >= 0) {
        return prev.map((it, i) => (i === idx ? { ...it, qty: it.qty + 1 } : it));
      }
      return [
        ...prev,
        {
          id: makeLocalId('ci'),
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          qty: 1,
          unit: (prod.unit || 'PCS').toUpperCase(),
          baseQtyMultiplier: 1,
          unitPrice: defaultPrice,
        },
      ];
    });
    setProductQuery('');
  };

  const handleSaveCreate = async (printAfterSave: boolean) => {
    setCreating(true);
    setCreateError(null);
    try {
      const targetBranchId = isBranchLocked ? activeBranch.id : formBranchId;
      let savedConsignment: ConsignmentRecord;

      if (editingRecord) {
        const { consignment } = await updateConsignmentApi(editingRecord.id, {
          branchId: targetBranchId,
          consignmentDate: formDate,
          dueDate: formDueDate || undefined,
          partnerStoreName: formPartnerName.trim(),
          partnerPhone: formPartnerPhone.trim(),
          partnerAddress: formPartnerAddress.trim(),
          partnerMemberId: formPartnerMemberId || undefined,
          salesName: formSalesName.trim(),
          commissionPercent: formCommissionPct,
          notes: formNotes.trim(),
          items: formItems.map((it) => ({
            id: it.existingItemId,
            productId: it.productId,
            qtyConsigned: it.qty,
            unit: it.unit,
            baseQtyMultiplier: it.baseQtyMultiplier,
            unitPrice: it.unitPrice,
          })),
        });
        savedConsignment = consignment;
      } else {
        const { consignment } = await createConsignmentApi({
          branchId: targetBranchId,
          consignmentDate: formDate,
          dueDate: formDueDate || undefined,
          partnerStoreName: formPartnerName.trim(),
          partnerPhone: formPartnerPhone.trim(),
          partnerAddress: formPartnerAddress.trim(),
          partnerMemberId: formPartnerMemberId || undefined,
          salesName: formSalesName.trim(),
          commissionPercent: formCommissionPct,
          notes: formNotes.trim(),
          items: formItems.map((it) => ({
            productId: it.productId,
            qtyConsigned: it.qty,
            unit: it.unit,
            baseQtyMultiplier: it.baseQtyMultiplier,
            unitPrice: it.unitPrice,
          })),
        });
        savedConsignment = consignment;
      }

      await onRefreshState();
      setCreateOpen(false);
      setEditingRecord(null);
      setNotice({
        type: 'ok',
        text: editingRecord
          ? `Nota konsinyasi ${savedConsignment.consignmentNumber} (${savedConsignment.partnerStoreName}) diperbarui & selisih stok cabang otomatis disesuaikan.`
          : `Titipan ${savedConsignment.consignmentNumber} ke ${savedConsignment.partnerStoreName} (Sales: ${savedConsignment.salesName}) disimpan & stok cabang otomatis terpotong.`,
      });
      if (printAfterSave) {
        exportConsignmentPdf(store, savedConsignment, 'delivery');
      }
    } catch (err) {
      setCreateError(
        err instanceof Error
          ? err.message
          : editingRecord
            ? 'Gagal memperbarui nota konsinyasi.'
            : 'Gagal menyimpan titipan konsinyasi.'
      );
    } finally {
      setCreating(false);
    }
  };

  const openVisitModal = (rec: ConsignmentRecord, autoFillPayRemaining = false) => {
    const initialRows: Record<string, VisitDraftRow> = {};
    rec.items.forEach((it) => {
      initialRows[it.id] = { soldDelta: 0, returnedDelta: 0 };
    });
    setVisitTarget(rec);
    setVisitRows(initialRows);
    setVisitSalesName(rec.salesName || operatorName);
    setVisitCommissionPct(rec.commissionPercent || 0);
    setVisitPaymentReceived(autoFillPayRemaining ? Math.max(0, rec.remainingPayment) : 0);
    setVisitPaymentMethod('cash');
    setVisitNote(autoFillPayRemaining && rec.totalRemainingQty === 0 ? 'Pelunasan konsinyasi' : '');
    setVisitError(null);
  };

  const applyQuickReturnAllRemaining = (autoFillPayment = false) => {
    if (!visitTarget) return;
    const next: Record<string, VisitDraftRow> = {};
    visitTarget.items.forEach((it) => {
      next[it.id] = { soldDelta: 0, returnedDelta: it.qtyRemaining };
    });
    setVisitRows(next);
    if (autoFillPayment) {
      const pct = Math.max(0, Math.min(100, Number(visitCommissionPct) || 0));
      const net = Math.max(
        0,
        visitTarget.grossSoldAmount - Math.round((visitTarget.grossSoldAmount * pct) / 100)
      );
      setVisitPaymentReceived(Math.max(0, net - visitTarget.amountPaid));
      if (!visitNote.trim()) setVisitNote('Tarik sisa ke stok & pelunasan konsinyasi');
    }
  };

  const applyQuickSoldAllRemaining = (autoFillPayment = false) => {
    if (!visitTarget) return;
    const next: Record<string, VisitDraftRow> = {};
    let addedGross = 0;
    visitTarget.items.forEach((it) => {
      next[it.id] = { soldDelta: it.qtyRemaining, returnedDelta: 0 };
      addedGross += Math.round(it.qtyRemaining * it.unitPrice);
    });
    setVisitRows(next);
    if (autoFillPayment) {
      const projectedGross = visitTarget.grossSoldAmount + addedGross;
      const pct = Math.max(0, Math.min(100, Number(visitCommissionPct) || 0));
      const net = Math.max(0, projectedGross - Math.round((projectedGross * pct) / 100));
      setVisitPaymentReceived(Math.max(0, net - visitTarget.amountPaid));
      if (!visitNote.trim()) setVisitNote('Semua terjual & pelunasan konsinyasi');
    }
  };

  const handleSaveVisit = async (printSettlementPdf: boolean) => {
    if (!visitTarget) return;
    setVisitSaving(true);
    setVisitError(null);
    try {
      const itemUpdates = visitTarget.items.map((it) => ({
        itemId: it.id,
        soldDelta: visitRows[it.id]?.soldDelta || 0,
        returnedDelta: visitRows[it.id]?.returnedDelta || 0,
      }));
      const { consignment, restoredBaseQty } = await settleConsignmentVisitApi(visitTarget.id, {
        salesName: visitSalesName.trim() || visitTarget.salesName,
        commissionPercent: visitCommissionPct,
        paymentReceived: visitPaymentReceived,
        paymentMethod: visitPaymentMethod,
        note: visitNote.trim(),
        itemUpdates,
      });
      await onRefreshState();
      setVisitTarget(null);
      const returnMsg =
        restoredBaseQty > 0
          ? ` ${formatNumber(restoredBaseQty)} unit barang kembali otomatis masuk ke stok cabang.`
          : '';
      setNotice({
        type: 'ok',
        text: `Kunjungan sales untuk ${consignment.partnerStoreName} (${consignment.consignmentNumber}) tercatat.${returnMsg}`,
      });
      if (printSettlementPdf) {
        exportConsignmentPdf(store, consignment, 'settlement');
      }
    } catch (err) {
      setVisitError(
        err instanceof Error ? err.message : 'Gagal menyimpan laporan kunjungan konsinyasi.'
      );
    } finally {
      setVisitSaving(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!confirmVoidRecord) return;
    try {
      const { consignment, restoredBaseQty } = await voidConsignmentApi(confirmVoidRecord.id);
      setConfirmVoidRecord(null);
      await onRefreshState();
      setNotice({
        type: 'ok',
        text: `Nota ${consignment.consignmentNumber} dibatalkan & ${formatNumber(restoredBaseQty)} unit sisa titipan dikembalikan ke stok toko.`,
      });
    } catch (err) {
      setConfirmVoidRecord(null);
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membatalkan nota konsinyasi.',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteRecord) return;
    try {
      await deleteConsignmentApi(confirmDeleteRecord.id);
      setConfirmDeleteRecord(null);
      await onRefreshState();
      setNotice({
        type: 'ok',
        text: `Nota konsinyasi ${confirmDeleteRecord.consignmentNumber} dihapus (sisa barang otomatis dikembalikan ke stok toko).`,
      });
    } catch (err) {
      setConfirmDeleteRecord(null);
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus nota konsinyasi.',
      });
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectIds = (ids: string[]) => {
    if (ids.length === 0) return;
    const allSelected = ids.every((id) => selectedSet.has(id));
    if (allSelected) {
      const removeSet = new Set(ids);
      setSelectedIds((prev) => prev.filter((id) => !removeSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const allFilteredSelected =
    filteredConsignments.length > 0 &&
    filteredConsignments.every((r) => selectedSet.has(r.id));
  const someFilteredSelected =
    !allFilteredSelected && filteredConsignments.some((r) => selectedSet.has(r.id));

  const toggleSelectPage = () => {
    const pageIds = paginatedRows.map((r) => r.id);
    if (allOnPageSelected) {
      const set = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !set.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const res = await bulkDeleteConsignmentsApi(selectedIds);
      setSelectedIds([]);
      setBulkConfirmOpen(false);
      await onRefreshState();
      setNotice({
        type: 'ok',
        text: `${formatNumber(res.deletedCount)} nota konsinyasi dihapus dan seluruh sisa titipan dikembalikan ke stok toko.`,
      });
    } catch (err) {
      setBulkConfirmOpen(false);
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus nota konsinyasi terpilih.',
      });
    } finally {
      setBulkDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 font-[var(--font-display)]">
            Konsinyasi / Titip Jual Toko Mitra
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Catat titipan aksesoris &amp; barang yang diantar sales ke toko-toko kecil. Stok otomatis keluar saat dititipkan dan barang yang kembali otomatis masuk stok lagi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {onOpenReport && (
            <button
              type="button"
              onClick={onOpenReport}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 px-3.5 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 whitespace-nowrap cursor-pointer"
            >
              <BarChart3 className="h-4 w-4 text-brand-700 dark:text-brand-400" />
              Laporan Konsinyasi
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="inline-flex items-center gap-2 rounded-xl bg-brand-700 hover:bg-brand-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Titip Barang Baru (Drop Sales)
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 ${
            notice.type === 'ok'
              ? 'border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 text-brand-800 dark:text-brand-200'
              : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Nota Titip Berjalan</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(kpi.openCount)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Di {formatNumber(kpi.partnerCount)} toko mitra aktif
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Nilai Barang Beredar</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-brand-700 dark:text-brand-500 mt-1 truncate">
            {formatRupiah(kpi.circulatingValue)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Sisa {formatNumber(kpi.circulatingQty)} item di toko mitra
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Terjual &amp; Setoran Masuk</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1 truncate">
            {formatRupiah(kpi.totalPaid)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums truncate">
            Hak setoran: {formatRupiah(kpi.totalSoldValue)}
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Retur Masuk &amp; Sisa Tagihan</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1 truncate">
            {formatRupiah(kpi.totalRemainingPay)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Kembali ke stok: {formatNumber(kpi.totalReturnedQty)} item
          </p>
        </div>
      </div>

      {/* View Switcher & Filters */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Mode Tampilan: Per Mitra / Per Sales / Semua Nota */}
          <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl self-start">
            <button
              type="button"
              onClick={() => setViewMode('partner')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'partner'
                  ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Store className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
              Per Toko Mitra ({partnerGroups.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('sales')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'sales'
                  ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Truck className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
              Per Sales ({salesGroups.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400" />
              Semua Nota ({filteredConsignments.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'active', 'partial', 'settled', 'voided'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-brand-700 text-white'
                    : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                }`}
              >
                {st === 'all' ? 'Semua' : CONSIGNMENT_STATUS_LABELS[st]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col md:flex-row gap-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-800/70">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama toko mitra, nama sales, nomor nota, atau nama barang..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-xl focus:outline-none focus:border-brand-600"
            />
          </div>

          <SearchableSelect
            value={partnerFilter}
            onChange={setPartnerFilter}
            options={uniquePartnerNames.map((pName) => ({
              value: pName,
              label: pName,
            }))}
            allLabel={`Semua Toko Mitra (${uniquePartnerNames.length})`}
            placeholder="Ketik nama toko mitra..."
            ariaLabel="Pilih atau ketik Toko Mitra"
            className="w-full md:w-60 shrink-0"
          />

          <SearchableSelect
            value={salesFilter}
            onChange={setSalesFilter}
            options={uniqueSalesNames.map((s) => ({
              value: s,
              label: s,
            }))}
            allLabel={`Semua Sales (${uniqueSalesNames.length})`}
            placeholder="Ketik nama sales..."
            ariaLabel="Pilih atau ketik Sales Pengantar"
            className="w-full md:w-56 shrink-0"
          />
        </div>

        {canDelete && filteredConsignments.length > 0 && (
          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/70 space-y-2">
            {viewMode !== 'list' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someFilteredSelected;
                    }}
                    onChange={() =>
                      toggleSelectIds(filteredConsignments.map((r) => r.id))
                    }
                    className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                  />
                  <span>
                    Pilih semua ({formatNumber(filteredConsignments.length)} nota konsinyasi)
                  </span>
                </label>
                {selectedIds.length > 0 && (
                  <span className="text-[11px] font-mono text-rose-600 dark:text-rose-400 font-semibold">
                    {formatNumber(selectedIds.length)} dipilih
                  </span>
                )}
              </div>
            )}

            <BulkSelectionBar
              selectedCount={selectedIds.length}
              totalSelectableCount={filteredConsignments.length}
              allOnPageSelected={viewMode === 'list' ? allOnPageSelected : allFilteredSelected}
              itemLabel="nota konsinyasi"
              deleting={bulkDeleting}
              onSelectAllFiltered={() => setSelectedIds(filteredConsignments.map((r) => r.id))}
              onClearSelection={() => setSelectedIds([])}
              onRequestDelete={() => setBulkConfirmOpen(true)}
            />
          </div>
        )}
      </div>

      {/* VIEW 1: PER TOKO MITRA */}
      {viewMode === 'partner' && (
        <div className="space-y-3">
          {partnerGroups.length === 0 ? (
            <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl py-12 px-4 text-center text-zinc-500">
              <Store className="w-8 h-8 mx-auto mb-2 text-zinc-300 dark:text-zinc-700" />
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                Belum ada transaksi konsinyasi toko mitra.
              </p>
              <p className="text-xs mt-1">
                Klik &ldquo;Titip Barang Baru (Drop Sales)&rdquo; untuk mulai mencatat titipan barang ke toko kecil.
              </p>
            </div>
          ) : (
            partnerGroups.map((grp) => {
              const isOpen =
                expandedGroups[`partner:${grp.key}`] ?? (partnerGroups.length <= 3 || partnerFilter !== 'all');
              const salesLabel = Array.from(grp.salesList).join(', ') || '-';
              const groupIds = grp.records.map((r) => r.id);
              const allGrpSelected =
                groupIds.length > 0 && groupIds.every((id) => selectedSet.has(id));
              const someGrpSelected =
                !allGrpSelected && groupIds.some((id) => selectedSet.has(id));
              return (
                <div
                  key={grp.key}
                  className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden"
                >
                  <div className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-zinc-50/60 dark:bg-zinc-900/40">
                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                      {canDelete && (
                        <input
                          type="checkbox"
                          aria-label={`Pilih semua nota ${grp.partnerName}`}
                          checked={allGrpSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someGrpSelected;
                          }}
                          onChange={() => toggleSelectIds(groupIds)}
                          className="mt-1 h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer shrink-0"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => toggleGroupExpand(`partner:${grp.key}`)}
                        className="flex items-start gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="mt-0.5 text-zinc-400">
                          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Store className="w-4 h-4 text-brand-700 dark:text-brand-400 shrink-0" />
                            <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                              {grp.partnerName}
                            </span>
                          <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                            {grp.records.length} nota
                          </span>
                          {grp.activeCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                              {grp.activeCount} berjalan
                            </span>
                          )}
                          {grp.settledCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              {grp.settledCount} selesai/lunas
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                          <span className="text-brand-700 dark:text-brand-400 font-medium">
                            Sales: {salesLabel}
                          </span>
                          {grp.phone && <span>· {grp.phone}</span>}
                          {grp.address && <span>· {grp.address}</span>}
                        </div>
                      </div>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 lg:gap-4 shrink-0">
                      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                        <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200">
                          Titip {formatNumber(grp.totalConsignedQty)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                          Laku {formatNumber(grp.totalSoldQty)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300">
                          Retur {formatNumber(grp.totalReturnedQty)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold">
                          Sisa {formatNumber(grp.totalRemainingQty)}
                        </span>
                      </div>

                      <div className="text-right font-mono tabular-nums text-xs">
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          Setor: {formatRupiah(grp.totalPaid)}
                        </div>
                        {grp.totalRemainingPayment > 0 && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                            Kurang: {formatRupiah(grp.totalRemainingPayment)}
                          </div>
                        )}
                      </div>

                      {canManage && (
                        <button
                          type="button"
                          onClick={() =>
                            openCreateModal({
                              partnerName: grp.partnerName,
                              partnerPhone: grp.phone,
                              partnerAddress: grp.address,
                              salesName: Array.from(grp.salesList)[0] || '',
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 text-brand-800 dark:text-brand-200 text-xs font-semibold hover:bg-brand-100 dark:hover:bg-brand-900/40 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Titip Lagi
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="overflow-x-auto border-t border-zinc-200/80 dark:border-zinc-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400">
                            {canDelete && (
                              <th className="py-2.5 pl-4 pr-1 w-9">
                                <input
                                  type="checkbox"
                                  aria-label={`Pilih semua nota ${grp.partnerName}`}
                                  checked={allGrpSelected}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someGrpSelected;
                                  }}
                                  onChange={() => toggleSelectIds(groupIds)}
                                  className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                />
                              </th>
                            )}
                            <th className="py-2.5 px-4">Nota &amp; Tanggal</th>
                            <th className="py-2.5 px-3">Sales &amp; Barang</th>
                            <th className="py-2.5 px-3 text-center">Titip / Laku / Retur / Sisa</th>
                            <th className="py-2.5 px-3 text-right">Setoran &amp; Kurang</th>
                            <th className="py-2.5 px-3 text-center">Status</th>
                            <th className="py-2.5 px-4 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {grp.records.map((rec) => {
                            const isSelected = selectedSet.has(rec.id);
                            return (
                            <tr
                              key={rec.id}
                              className={
                                isSelected
                                  ? 'bg-rose-50/50 dark:bg-rose-950/20'
                                  : 'hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40'
                              }
                            >
                              {canDelete && (
                                <td className="py-2.5 pl-4 pr-1 align-top w-9">
                                  <input
                                    type="checkbox"
                                    aria-label={`Pilih nota ${rec.consignmentNumber}`}
                                    checked={isSelected}
                                    onChange={() => toggleSelectOne(rec.id)}
                                    className="mt-0.5 h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                  />
                                </td>
                              )}
                              <td className="py-2.5 px-4 align-top">
                                <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                                  {rec.consignmentNumber}
                                </div>
                                <div className="text-[11px] text-zinc-500 font-mono mt-0.5">
                                  {formatDateShort(rec.consignmentDate)}
                                  {rec.dueDate ? ` · Cek: ${formatDateShort(rec.dueDate)}` : ''}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <div className="font-medium text-brand-700 dark:text-brand-400">
                                  Sales: {rec.salesName}
                                </div>
                                <div className="text-[11px] text-zinc-500 mt-0.5 truncate max-w-[260px]">
                                  {rec.items.map((it) => `${it.name} (${it.qtyConsigned})`).join(', ')}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top text-center font-mono tabular-nums text-[11px]">
                                {formatNumber(rec.totalConsignedQty)} /{' '}
                                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                  {formatNumber(rec.totalSoldQty)}
                                </span>{' '}
                                /{' '}
                                <span className="text-sky-700 dark:text-sky-400">
                                  {formatNumber(rec.totalReturnedQty)}
                                </span>{' '}
                                /{' '}
                                <span className="text-amber-700 dark:text-amber-400 font-bold">
                                  {formatNumber(rec.totalRemainingQty)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums">
                                <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                  {formatRupiah(rec.netReceivableAmount)}
                                </div>
                                <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                                  Disetor: {formatRupiah(rec.amountPaid)}
                                </div>
                                {rec.remainingPayment > 0 && (
                                  <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                                    Kurang: {formatRupiah(rec.remainingPayment)}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top text-center">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusBadgeClass(
                                    rec.status
                                  )}`}
                                >
                                  {CONSIGNMENT_STATUS_LABELS[rec.status]}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 align-top text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {canManage && rec.status !== 'voided' && rec.status !== 'settled' && (
                                    <button
                                      type="button"
                                      onClick={() => openVisitModal(rec, true)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                                      title="Lunasi & selesaikan nota konsinyasi ini"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Selesai / Lunas
                                    </button>
                                  )}
                                  {canManage && rec.status !== 'voided' && (
                                    <button
                                      type="button"
                                      onClick={() => openVisitModal(rec, false)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <ClipboardCheck className="w-3.5 h-3.5" />
                                      Cek / Retur
                                    </button>
                                  )}
                                  {canManage && rec.status !== 'voided' && (
                                    <button
                                      type="button"
                                      onClick={() => openEditModal(rec)}
                                      className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                      title="Edit nota konsinyasi (ubah qty / ganti barang / info)"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => exportConsignmentPdf(store, rec, 'delivery')}
                                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                    title="Cetak Surat Titip (PDF)"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => exportConsignmentPdf(store, rec, 'settlement')}
                                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                    title="Cetak Rekap Setoran (PDF)"
                                  >
                                    <FileText className="w-3.5 h-3.5" />
                                  </button>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteRecord(rec)}
                                      className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-400 hover:text-rose-600 cursor-pointer"
                                      title="Hapus nota"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* VIEW 2: PER SALES PENGANTAR */}
      {viewMode === 'sales' && (
        <div className="space-y-3">
          {salesGroups.length === 0 ? (
            <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl py-12 px-4 text-center text-zinc-500">
              <Truck className="w-8 h-8 mx-auto mb-2 text-zinc-300 dark:text-zinc-700" />
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                Belum ada data titipan sales.
              </p>
            </div>
          ) : (
            salesGroups.map((grp) => {
              const isOpen =
                expandedGroups[`sales:${grp.key}`] ?? (salesGroups.length <= 3 || salesFilter !== 'all');
              const groupIds = grp.records.map((r) => r.id);
              const allGrpSelected =
                groupIds.length > 0 && groupIds.every((id) => selectedSet.has(id));
              const someGrpSelected =
                !allGrpSelected && groupIds.some((id) => selectedSet.has(id));
              return (
                <div
                  key={grp.key}
                  className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden"
                >
                  <div className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-zinc-50/60 dark:bg-zinc-900/40">
                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                      {canDelete && (
                        <input
                          type="checkbox"
                          aria-label={`Pilih semua nota sales ${grp.salesName}`}
                          checked={allGrpSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someGrpSelected;
                          }}
                          onChange={() => toggleSelectIds(groupIds)}
                          className="mt-1 h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer shrink-0"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => toggleGroupExpand(`sales:${grp.key}`)}
                        className="flex items-start gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="mt-0.5 text-zinc-400">
                          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Truck className="w-4 h-4 text-brand-700 dark:text-brand-400 shrink-0" />
                            <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                              Sales: {grp.salesName}
                            </span>
                          <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                            {grp.partnerNames.size} toko mitra · {grp.records.length} nota
                          </span>
                          {grp.activeCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                              {grp.activeCount} berjalan
                            </span>
                          )}
                          {grp.settledCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              {grp.settledCount} selesai/lunas
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate max-w-2xl">
                          Mitra: {Array.from(grp.partnerNames).join(', ') || '-'}
                        </div>
                      </div>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 lg:gap-4 shrink-0">
                      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                        <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200">
                          Titip {formatNumber(grp.totalConsignedQty)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                          Laku {formatNumber(grp.totalSoldQty)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold">
                          Sisa {formatNumber(grp.totalRemainingQty)}
                        </span>
                      </div>

                      <div className="text-right font-mono tabular-nums text-xs">
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          Setor: {formatRupiah(grp.totalPaid)}
                        </div>
                        {grp.totalRemainingPayment > 0 && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                            Kurang: {formatRupiah(grp.totalRemainingPayment)}
                          </div>
                        )}
                      </div>

                      {canManage && (
                        <button
                          type="button"
                          onClick={() => openCreateModal({ salesName: grp.salesName })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 text-brand-800 dark:text-brand-200 text-xs font-semibold hover:bg-brand-100 dark:hover:bg-brand-900/40 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Drop Baru
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="overflow-x-auto border-t border-zinc-200/80 dark:border-zinc-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400">
                            {canDelete && (
                              <th className="py-2.5 pl-4 pr-1 w-9">
                                <input
                                  type="checkbox"
                                  aria-label={`Pilih semua nota sales ${grp.salesName}`}
                                  checked={allGrpSelected}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someGrpSelected;
                                  }}
                                  onChange={() => toggleSelectIds(groupIds)}
                                  className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                />
                              </th>
                            )}
                            <th className="py-2.5 px-4">Toko Mitra</th>
                            <th className="py-2.5 px-3">Nota &amp; Tanggal</th>
                            <th className="py-2.5 px-3 text-center">Titip / Laku / Retur / Sisa</th>
                            <th className="py-2.5 px-3 text-right">Setoran &amp; Kurang</th>
                            <th className="py-2.5 px-3 text-center">Status</th>
                            <th className="py-2.5 px-4 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {grp.records.map((rec) => {
                            const isSelected = selectedSet.has(rec.id);
                            return (
                            <tr
                              key={rec.id}
                              className={
                                isSelected
                                  ? 'bg-rose-50/50 dark:bg-rose-950/20'
                                  : 'hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40'
                              }
                            >
                              {canDelete && (
                                <td className="py-2.5 pl-4 pr-1 align-top w-9">
                                  <input
                                    type="checkbox"
                                    aria-label={`Pilih nota ${rec.consignmentNumber}`}
                                    checked={isSelected}
                                    onChange={() => toggleSelectOne(rec.id)}
                                    className="mt-0.5 h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                  />
                                </td>
                              )}
                              <td className="py-2.5 px-4 align-top">
                                <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                  {rec.partnerStoreName}
                                </div>
                                {rec.partnerAddress && (
                                  <div className="text-[11px] text-zinc-500 truncate max-w-[220px]">
                                    {rec.partnerAddress}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <div className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                                  {rec.consignmentNumber}
                                </div>
                                <div className="text-[11px] text-zinc-500 font-mono">
                                  {formatDateShort(rec.consignmentDate)} · {rec.items.length} item
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top text-center font-mono tabular-nums text-[11px]">
                                {formatNumber(rec.totalConsignedQty)} /{' '}
                                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                  {formatNumber(rec.totalSoldQty)}
                                </span>{' '}
                                /{' '}
                                <span className="text-sky-700 dark:text-sky-400">
                                  {formatNumber(rec.totalReturnedQty)}
                                </span>{' '}
                                /{' '}
                                <span className="text-amber-700 dark:text-amber-400 font-bold">
                                  {formatNumber(rec.totalRemainingQty)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums">
                                <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                  {formatRupiah(rec.netReceivableAmount)}
                                </div>
                                <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                                  Disetor: {formatRupiah(rec.amountPaid)}
                                </div>
                                {rec.remainingPayment > 0 && (
                                  <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                                    Kurang: {formatRupiah(rec.remainingPayment)}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top text-center">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusBadgeClass(
                                    rec.status
                                  )}`}
                                >
                                  {CONSIGNMENT_STATUS_LABELS[rec.status]}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 align-top text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {canManage && rec.status !== 'voided' && rec.status !== 'settled' && (
                                    <button
                                      type="button"
                                      onClick={() => openVisitModal(rec, true)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Selesai / Lunas
                                    </button>
                                  )}
                                  {canManage && rec.status !== 'voided' && (
                                    <button
                                      type="button"
                                      onClick={() => openVisitModal(rec, false)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <ClipboardCheck className="w-3.5 h-3.5" />
                                      Cek / Retur
                                    </button>
                                  )}
                                  {canManage && rec.status !== 'voided' && (
                                    <button
                                      type="button"
                                      onClick={() => openEditModal(rec)}
                                      className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                      title="Edit nota konsinyasi (ubah qty / ganti barang / info)"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => exportConsignmentPdf(store, rec, 'settlement')}
                                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                    title="Cetak Rekap PDF"
                                  >
                                    <FileText className="w-3.5 h-3.5" />
                                  </button>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteRecord(rec)}
                                      className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-400 hover:text-rose-600 cursor-pointer"
                                      title="Hapus nota"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* VIEW 3: FLAT TABLE SEMUA NOTA */}
      {viewMode === 'list' && (
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-50/90 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                  {canDelete && (
                    <th className="py-3 px-3 w-9 text-center">
                      <input
                        type="checkbox"
                        checked={allOnPageSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someOnPageSelected;
                        }}
                        onChange={toggleSelectPage}
                        className="h-4 w-4 rounded border-zinc-300 text-brand-700 cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="py-3 px-3">Nota &amp; Tanggal</th>
                  <th className="py-3 px-3">Toko Mitra &amp; Sales</th>
                  <th className="py-3 px-3 text-center">Titip / Laku / Kembali / Sisa</th>
                  <th className="py-3 px-3 text-right">Hak Setoran &amp; Sisa Bayar</th>
                  <th className="py-3 px-3 text-center">Status</th>
                  <th className="py-3 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={canDelete ? 7 : 6} className="py-12 px-4 text-center text-zinc-500">
                      <Store className="w-8 h-8 mx-auto mb-2 text-zinc-300 dark:text-zinc-700" />
                      <p className="font-medium text-zinc-700 dark:text-zinc-300">
                        Belum ada data konsinyasi / titip jual.
                      </p>
                      <p className="text-xs mt-1">
                        Klik &ldquo;Titip Barang Baru (Drop Sales)&rdquo; untuk mencatat barang titipan yang diantar sales ke toko kecil.
                      </p>
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((rec) => (
                    <tr
                      key={rec.id}
                      className={`hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40 ${
                        selectedSet.has(rec.id) ? 'bg-brand-50/40 dark:bg-brand-950/20' : ''
                      }`}
                    >
                      {canDelete && (
                        <td className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedSet.has(rec.id)}
                            onChange={() => toggleSelectOne(rec.id)}
                            className="h-4 w-4 rounded border-zinc-300 text-brand-700 cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="py-3 px-3 align-top">
                        <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {rec.consignmentNumber}
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-0.5 font-mono">
                          Titip: {formatDateShort(rec.consignmentDate)}
                          {rec.dueDate ? ` · Cek: ${formatDateShort(rec.dueDate)}` : ''}
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5">
                          {rec.branchName} · {rec.items.length} jenis barang
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {rec.partnerStoreName}
                        </div>
                        <div className="text-[11px] text-brand-700 dark:text-brand-400 font-medium mt-0.5 flex items-center gap-1">
                          <Truck className="w-3 h-3 shrink-0" />
                          <span>Sales: {rec.salesName}</span>
                        </div>
                        {(rec.partnerAddress || rec.partnerPhone) && (
                          <div className="text-[11px] text-zinc-500 mt-0.5 truncate max-w-[220px]">
                            {[rec.partnerPhone, rec.partnerAddress].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top">
                        <div className="flex items-center justify-center gap-1.5 font-mono tabular-nums text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200">
                            Titip {formatNumber(rec.totalConsignedQty)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                            Laku {formatNumber(rec.totalSoldQty)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300">
                            Retur {formatNumber(rec.totalReturnedQty)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold">
                            Sisa {formatNumber(rec.totalRemainingQty)}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 text-center mt-1 font-mono tabular-nums">
                          Nilai titip awal: {formatRupiah(rec.totalConsignedValue)}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top text-right font-mono tabular-nums">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {formatRupiah(rec.netReceivableAmount)}
                        </div>
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                          Disetor: {formatRupiah(rec.amountPaid)}
                        </div>
                        {rec.remainingPayment > 0 && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold mt-0.5">
                            Kurang: {formatRupiah(rec.remainingPayment)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top text-center">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-semibold ${statusBadgeClass(
                            rec.status
                          )}`}
                        >
                          {CONSIGNMENT_STATUS_LABELS[rec.status]}
                        </span>
                        {rec.visitLogs.length > 0 && (
                          <div className="text-[10px] text-zinc-400 mt-1">
                            {rec.visitLogs.length}× kunjungan sales
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {canManage && rec.status !== 'voided' && rec.status !== 'settled' && (
                            <button
                              type="button"
                              onClick={() => openVisitModal(rec, true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                              title="Lunasi & selesaikan nota konsinyasi ini"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Selesai / Lunas</span>
                            </button>
                          )}
                          {canManage && rec.status !== 'voided' && (
                            <button
                              type="button"
                              onClick={() => openVisitModal(rec, false)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-semibold cursor-pointer"
                              title="Catat barang laku, retur kembali masuk stok, dan setoran sales"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              <span>Cek / Retur</span>
                            </button>
                          )}
                          {canManage && rec.status !== 'voided' && (
                            <button
                              type="button"
                              onClick={() => openEditModal(rec)}
                              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                              title="Edit nota konsinyasi (ubah qty / ganti barang / info)"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => exportConsignmentPdf(store, rec, 'delivery')}
                            className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                            title="Cetak Surat Titip Barang (PDF)"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => exportConsignmentPdf(store, rec, 'settlement')}
                            className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                            title="Cetak Rekap Laku, Retur & Setoran (PDF)"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                          {canDelete && rec.status !== 'voided' && rec.totalRemainingQty > 0 && (
                            <button
                              type="button"
                              onClick={() => setConfirmVoidRecord(rec)}
                              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                              title="Batalkan nota & kembalikan sisa barang ke stok"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRecord(rec)}
                              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                              title="Hapus nota konsinyasi"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            currentPage={safePage}
            totalItems={filteredConsignments.length}
            pageSize={DEFAULT_PAGE_SIZE}
            onPageChange={setCurrentPage}
            itemLabel="nota konsinyasi"
          />
        </div>
      )}

      {/* MODAL 1: BUAT TITIPAN BARANG BARU (DROP SALES) */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <div>
                <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  {editingRecord
                    ? `Edit Nota Konsinyasi — ${editingRecord.consignmentNumber}`
                    : 'Buat Surat Titip Barang Konsinyasi (Drop Sales)'}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {editingRecord
                    ? 'Ubah jumlah titipan, ganti barang, atau tambah barang baru. Selisih stok cabang otomatis disesuaikan & tercatat di Mutasi Stok.'
                    : 'Pilih barang dari Master Data. Begitu disimpan, stok cabang otomatis keluar sebagai titipan konsinyasi.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setEditingRecord(null);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {createError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {createError}
                </div>
              )}

              {/* Partner & Sales Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Nama Toko Mitra / Toko Kecil *
                  </label>
                  <input
                    list="consign-known-partners"
                    value={formPartnerName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormPartnerName(val);
                      const matched = knownPartners.find(
                        (kp) => kp.name.toLowerCase() === val.trim().toLowerCase()
                      );
                      if (matched) {
                        if (!formPartnerPhone) setFormPartnerPhone(matched.phone);
                        if (!formPartnerAddress) setFormPartnerAddress(matched.address);
                        setFormPartnerMemberId(matched.memberId || '');
                      } else {
                        setFormPartnerMemberId('');
                      }
                    }}
                    placeholder="Contoh: Toko Berkah Jaya / Warung Bu Siti"
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                  <datalist id="consign-known-partners">
                    {knownPartners.map((kp) => (
                      <option key={kp.name} value={kp.name} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Nama Sales Pengantar *
                  </label>
                  <input
                    list="consign-known-sales"
                    value={formSalesName}
                    onChange={(e) => setFormSalesName(e.target.value)}
                    placeholder="Contoh: Andi / Rizki"
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                  <datalist id="consign-known-sales">
                    {uniqueSalesNames.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Cabang Pengeluaran Stok
                  </label>
                  <select
                    disabled={isBranchLocked}
                    value={formBranchId}
                    onChange={(e) => setFormBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600 disabled:opacity-60"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    No. HP / WhatsApp Toko Mitra
                  </label>
                  <input
                    value={formPartnerPhone}
                    onChange={(e) => setFormPartnerPhone(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Alamat / Lokasi Toko Mitra
                  </label>
                  <input
                    value={formPartnerAddress}
                    onChange={(e) => setFormPartnerAddress(e.target.value)}
                    placeholder="Pasar / Jalan / Desa..."
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Tanggal Titip
                  </label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Jadwal Cek / Tarik Berikutnya
                  </label>
                  <input
                    type="date"
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Komisi Toko Mitra (%) — Opsional
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={formCommissionPct || ''}
                    onChange={(e) => setFormCommissionPct(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                    placeholder="0 (jika harga sudah nett)"
                    className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                </div>
              </div>

              {/* Master Data Product Picker */}
              <div className="border-t border-zinc-200/90 dark:border-zinc-800 pt-4 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    Daftar Barang Dititipkan (Dari Master Data)
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Klik atau cari produk aksesoris/ATK dari Master Data. Stok cabang otomatis berkurang sesuai jumlah titipan.
                  </p>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={productQuery}
                    onFocus={() => setProductPickerOpen(true)}
                    onBlur={() => {
                      window.setTimeout(() => setProductPickerOpen(false), 160);
                    }}
                    onChange={(e) => {
                      setProductQuery(e.target.value);
                      setProductPickerOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && matchedProducts.length > 0) {
                        e.preventDefault();
                        addProductToConsignment(matchedProducts[0]);
                        setProductPickerOpen(false);
                      }
                    }}
                    placeholder="Klik atau ketik nama aksesoris / barang / SKU / barcode dari Master Data..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-xl focus:outline-none focus:border-brand-600"
                  />
                  {productPickerOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-20 max-h-60 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121620] shadow-lg divide-y divide-zinc-100 dark:divide-zinc-800">
                      {matchedProducts.length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-zinc-500">
                          Barang tidak ditemukan di Master Data.
                        </div>
                      ) : (
                        matchedProducts.map((p) => {
                          const branchStock = getProductBranchStock(p, formBranchId);
                          const price =
                            p.priceWholesale > 0
                              ? p.priceWholesale
                              : p.priceGold > 0
                                ? p.priceGold
                                : p.priceRetail;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                addProductToConsignment(p);
                                setProductPickerOpen(false);
                              }}
                              className="w-full px-3.5 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/70 flex items-center justify-between gap-3 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                  {p.name}
                                </div>
                                <div className="text-[11px] text-zinc-500 font-mono">
                                  {p.sku} · Stok Cabang: {formatNumber(branchStock)} {p.unit}
                                </div>
                              </div>
                              <div className="text-right shrink-0 font-mono text-xs font-semibold text-brand-700 dark:text-brand-400">
                                {formatRupiah(price)}/{p.unit}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
                  {formItems.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                      Belum ada barang dipilih. Klik kotak pencarian Master Data di atas untuk memilih aksesoris atau barang titipan.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                          <th className="py-2 px-2.5 w-8 text-center">No</th>
                          <th className="py-2 px-2">Nama Barang (Master Data)</th>
                          <th className="py-2 px-2 w-20 text-center">Qty Titip</th>
                          <th className="py-2 px-2 w-28">Satuan</th>
                          <th className="py-2 px-2 w-32 text-right">Harga Titip (Rp)</th>
                          <th className="py-2 px-2 w-28 text-right">Nilai Titip</th>
                          <th className="py-2 px-2 w-9" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                        {formItems.map((item, idx) => {
                          const prod = products.find((p) => p.id === item.productId);
                          const avail = prod ? getProductBranchStock(prod, formBranchId) : 0;
                          const origHeld = originalHeldByProduct.get(item.productId) || 0;
                          const totalNewHeld = draftHeldByProduct.get(item.productId) || 0;
                          const projected = avail + origHeld - totalNewHeld;
                          const insufficient = projected < 0;
                          const minLockedQty = (item.qtySold || 0) + (item.qtyReturned || 0);
                          const isLockedProduct = minLockedQty > 0;
                          const isSwapping = swappingRowId === item.id;

                          return (
                            <tr key={item.id}>
                              <td className="py-2 px-2.5 text-center font-mono text-zinc-500 align-top">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-2 align-top">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                                    {item.name}
                                  </span>
                                  {!isLockedProduct && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isSwapping) {
                                          setSwappingRowId(null);
                                          setSwapQuery('');
                                        } else {
                                          setSwappingRowId(item.id);
                                          setSwapQuery('');
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border border-zinc-200 dark:border-zinc-700 text-brand-700 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-950/40 cursor-pointer"
                                      title="Ganti dengan barang lain dari Master Data"
                                    >
                                      <RefreshCw className="w-2.5 h-2.5" />
                                      {isSwapping ? 'Batal Ganti' : 'Ganti Barang'}
                                    </button>
                                  )}
                                </div>
                                <div
                                  className={`text-[10px] font-mono flex items-center gap-1 mt-0.5 ${
                                    insufficient
                                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                      : 'text-zinc-500'
                                  }`}
                                >
                                  <Package className="w-3 h-3 text-brand-600 shrink-0" />
                                  <span>
                                    {item.sku} · Stok saat ini: {formatNumber(avail)} → Setelah{' '}
                                    {editingRecord ? 'edit' : 'titip'}:{' '}
                                    {formatNumber(projected)} {prod?.unit || item.unit}
                                    {insufficient ? ' (Stok tidak cukup!)' : ''}
                                  </span>
                                </div>
                                {isLockedProduct && (
                                  <div className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
                                    Sudah tercatat laku {formatNumber(item.qtySold || 0)} &amp; retur{' '}
                                    {formatNumber(item.qtyReturned || 0)} (Qty min.{' '}
                                    {formatNumber(minLockedQty)} {item.unit})
                                  </div>
                                )}
                                {isSwapping && (
                                  <div className="mt-2 rounded-lg border border-brand-200 dark:border-brand-800 bg-zinc-50 dark:bg-zinc-900/80 p-2 space-y-1.5">
                                    <input
                                      type="text"
                                      autoFocus
                                      value={swapQuery}
                                      onChange={(e) => setSwapQuery(e.target.value)}
                                      placeholder="Ketik nama barang / SKU pengganti..."
                                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 rounded-md focus:outline-none focus:border-brand-600"
                                    />
                                    <div className="max-h-40 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#121620]">
                                      {swapMatchedProducts.length === 0 ? (
                                        <div className="px-2.5 py-2 text-[11px] text-zinc-500">
                                          Barang tidak ditemukan.
                                        </div>
                                      ) : (
                                        swapMatchedProducts.map((p) => {
                                          const st = getProductBranchStock(p, formBranchId);
                                          const pr =
                                            p.priceWholesale > 0
                                              ? p.priceWholesale
                                              : p.priceGold > 0
                                                ? p.priceGold
                                                : p.priceRetail;
                                          return (
                                            <button
                                              key={p.id}
                                              type="button"
                                              onClick={() => swapItemProduct(item.id, p)}
                                              className="w-full px-2.5 py-1.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center justify-between gap-2 cursor-pointer"
                                            >
                                              <div className="min-w-0">
                                                <div className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                                  {p.name}
                                                </div>
                                                <div className="text-[10px] font-mono text-zinc-500">
                                                  {p.sku} · Stok {formatNumber(st)} {p.unit}
                                                </div>
                                              </div>
                                              <div className="text-[11px] font-mono font-semibold text-brand-700 dark:text-brand-400 shrink-0">
                                                {formatRupiah(pr)}
                                              </div>
                                            </button>
                                          );
                                        })
                                      )}
                                    </div>
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 align-top">
                                <input
                                  type="number"
                                  min={Math.max(1, minLockedQty)}
                                  value={item.qty}
                                  onChange={(e) => {
                                    const minAllowed = Math.max(1, minLockedQty);
                                    const val = Math.max(minAllowed, Number(e.target.value) || minAllowed);
                                    setFormItems((prev) =>
                                      prev.map((row) =>
                                        row.id === item.id ? { ...row, qty: val } : row
                                      )
                                    );
                                  }}
                                  className="w-full px-2 py-1.5 text-center font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                                />
                              </td>
                              <td className="py-1.5 px-2 align-top">
                                {!isLockedProduct && prod && prod.packUnit && (prod.packConversion || 0) > 1 ? (
                                  <select
                                    value={item.baseQtyMultiplier > 1 ? 'pack' : 'base'}
                                    onChange={(e) => {
                                      const usePack = e.target.value === 'pack';
                                      const conv = prod.packConversion || 1;
                                      const basePrice =
                                        prod.priceWholesale > 0
                                          ? prod.priceWholesale
                                          : prod.priceGold > 0
                                            ? prod.priceGold
                                            : prod.priceRetail;
                                      setFormItems((prev) =>
                                        prev.map((row) =>
                                          row.id === item.id
                                            ? {
                                                ...row,
                                                unit: (usePack
                                                  ? prod.packUnit || prod.unit
                                                  : prod.unit
                                                ).toUpperCase(),
                                                baseQtyMultiplier: usePack ? conv : 1,
                                                unitPrice: usePack ? basePrice * conv : basePrice,
                                              }
                                            : row
                                        )
                                      );
                                    }}
                                    className="w-full px-2 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                                  >
                                    <option value="base">{(prod.unit || 'PCS').toUpperCase()}</option>
                                    <option value="pack">
                                      {prod.packUnit.toUpperCase()} (×{prod.packConversion})
                                    </option>
                                  </select>
                                ) : (
                                  <span className="font-mono text-zinc-600 dark:text-zinc-300 px-1 inline-block pt-1.5">
                                    {item.unit}
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 align-top">
                                <input
                                  type="number"
                                  min={0}
                                  value={item.unitPrice || ''}
                                  onChange={(e) =>
                                    setFormItems((prev) =>
                                      prev.map((row) =>
                                        row.id === item.id
                                          ? {
                                              ...row,
                                              unitPrice: Math.max(0, Number(e.target.value) || 0),
                                            }
                                          : row
                                      )
                                    )
                                  }
                                  className="w-full px-2 py-1.5 text-right font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                                />
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 align-top">
                                {formatNumber(item.qty * item.unitPrice)}
                              </td>
                              <td className="py-1.5 px-2 text-center align-top">
                                {!isLockedProduct ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (swappingRowId === item.id) setSwappingRowId(null);
                                      setFormItems((prev) => prev.filter((r) => r.id !== item.id));
                                    }}
                                    className="p-1 text-zinc-400 hover:text-rose-600 cursor-pointer"
                                    title="Hapus baris barang"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <span
                                    className="inline-block text-[10px] text-zinc-400 pt-1"
                                    title="Barang sudah ada transaksi laku/retur sehingga tidak bisa dihapus"
                                  >
                                    —
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5">
                  <input
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Catatan titipan (opsional, mis. display rak aksesoris depan)..."
                    className="flex-1 bg-transparent text-xs text-zinc-700 dark:text-zinc-300 focus:outline-none"
                  />
                  <div className="font-mono tabular-nums font-bold text-zinc-900 dark:text-zinc-100 shrink-0">
                    Total {formatNumber(createTotalQty)} item · {formatRupiah(createTotalValue)}
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setEditingRecord(null);
                }}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={() => handleSaveCreate(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {creating
                  ? 'Menyimpan...'
                  : editingRecord
                    ? 'Simpan Perubahan & Sesuaikan Stok'
                    : 'Simpan & Potong Stok'}
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={() => handleSaveCreate(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {editingRecord ? 'Simpan & Cetak Ulang Surat Titip' : 'Simpan & Cetak Surat Titip'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: KUNJUNGAN SALES — CATAT LAKU, BARANG KEMBALI MASUK STOK & SETORAN */}
      {visitTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <div>
                <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  Cek Kunjungan Sales: {visitTarget.partnerStoreName}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 font-mono">
                  {visitTarget.consignmentNumber} · Titip {formatDateShort(visitTarget.consignmentDate)} · Cabang {visitTarget.branchName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVisitTarget(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {visitError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {visitError}
                </div>
              )}

              {/* Quick actions */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Masukkan jumlah barang yang <strong>laku</strong> dan yang <strong>kembali (retur)</strong> saat kunjungan ini. Barang kembali otomatis masuk stok cabang lagi.
                </p>
                {visitTarget.totalRemainingQty > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => applyQuickReturnAllRemaining(true)}
                      className="px-2.5 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-100 dark:hover:bg-sky-900/40 cursor-pointer"
                    >
                      Tarik Semua Sisa ke Stok &amp; Lunasi
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickSoldAllRemaining(true)}
                      className="px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
                    >
                      Laku Semua Sisa &amp; Bayar Lunas
                    </button>
                  </div>
                )}
              </div>

              {/* Items breakdown table */}
              <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                      <th className="py-2.5 px-2.5">Nama Barang</th>
                      <th className="py-2.5 px-2 w-14 text-center">Titip</th>
                      <th className="py-2.5 px-2 w-16 text-center">Sdh Laku</th>
                      <th className="py-2.5 px-2 w-16 text-center">Sdh Retur</th>
                      <th className="py-2.5 px-2 w-16 text-center">Sisa</th>
                      <th className="py-2.5 px-2 w-24 text-center text-emerald-700 dark:text-emerald-400">
                        + Laku Baru
                      </th>
                      <th className="py-2.5 px-2 w-28 text-center text-sky-700 dark:text-sky-400">
                        + Kembali (Stok)
                      </th>
                      <th className="py-2.5 px-2 w-24 text-right">Harga</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {visitTarget.items.map((item) => {
                      const draft = visitRows[item.id] || { soldDelta: 0, returnedDelta: 0 };
                      const overLimit = draft.soldDelta + draft.returnedDelta > item.qtyRemaining;
                      return (
                        <tr key={item.id}>
                          <td className="py-2 px-2.5">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                              {item.name}
                            </div>
                            <div className="text-[10px] font-mono text-zinc-500">
                              {item.sku} · {item.unit}
                              {item.baseQtyMultiplier > 1 ? ` (×${item.baseQtyMultiplier})` : ''}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-center font-mono">
                            {formatNumber(item.qtyConsigned)}
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-emerald-600 dark:text-emerald-400">
                            {formatNumber(item.qtySold)}
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-sky-600 dark:text-sky-400">
                            {formatNumber(item.qtyReturned)}
                          </td>
                          <td className="py-2 px-2 text-center font-mono font-bold text-amber-700 dark:text-amber-400">
                            {formatNumber(item.qtyRemaining)}
                          </td>
                          <td className="py-1.5 px-2">
                            <input
                              type="number"
                              min={0}
                              max={item.qtyRemaining}
                              disabled={item.qtyRemaining === 0}
                              value={draft.soldDelta || ''}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                setVisitRows((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    soldDelta: val,
                                    returnedDelta: prev[item.id]?.returnedDelta || 0,
                                  },
                                }));
                              }}
                              placeholder="0"
                              className={`w-full px-2 py-1.5 text-center font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border rounded-lg disabled:opacity-40 ${
                                overLimit
                                  ? 'border-rose-500 text-rose-600'
                                  : 'border-emerald-300 dark:border-emerald-800'
                              }`}
                            />
                          </td>
                          <td className="py-1.5 px-2">
                            <input
                              type="number"
                              min={0}
                              max={item.qtyRemaining}
                              disabled={item.qtyRemaining === 0}
                              value={draft.returnedDelta || ''}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                setVisitRows((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    soldDelta: prev[item.id]?.soldDelta || 0,
                                    returnedDelta: val,
                                  },
                                }));
                              }}
                              placeholder="0"
                              className={`w-full px-2 py-1.5 text-center font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border rounded-lg disabled:opacity-40 ${
                                overLimit
                                  ? 'border-rose-500 text-rose-600'
                                  : 'border-sky-300 dark:border-sky-800'
                              }`}
                            />
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                            {formatNumber(item.unitPrice)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {visitPreview.newReturnedBaseQty > 0 && (
                <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 px-3.5 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>
                    <strong>{formatNumber(visitPreview.newReturnedBaseQty)} unit</strong> barang
                    kembali akan otomatis ditambahkan kembali ke stok cabang{' '}
                    <strong>{visitTarget.branchName}</strong> &amp; tercatat di Mutasi Stok.
                  </span>
                </div>
              )}

              {/* Payment & Settlement Summary */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Sales yang Berkunjung / Menarik
                    </label>
                    <input
                      value={visitSalesName}
                      onChange={(e) => setVisitSalesName(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Komisi Toko Mitra (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={visitCommissionPct || ''}
                      onChange={(e) =>
                        setVisitCommissionPct(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                      }
                      placeholder="0"
                      className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Setoran Uang Diterima (Rp)
                      </label>
                      {visitPreview.projectedNet - visitTarget.amountPaid > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setVisitPaymentReceived(
                              Math.max(0, visitPreview.projectedNet - visitTarget.amountPaid)
                            )
                          }
                          className="text-[11px] font-semibold text-brand-700 dark:text-brand-400 hover:underline cursor-pointer"
                        >
                          Bayar Pas ({formatNumber(Math.max(0, visitPreview.projectedNet - visitTarget.amountPaid))})
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      min={0}
                      value={visitPaymentReceived || ''}
                      onChange={(e) =>
                        setVisitPaymentReceived(Math.max(0, Number(e.target.value) || 0))
                      }
                      placeholder="0"
                      className="w-full px-3 py-2 text-xs font-mono text-right bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Metode Setoran
                    </label>
                    <select
                      value={visitPaymentMethod}
                      onChange={(e) =>
                        setVisitPaymentMethod(
                          e.target.value as Exclude<PaymentMethod, 'credit'>
                        )
                      }
                      className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                    >
                      {(['cash', 'transfer', 'qris', 'card'] as const).map((m) => (
                        <option key={m} value={m}>
                          {PAYMENT_METHOD_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Catatan Kunjungan (Opsional)
                    </label>
                    <input
                      value={visitNote}
                      onChange={(e) => setVisitNote(e.target.value)}
                      placeholder="Misal: Tarik barang kurang laku, setor laku minggu ini..."
                      className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3.5 space-y-1.5 text-xs font-mono tabular-nums">
                  <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
                    <span>Total Penjualan Bruto</span>
                    <span>{formatRupiah(visitPreview.projectedGross)}</span>
                  </div>
                  {visitCommissionPct > 0 && (
                    <div className="flex justify-between text-zinc-500">
                      <span>Komisi Toko ({visitCommissionPct}%)</span>
                      <span>- {formatRupiah(visitPreview.projectedCommission)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-semibold text-zinc-900 dark:text-zinc-100 border-t border-zinc-200 dark:border-zinc-800 pt-1.5">
                    <span>Total Hak Setoran</span>
                    <span>{formatRupiah(visitPreview.projectedNet)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span>Sudah Disetor + Kali Ini</span>
                    <span>
                      {formatRupiah(visitTarget.amountPaid + (visitPaymentReceived || 0))}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold text-amber-700 dark:text-amber-400 border-t border-zinc-200 dark:border-zinc-800 pt-1.5">
                    <span>Sisa Tagihan</span>
                    <span>{formatRupiah(visitPreview.projectedRemainingPay)}</span>
                  </div>
                  <div className="flex justify-between text-[11px] text-zinc-500 pt-1">
                    <span>Sisa Barang di Toko Mitra</span>
                    <span>{formatNumber(visitPreview.projectedRemainingGoods)} item</span>
                  </div>
                  <div
                    className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] font-sans font-semibold flex items-center gap-1.5 ${
                      visitPreview.projectedRemainingGoods === 0 &&
                      visitPreview.projectedRemainingPay === 0
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                        : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    {visitPreview.projectedRemainingGoods === 0 &&
                    visitPreview.projectedRemainingPay === 0
                      ? 'Status otomatis berubah menjadi: SELESAI / LUNAS'
                      : 'Nota akan selesai/lunas otomatis setelah sisa barang 0 & sisa tagihan Rp 0'}
                  </div>
                </div>
              </div>

              {/* Past Visit Logs */}
              {visitTarget.visitLogs.length > 0 && (
                <div className="border-t border-zinc-200/90 dark:border-zinc-800 pt-4 space-y-2">
                  <h4 className="text-xs font-bold text-zinc-700 dark:text-zinc-300">
                    Riwayat Kunjungan Sales ({visitTarget.visitLogs.length})
                  </h4>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {visitTarget.visitLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-[11px] rounded-lg border border-zinc-200/80 dark:border-zinc-800 px-3 py-2 bg-zinc-50/50 dark:bg-zinc-900/40"
                      >
                        <div>
                          <span className="font-mono text-zinc-500">
                            {formatDateShort(log.visitedAt)}
                          </span>{' '}
                          · <strong>{log.salesName}</strong>
                          {log.note ? <span className="text-zinc-500"> — {log.note}</span> : null}
                        </div>
                        <div className="font-mono tabular-nums flex items-center gap-2">
                          {log.totalSoldQty > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              Laku +{formatNumber(log.totalSoldQty)}
                            </span>
                          )}
                          {log.totalReturnedQty > 0 && (
                            <span className="text-sky-700 dark:text-sky-400">
                              Retur +{formatNumber(log.totalReturnedQty)}
                            </span>
                          )}
                          {log.paymentReceived > 0 && (
                            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                              Setor {formatRupiah(log.paymentReceived)}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVisitTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={visitSaving}
                onClick={() => handleSaveVisit(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {visitSaving ? 'Menyimpan...' : 'Simpan Kunjungan & Update Stok'}
              </button>
              <button
                type="button"
                disabled={visitSaving}
                onClick={() => handleSaveVisit(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Simpan &amp; Cetak Rekap PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Void Modal */}
      {confirmVoidRecord && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              Batalkan Nota Konsinyasi?
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Nota <strong>{confirmVoidRecord.consignmentNumber}</strong> ({confirmVoidRecord.partnerStoreName}) akan dibatalkan dan sisa{' '}
              <strong>{formatNumber(confirmVoidRecord.totalRemainingQty)} item</strong> titipan akan dikembalikan otomatis ke stok cabang{' '}
              <strong>{confirmVoidRecord.branchName}</strong>.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmVoidRecord(null)}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmVoid}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                Ya, Batalkan &amp; Kembalikan Stok
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDeleteRecord && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              Hapus Nota Konsinyasi?
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Nota <strong>{confirmDeleteRecord.consignmentNumber}</strong> ({confirmDeleteRecord.partnerStoreName}) akan dihapus permanen.
              {confirmDeleteRecord.status !== 'voided' && confirmDeleteRecord.totalRemainingQty > 0
                ? ` Sisa ${formatNumber(confirmDeleteRecord.totalRemainingQty)} item yang masih beredar otomatis dikembalikan ke stok cabang.`
                : ''}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteRecord(null)}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}

      <BulkDeleteConfirmModal
        open={bulkConfirmOpen}
        count={selectedIds.length}
        itemLabel="nota konsinyasi"
        deleting={bulkDeleting}
        description="Seluruh nota konsinyasi terpilih akan dihapus permanen, dan sisa barang titipan yang belum laku/retur otomatis dikembalikan ke stok cabang."
        onCancel={() => setBulkConfirmOpen(false)}
        onConfirm={handleBulkDelete}
      />
    </div>
  );
};
