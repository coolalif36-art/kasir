import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileText,
  GraduationCap,
  List,
  Package,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  Member,
  Product,
  SIPLAH_STATUS_LABELS,
  SiplahMarketplace,
  SiplahOrderRecord,
  SiplahOrderStatus,
  SiplahPoEntry,
  StoreConfig,
  getProductBranchStock,
} from '../types/pos';
import { formatNumber, formatRupiah } from '../lib/pricing';
import {
  SiplahOrderPayload,
  bulkDeleteSiplahOrdersApi,
  deleteSiplahOrderApi,
  saveSiplahOrderApi,
  updateSiplahOrderStatusApi,
} from '../lib/apiClient';
import { exportSiplahInvoicePdf, terbilangRupiah } from '../lib/siplahPdf';
import {
  ParsedSiplahGoodsItem,
  parseSiplahPdfFile,
} from '../lib/siplahPdfImporter';
import {
  ParsedSiplahExcelResult,
  normalizePoKey,
  normalizeSchoolKey,
  parseSiplahExcelFile,
} from '../lib/siplahExcelImporter';
import { SiplahExcelImportModal } from './SiplahExcelImportModal';
import {
  BulkDeleteConfirmModal,
  BulkSelectionBar,
  DEFAULT_PAGE_SIZE,
  TablePagination,
} from './TablePagination';
import { SearchableSelect } from './SearchableSelect';

interface SiplahViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  operatorName: string;
  products: Product[];
  members: Member[];
  siplahOrders: SiplahOrderRecord[];
  canManage: boolean;
  canDelete: boolean;
  onRefreshState: () => Promise<void>;
}

interface DraftPoRow {
  id: string;
  keterangan: string;
  serviceFeePercent: number;
  invoiceAmount: number;
  receivedAmount: number;
  picName: string;
}

interface DraftGoodsRow {
  id: string;
  productId?: string;
  sku?: string;
  name: string;
  qty: number;
  unit: string;
  baseQtyMultiplier: number;
  unitPrice: number;
  deductStock: boolean;
}

const MARKETPLACES: SiplahMarketplace[] = [
  'SIPLah Blibli',
  'SIPLah TokoLadang',
  'SIPLah PesonaEdu',
  'SIPLah Eureka',
  'SIPLah Inti',
  'SIPLah Telkom',
  'Lainnya',
];

const ROMAN_MONTHS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const SIG_PREFS_KEY = 'pos_siplah_signatures_v1';

function readSavedSignatures(): { marketing: string; accounting: string; defaultPic: string } {
  try {
    const raw = window.localStorage.getItem(SIG_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<{
        marketing: string;
        accounting: string;
        defaultPic: string;
      }>;
      return {
        marketing: parsed.marketing || '',
        accounting: parsed.accounting || '',
        defaultPic: parsed.defaultPic || '',
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { marketing: '', accounting: '', defaultPic: '' };
}

function saveSignatures(marketing: string, accounting: string, defaultPic: string): void {
  try {
    window.localStorage.setItem(
      SIG_PREFS_KEY,
      JSON.stringify({ marketing, accounting, defaultPic })
    );
  } catch {
    // Ignore storage errors
  }
}

function generateSiplahInvoiceNo(storeName: string, seq: number): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const roman = ROMAN_MONTHS[now.getMonth()] || 'I';
  const initials =
    storeName
      .replace(/^(cv\.?|pt\.?|ud\.?|toko)\s+/i, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 3)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'TOKO';
  return `${dd}${mm}${yy}${String(seq).padStart(2, '0')}/INV/${initials}/${roman}/${now.getFullYear()}`;
}


function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export const SiplahView: React.FC<SiplahViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  operatorName,
  products,
  members,
  siplahOrders,
  canManage,
  canDelete,
  onRefreshState,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SiplahOrderStatus>('all');
  const [viewMode, setViewMode] = useState<'school' | 'account' | 'list'>('school');
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [confirmDeleteOrder, setConfirmDeleteOrder] = useState<SiplahOrderRecord | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<SiplahOrderRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [formBranchId, setFormBranchId] = useState(activeBranch.id);
  const [formInvoiceNumber, setFormInvoiceNumber] = useState('');
  const [formInvoiceDate, setFormInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formMarketplace, setFormMarketplace] = useState<SiplahMarketplace>('SIPLah Blibli');
  const [formSchoolName, setFormSchoolName] = useState('');
  const [formSchoolMemberId, setFormSchoolMemberId] = useState('');
  const [formStatus, setFormStatus] = useState<SiplahOrderStatus>('sent');
  const [formPoEntries, setFormPoEntries] = useState<DraftPoRow[]>([]);
  const [formServicePpn, setFormServicePpn] = useState(0);
  const [formGoodsItems, setFormGoodsItems] = useState<DraftGoodsRow[]>([]);
  const [formGoodsPpn, setFormGoodsPpn] = useState(0);
  const [formMarketingName, setFormMarketingName] = useState('');
  const [formAccountingName, setFormAccountingName] = useState('');
  const [formNotes, setFormNotes] = useState('');

  // Product picker inside modal
  const [productQuery, setProductQuery] = useState('');
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [excelImportResult, setExcelImportResult] = useState<ParsedSiplahExcelResult | null>(null);
  const importPoFileRef = useRef<HTMLInputElement | null>(null);
  const goodsSearchInputRef = useRef<HTMLInputElement | null>(null);

  const activeProducts = useMemo(
    () =>
      products
        .filter((p) => p.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [products]
  );
  const activeBranches = useMemo(() => branches.filter((b) => b.active), [branches]);

  const uniqueSchools = useMemo(() => {
    const map = new Map<string, string>();
    for (const ord of siplahOrders) {
      const clean = ord.schoolName.trim();
      if (!clean) continue;
      const key = normalizeSchoolKey(clean);
      if (!map.has(key)) map.set(key, clean);
    }
    return Array.from(map.entries())
      .map(([key, name]) => ({ key, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }, [siplahOrders]);

  const uniqueSiplahAccounts = useMemo(() => {
    const set = new Set<string>();
    for (const ord of siplahOrders) {
      for (const po of ord.poEntries) {
        const clean = (po.picName || '').trim().toUpperCase();
        if (clean) set.add(clean);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [siplahOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return siplahOrders.filter((ord) => {
      if (statusFilter !== 'all' && ord.status !== statusFilter) return false;
      if (schoolFilter !== 'all' && normalizeSchoolKey(ord.schoolName) !== schoolFilter) {
        return false;
      }
      if (accountFilter !== 'all') {
        const hasAccount = ord.poEntries.some((po) => {
          const clean = (po.picName || '').trim().toUpperCase();
          return accountFilter === '__EMPTY__' ? !clean : clean === accountFilter;
        });
        if (!hasAccount) return false;
      }
      if (!q) return true;
      return (
        ord.invoiceNumber.toLowerCase().includes(q) ||
        ord.schoolName.toLowerCase().includes(q) ||
        ord.marketplace.toLowerCase().includes(q) ||
        ord.poEntries.some(
          (po) =>
            po.keterangan.toLowerCase().includes(q) || po.picName.toLowerCase().includes(q)
        ) ||
        ord.goodsItems.some((g) => g.name.toLowerCase().includes(q))
      );
    });
  }, [siplahOrders, search, statusFilter, schoolFilter, accountFilter]);

  const schoolGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        schoolName: string;
        orders: SiplahOrderRecord[];
        accountsSet: Set<string>;
        poCount: number;
        totalReceived: number;
        totalGoods: number;
        totalServiceFee: number;
        totalRefund: number;
        latestDate: string;
      }
    >();

    for (const ord of filteredOrders) {
      const cleanName = ord.schoolName.trim() || 'Tanpa Nama Sekolah';
      const key = normalizeSchoolKey(cleanName) || '__NO_SCHOOL__';
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          schoolName: cleanName,
          orders: [],
          accountsSet: new Set<string>(),
          poCount: 0,
          totalReceived: 0,
          totalGoods: 0,
          totalServiceFee: 0,
          totalRefund: 0,
          latestDate: ord.invoiceDate,
        };
        map.set(key, group);
      }
      group.orders.push(ord);
      if (ord.invoiceDate > group.latestDate) group.latestDate = ord.invoiceDate;
      for (const po of ord.poEntries) {
        const acc = (po.picName || '').trim().toUpperCase();
        if (acc) group.accountsSet.add(acc);
      }
      const includeInTotals = statusFilter === 'voided' || ord.status !== 'voided';
      if (includeInTotals) {
        group.poCount += ord.poEntries.length;
        group.totalReceived += ord.totalReceivedAmount;
        group.totalGoods += ord.goodsGrandTotal;
        group.totalServiceFee += ord.serviceGrandTotal;
        group.totalRefund += ord.refundAmount;
      }
    }

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        orders: [...g.orders].sort((a, b) =>
          b.invoiceDate !== a.invoiceDate
            ? b.invoiceDate.localeCompare(a.invoiceDate)
            : b.createdAt.localeCompare(a.createdAt)
        ),
        accounts: Array.from(g.accountsSet).sort((a, b) => a.localeCompare(b, 'id')),
      }))
      .sort((a, b) =>
        b.latestDate !== a.latestDate
          ? b.latestDate.localeCompare(a.latestDate)
          : a.schoolName.localeCompare(b.schoolName, 'id')
      );
  }, [filteredOrders, statusFilter]);

  const accountGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        accountName: string;
        isEmpty: boolean;
        rows: Array<{ order: SiplahOrderRecord; po: SiplahPoEntry; poIndex: number }>;
        schoolsSet: Set<string>;
        orderIds: Set<string>;
        totalInvoiceAmount: number;
        totalReceivedAmount: number;
        totalServiceFee: number;
        latestDate: string;
      }
    >();

    for (const ord of filteredOrders) {
      const includeInTotals = statusFilter === 'voided' || ord.status !== 'voided';
      ord.poEntries.forEach((po, poIndex) => {
        const cleanAcc = (po.picName || '').trim().toUpperCase();
        const key = cleanAcc || '__EMPTY__';
        if (accountFilter !== 'all' && key !== accountFilter) return;

        let group = map.get(key);
        if (!group) {
          group = {
            key,
            accountName: cleanAcc || 'Belum Ada Akun SIPLah',
            isEmpty: !cleanAcc,
            rows: [],
            schoolsSet: new Set<string>(),
            orderIds: new Set<string>(),
            totalInvoiceAmount: 0,
            totalReceivedAmount: 0,
            totalServiceFee: 0,
            latestDate: ord.invoiceDate,
          };
          map.set(key, group);
        }
        group.rows.push({ order: ord, po, poIndex });
        if (ord.schoolName.trim()) group.schoolsSet.add(ord.schoolName.trim());
        group.orderIds.add(ord.id);
        if (ord.invoiceDate > group.latestDate) group.latestDate = ord.invoiceDate;
        if (includeInTotals) {
          group.totalInvoiceAmount += po.invoiceAmount;
          group.totalReceivedAmount += po.receivedAmount;
          group.totalServiceFee += po.serviceFeeAmount;
        }
      });
    }

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        rows: [...g.rows].sort((a, b) =>
          b.order.invoiceDate !== a.order.invoiceDate
            ? b.order.invoiceDate.localeCompare(a.order.invoiceDate)
            : b.order.createdAt.localeCompare(a.order.createdAt)
        ),
        schools: Array.from(g.schoolsSet).sort((a, b) => a.localeCompare(b, 'id')),
        invoiceCount: g.orderIds.size,
      }))
      .sort((a, b) => {
        if (a.isEmpty !== b.isEmpty) return a.isEmpty ? 1 : -1;
        return b.totalReceivedAmount - a.totalReceivedAmount || a.accountName.localeCompare(b.accountName, 'id');
      });
  }, [filteredOrders, statusFilter, accountFilter]);

  const toggleGroupExpand = (groupKey: string, currentlyExpanded: boolean) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupKey]: !currentlyExpanded,
    }));
  };

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, schoolFilter, accountFilter, viewMode]);

  useEffect(() => {
    const validIds = new Set(siplahOrders.map((o) => o.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [siplahOrders]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / DEFAULT_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedOrders = useMemo(() => {
    const start = (safePage - 1) * DEFAULT_PAGE_SIZE;
    return filteredOrders.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredOrders, safePage]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allOnPageSelected =
    paginatedOrders.length > 0 && paginatedOrders.every((o) => selectedSet.has(o.id));
  const someOnPageSelected =
    !allOnPageSelected && paginatedOrders.some((o) => selectedSet.has(o.id));

  // KPI metrics (excluding voided)
  const kpi = useMemo(() => {
    const active = siplahOrders.filter((o) => o.status !== 'voided');
    return {
      count: active.length,
      poCount: active.reduce((sum, o) => sum + o.poEntries.length, 0),
      totalReceived: active.reduce((sum, o) => sum + o.totalReceivedAmount, 0),
      totalGoods: active.reduce((sum, o) => sum + o.goodsGrandTotal, 0),
      totalServiceFee: active.reduce((sum, o) => sum + o.serviceGrandTotal, 0),
      totalRefund: active.reduce((sum, o) => sum + Math.max(0, o.refundAmount), 0),
    };
  }, [siplahOrders]);

  // Live form calculations
  const formTotals = useMemo(() => {
    const totalSiplahInvoice = formPoEntries.reduce(
      (sum, po) => sum + (Number(po.invoiceAmount) || 0),
      0
    );
    const totalReceivedAmount = formPoEntries.reduce(
      (sum, po) => sum + (Number(po.receivedAmount) || 0),
      0
    );
    const totalServiceFee = formPoEntries.reduce(
      (sum, po) =>
        sum +
        Math.round(((Number(po.receivedAmount) || 0) * (Number(po.serviceFeePercent) || 0)) / 100),
      0
    );
    const serviceGrandTotal = totalServiceFee + (Number(formServicePpn) || 0);
    const goodsSubtotal = formGoodsItems.reduce(
      (sum, item) => sum + Math.round((Number(item.qty) || 0) * (Number(item.unitPrice) || 0)),
      0
    );
    const goodsGrandTotal = goodsSubtotal + (Number(formGoodsPpn) || 0);
    const refundAmount = totalReceivedAmount - goodsGrandTotal - serviceGrandTotal;
    return {
      totalSiplahInvoice,
      totalReceivedAmount,
      totalServiceFee,
      serviceGrandTotal,
      goodsSubtotal,
      goodsGrandTotal,
      refundAmount,
    };
  }, [formPoEntries, formServicePpn, formGoodsItems, formGoodsPpn]);

  const matchedProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return activeProducts.slice(0, 8);
    return activeProducts
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q)
      )
      .slice(0, 10);
  }, [activeProducts, productQuery]);

  const openCreateModal = (prefill?: {
    pos?: DraftPoRow[];
    school?: string;
    defaultAccount?: string;
    marketplace?: SiplahMarketplace;
    invoiceDate?: string;
    goods?: DraftGoodsRow[];
  }) => {
    const savedSig = readSavedSignatures();
    setEditingOrder(null);
    setFormBranchId(activeBranch.id);
    setFormInvoiceNumber(generateSiplahInvoiceNo(store.name, siplahOrders.length + 1));
    setFormInvoiceDate(prefill?.invoiceDate || new Date().toISOString().slice(0, 10));
    setFormMarketplace(prefill?.marketplace || 'SIPLah Blibli');
    setFormSchoolName(prefill?.school || '');
    const matchedMember = prefill?.school
      ? members.find((m) => m.name.toLowerCase() === prefill.school?.toLowerCase())
      : undefined;
    setFormSchoolMemberId(matchedMember?.id || '');
    setFormStatus('sent');
    setFormPoEntries(
      prefill?.pos && prefill.pos.length > 0
        ? prefill.pos
        : [
            {
              id: makeLocalId('po'),
              keterangan: '',
              serviceFeePercent: 5,
              invoiceAmount: 0,
              receivedAmount: 0,
              picName:
                prefill?.defaultAccount ||
                savedSig.defaultPic ||
                operatorName.split(' ')[0]?.toUpperCase() ||
                '',
            },
          ]
    );
    setFormServicePpn(0);
    setFormGoodsItems(prefill?.goods && prefill.goods.length > 0 ? prefill.goods : []);
    setFormGoodsPpn(0);
    setFormMarketingName(savedSig.marketing);
    setFormAccountingName(savedSig.accounting);
    setFormNotes('');
    setProductQuery('');
    setProductPickerOpen(false);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (order: SiplahOrderRecord, focusGoodsPicker = false) => {
    setEditingOrder(order);
    setFormBranchId(order.branchId || activeBranch.id);
    setFormInvoiceNumber(order.invoiceNumber);
    setFormInvoiceDate(order.invoiceDate);
    setFormMarketplace(order.marketplace);
    setFormSchoolName(order.schoolName);
    setFormSchoolMemberId(order.schoolMemberId || '');
    setFormStatus(order.status);
    setFormPoEntries(
      order.poEntries.map((po) => ({
        id: po.id,
        keterangan: po.keterangan,
        serviceFeePercent: po.serviceFeePercent,
        invoiceAmount: po.invoiceAmount,
        receivedAmount: po.receivedAmount,
        picName: po.picName,
      }))
    );
    setFormServicePpn(order.servicePpn || 0);
    setFormGoodsItems(
      order.goodsItems.map((g) => ({
        id: g.id,
        productId: g.productId,
        sku: g.sku,
        name: g.name,
        qty: g.qty,
        unit: g.unit,
        baseQtyMultiplier: g.baseQtyMultiplier || 1,
        unitPrice: g.unitPrice,
        deductStock: g.deductStock,
      }))
    );
    setFormGoodsPpn(order.goodsPpn || 0);
    setFormMarketingName(order.marketingName);
    setFormAccountingName(order.accountingName);
    setFormNotes(order.notes || '');
    setProductQuery('');
    setProductPickerOpen(focusGoodsPicker);
    setFormError(null);
    setModalOpen(true);
    if (focusGoodsPicker) {
      window.setTimeout(() => {
        goodsSearchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        goodsSearchInputRef.current?.focus();
      }, 120);
    }
  };

  const addPoRow = () => {
    const lastPic =
      formPoEntries[formPoEntries.length - 1]?.picName ||
      readSavedSignatures().defaultPic ||
      operatorName.split(' ')[0]?.toUpperCase() ||
      '';
    const lastPct = formPoEntries[formPoEntries.length - 1]?.serviceFeePercent ?? 5;
    setFormPoEntries((prev) => [
      ...prev,
      {
        id: makeLocalId('po'),
        keterangan: '',
        serviceFeePercent: lastPct,
        invoiceAmount: 0,
        receivedAmount: 0,
        picName: lastPic,
      },
    ]);
  };

  // Lookup of PO numbers already saved in active (non-voided) SIPLah orders (excluding current order when editing)
  const existingPoMap = useMemo(() => {
    const map = new Map<string, { orderId: string; invoiceNumber: string; schoolName: string }>();
    for (const ord of siplahOrders) {
      if (ord.status === 'voided') continue;
      if (editingOrder && ord.id === editingOrder.id) continue;
      for (const po of ord.poEntries || []) {
        const key = normalizePoKey(po.keterangan);
        if (key && !map.has(key)) {
          map.set(key, {
            orderId: ord.id,
            invoiceNumber: ord.invoiceNumber,
            schoolName: ord.schoolName,
          });
        }
      }
    }
    return map;
  }, [siplahOrders, editingOrder]);

  // Real-time duplicate detection per PO row in the Create/Edit modal
  const formPoConflicts = useMemo(() => {
    const conflicts: Record<
      string,
      {
        type: 'existing' | 'duplicate_in_form';
        poLabel: string;
        message: string;
      }
    > = {};
    if (formStatus === 'voided') return conflicts;

    const firstRowByKey = new Map<string, string>();
    for (const po of formPoEntries) {
      const key = normalizePoKey(po.keterangan);
      if (!key) continue;

      const existingOwner = existingPoMap.get(key);
      if (existingOwner) {
        conflicts[po.id] = {
          type: 'existing',
          poLabel: po.keterangan.trim(),
          message: `Nomor PO ini sudah diinput (${existingOwner.invoiceNumber} · ${existingOwner.schoolName})`,
        };
        continue;
      }

      if (firstRowByKey.has(key)) {
        conflicts[po.id] = {
          type: 'duplicate_in_form',
          poLabel: po.keterangan.trim(),
          message: 'Nomor PO ini sudah diinput di baris lain pada form ini',
        };
      } else {
        firstRowByKey.set(key, po.id);
      }
    }
    return conflicts;
  }, [formPoEntries, existingPoMap, formStatus]);

  const formPoConflictList = useMemo(() => Object.values(formPoConflicts), [formPoConflicts]);

  const addProductToGoods = (prod: Product) => {
    const defaultPrice = prod.priceGold > 0 ? prod.priceGold : prod.priceRetail;
    setFormGoodsItems((prev) => {
      const existingIdx = prev.findIndex(
        (g) => g.productId === prod.id && g.unit.toLowerCase() === (prod.unit || 'PCS').toLowerCase()
      );
      if (existingIdx >= 0) {
        return prev.map((g, idx) => (idx === existingIdx ? { ...g, qty: g.qty + 1 } : g));
      }
      return [
        ...prev,
        {
          id: makeLocalId('gd'),
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          qty: 1,
          unit: (prod.unit || 'PCS').toUpperCase(),
          baseQtyMultiplier: 1,
          unitPrice: defaultPrice,
          deductStock: true,
        },
      ];
    });
    setProductQuery('');
  };

  const addManualGoodsRow = () => {
    setFormGoodsItems((prev) => [
      ...prev,
      {
        id: makeLocalId('gd'),
        name: '',
        qty: 1,
        unit: 'LEMBAR',
        baseQtyMultiplier: 1,
        unitPrice: 0,
        deductStock: false,
      },
    ]);
  };

  const mapParsedPdfGoodsToDraft = (items: ParsedSiplahGoodsItem[]): DraftGoodsRow[] =>
    items.map((item) => {
      const prod = item.matchedProduct;
      if (prod) {
        const isPackUnit =
          Boolean(prod.packUnit && prod.packConversion && prod.packConversion > 1) &&
          item.unit.toLowerCase() === (prod.packUnit || '').toLowerCase();
        const masterBasePrice = prod.priceGold > 0 ? prod.priceGold : prod.priceRetail;
        const masterPrice = isPackUnit
          ? masterBasePrice * (prod.packConversion || 1)
          : masterBasePrice;
        return {
          id: makeLocalId('gd'),
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          qty: item.qty,
          unit: isPackUnit
            ? (prod.packUnit || item.unit).toUpperCase()
            : (prod.unit || item.unit || 'PCS').toUpperCase(),
          baseQtyMultiplier: isPackUnit ? prod.packConversion || 1 : 1,
          unitPrice: item.unitPrice > 0 ? item.unitPrice : masterPrice,
          deductStock: true,
        };
      }
      return {
        id: makeLocalId('gd'),
        name: item.name,
        qty: item.qty,
        unit: item.unit || 'PCS',
        baseQtyMultiplier: 1,
        unitPrice: item.unitPrice,
        deductStock: false,
      };
    });

  const linkGoodsRowToMasterProduct = (rowId: string, productId: string) => {
    const prod = activeProducts.find((p) => p.id === productId);
    if (!prod) return;
    const masterPrice = prod.priceGold > 0 ? prod.priceGold : prod.priceRetail;
    setFormGoodsItems((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const isPackUnit =
          Boolean(prod.packUnit && prod.packConversion && prod.packConversion > 1) &&
          row.unit.toLowerCase() === (prod.packUnit || '').toLowerCase();
        const conv = isPackUnit ? prod.packConversion || 1 : 1;
        return {
          ...row,
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          unit: (isPackUnit ? prod.packUnit || prod.unit : prod.unit || 'PCS').toUpperCase(),
          baseQtyMultiplier: conv,
          unitPrice: row.unitPrice > 0 ? row.unitPrice : masterPrice * conv,
          deductStock: true,
        };
      })
    );
  };

  const handleImportPoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    if (fileList.length === 0) return;
    setImportingFile(true);
    setNotice(null);
    setFormError(null);
    try {
      const savedSig = readSavedSignatures();
      const defaultPic = savedSig.defaultPic || operatorName.split(' ')[0]?.toUpperCase() || '';

      const pdfFiles = fileList.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
      const excelFiles = fileList.filter((f) => !f.name.toLowerCase().endsWith('.pdf'));

      // Smart Excel / CSV Rekap SIPLah workflow: group automatically by Nama Sekolah
      if (excelFiles.length > 0 && pdfFiles.length === 0) {
        const parsedResults: ParsedSiplahExcelResult[] = [];
        for (const file of excelFiles) {
          const res = await parseSiplahExcelFile(file, siplahOrders, defaultPic);
          parsedResults.push(res);
        }

        // Merge multiple uploaded Excel files if more than 1
        const mergedGroupsMap = new Map(
          parsedResults[0].groups.map((g) => [g.key, { ...g, pos: [...g.pos] }])
        );
        for (let i = 1; i < parsedResults.length; i += 1) {
          for (const g of parsedResults[i].groups) {
            const existing = mergedGroupsMap.get(g.key);
            if (!existing) {
              mergedGroupsMap.set(g.key, { ...g, pos: [...g.pos] });
            } else {
              existing.pos.push(...g.pos);
              existing.totalInvoiceAmount += g.totalInvoiceAmount;
              existing.totalReceivedAmount += g.totalReceivedAmount;
              existing.totalTaxAndAdmin += g.totalTaxAndAdmin;
              existing.settledCount += g.settledCount;
              existing.unsettledCount += g.unsettledCount;
              existing.newCount += g.newCount;
              existing.updateCount += g.updateCount;
              existing.duplicateCount += g.duplicateCount;
              if (g.latestDate > existing.latestDate) existing.latestDate = g.latestDate;
            }
          }
        }

        const mergedResult: ParsedSiplahExcelResult = {
          fileName:
            excelFiles.length === 1
              ? excelFiles[0].name
              : `${excelFiles.length} file Excel SIPLah`,
          detectedMarketplace: parsedResults.find((r) => r.detectedMarketplace)
            ?.detectedMarketplace,
          totalRows: parsedResults.reduce((sum, r) => sum + r.totalRows, 0),
          groups: Array.from(mergedGroupsMap.values()),
          detectedColumns: parsedResults[0].detectedColumns,
        };

        // If user is already editing a specific school's invoice modal, match that school directly
        if (modalOpen && formSchoolName.trim()) {
          const targetKey = normalizeSchoolKey(formSchoolName);
          const matchingGroup =
            mergedResult.groups.find((g) => g.key === targetKey) ||
            (mergedResult.groups.length === 1 ? mergedResult.groups[0] : undefined);

          if (matchingGroup) {
            const posToAppend: DraftPoRow[] = matchingGroup.pos.map((po) => ({
              id: makeLocalId('po'),
              keterangan: po.poNumber,
              serviceFeePercent: 5,
              invoiceAmount: po.invoiceAmount,
              receivedAmount: po.receivedAmount,
              picName: po.picName || defaultPic,
            }));
            setFormPoEntries((prev) => {
              const nonEmpty = prev.filter(
                (p) => p.keterangan.trim() || p.invoiceAmount > 0 || p.receivedAmount > 0
              );
              return [...nonEmpty, ...posToAppend];
            });
            setNotice({
              type: 'ok',
              text: `Berhasil mengimpor ${posToAppend.length} baris PO untuk ${matchingGroup.schoolName} dari ${mergedResult.fileName}.`,
            });
            return;
          }
        }

        // Open the smart grouped Excel Review & Auto-Invoice modal
        if (modalOpen) setModalOpen(false);
        setExcelImportResult(mergedResult);
        return;
      }

      // PDF (or mixed PDF + Excel) workflow
      let detectedSchool = '';
      let detectedMarketplace: SiplahMarketplace | undefined;
      let detectedDate: string | undefined;
      const importedPos: DraftPoRow[] = [];
      const importedPdfGoods: ParsedSiplahGoodsItem[] = [];
      const errors: string[] = [];

      for (const file of pdfFiles) {
        try {
          const parsed = await parseSiplahPdfFile(file, activeProducts, defaultPic);
          if (!detectedSchool && parsed.schoolName) detectedSchool = parsed.schoolName;
          if (!detectedMarketplace && parsed.marketplace) detectedMarketplace = parsed.marketplace;
          if (!detectedDate && parsed.invoiceDate) detectedDate = parsed.invoiceDate;
          for (const po of parsed.poEntries) {
            importedPos.push({
              id: makeLocalId('po'),
              keterangan: po.keterangan,
              serviceFeePercent: po.serviceFeePercent,
              invoiceAmount: po.invoiceAmount,
              receivedAmount: po.receivedAmount,
              picName: po.picName || defaultPic,
            });
          }
          if (parsed.goodsItems.length > 0) {
            importedPdfGoods.push(...parsed.goodsItems);
          }
        } catch (pdfErr) {
          errors.push(
            pdfErr instanceof Error ? pdfErr.message : `Gagal membaca PDF ${file.name}.`
          );
        }
      }

      for (const file of excelFiles) {
        try {
          const parsedExcel = await parseSiplahExcelFile(file, siplahOrders, defaultPic);
          if (!detectedMarketplace && parsedExcel.detectedMarketplace) {
            detectedMarketplace = parsedExcel.detectedMarketplace;
          }
          for (const group of parsedExcel.groups) {
            if (!detectedSchool) detectedSchool = group.schoolName;
            if (!detectedDate) detectedDate = group.latestDate;
            for (const po of group.pos) {
              importedPos.push({
                id: makeLocalId('po'),
                keterangan: po.poNumber,
                serviceFeePercent: 5,
                invoiceAmount: po.invoiceAmount,
                receivedAmount: po.receivedAmount,
                picName: po.picName || defaultPic,
              });
            }
          }
        } catch (xlErr) {
          errors.push(
            xlErr instanceof Error ? xlErr.message : `Gagal membaca Excel ${file.name}.`
          );
        }
      }

      if (importedPos.length === 0) {
        throw new Error(
          errors[0] ||
            'Tidak ditemukan data PO yang valid. Pastikan file PDF asli dari SIPLah atau Excel/CSV memiliki Nomor PO & Nominal.'
        );
      }

      // Filter out PO numbers that already exist in active SIPLah orders (or already typed in open form)
      const knownPoMap = new Map<string, { invoiceNumber: string; schoolName: string }>();
      for (const ord of siplahOrders) {
        if (ord.status === 'voided') continue;
        if (modalOpen && editingOrder && ord.id === editingOrder.id) continue;
        for (const po of ord.poEntries || []) {
          const k = normalizePoKey(po.keterangan);
          if (k && !knownPoMap.has(k)) {
            knownPoMap.set(k, { invoiceNumber: ord.invoiceNumber, schoolName: ord.schoolName });
          }
        }
      }
      if (modalOpen) {
        for (const po of formPoEntries) {
          const k = normalizePoKey(po.keterangan);
          if (k && !knownPoMap.has(k)) {
            knownPoMap.set(k, { invoiceNumber: 'Form saat ini', schoolName: formSchoolName || '-' });
          }
        }
      }

      const uniqueImportedPos: DraftPoRow[] = [];
      const skippedDuplicatePos: string[] = [];
      const seenImportedKeys = new Set<string>();
      for (const po of importedPos) {
        const k = normalizePoKey(po.keterangan);
        if (k && (knownPoMap.has(k) || seenImportedKeys.has(k))) {
          skippedDuplicatePos.push(po.keterangan.trim());
          continue;
        }
        if (k) seenImportedKeys.add(k);
        uniqueImportedPos.push(po);
      }

      if (uniqueImportedPos.length === 0) {
        const sample = skippedDuplicatePos.slice(0, 3).join(', ');
        const extra = skippedDuplicatePos.length > 3 ? ` (+${skippedDuplicatePos.length - 3} lainnya)` : '';
        throw new Error(
          `Nomor PO ini sudah diinput sebelumnya (${sample}${extra}) dan tidak bisa diinput lagi.`
        );
      }

      const mappedGoods = mapParsedPdfGoodsToDraft(importedPdfGoods);
      const matchedCount = mappedGoods.filter((g) => Boolean(g.productId)).length;

      if (modalOpen) {
        setFormPoEntries((prev) => {
          const nonEmpty = prev.filter(
            (p) => p.keterangan.trim() || p.invoiceAmount > 0 || p.receivedAmount > 0
          );
          return [...nonEmpty, ...uniqueImportedPos];
        });
        if (!formSchoolName.trim() && detectedSchool) {
          setFormSchoolName(detectedSchool);
        }
        if (detectedMarketplace) {
          setFormMarketplace(detectedMarketplace);
        }
        if (mappedGoods.length > 0) {
          setFormGoodsItems((prev) => [...prev, ...mappedGoods]);
        }
      } else {
        openCreateModal({
          pos: uniqueImportedPos,
          school: detectedSchool,
          marketplace: detectedMarketplace,
          invoiceDate: detectedDate,
          goods: mappedGoods,
        });
      }

      const fileSummary =
        fileList.length === 1 ? fileList[0].name : `${fileList.length} file`;
      const goodsHint =
        mappedGoods.length > 0
          ? ` ${mappedGoods.length} barang otomatis terisi (${matchedCount} cocok Master Data & siap potong stok saat disimpan).`
          : ' Pilih barang dari Master Data di bagian Invoice Barang agar stok otomatis terpotong.';
      const skippedHint =
        skippedDuplicatePos.length > 0
          ? ` (${skippedDuplicatePos.length} Nomor PO dilewati karena sudah pernah diinput: ${skippedDuplicatePos.slice(0, 2).join(', ')}${skippedDuplicatePos.length > 2 ? ', ...' : ''}).`
          : '';

      setNotice({
        type: 'ok',
        text: `Berhasil mengimpor ${uniqueImportedPos.length} baris PO dari ${fileSummary}.${goodsHint}${skippedHint}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca file ekspor SIPLah.';
      if (modalOpen) {
        setFormError(msg);
      } else {
        setNotice({ type: 'err', text: msg });
      }
    } finally {
      setImportingFile(false);
      if (importPoFileRef.current) importPoFileRef.current.value = '';
    }
  };

  const handleSaveOrder = async (printAfterSave: boolean) => {
    if (formPoConflictList.length > 0) {
      const first = formPoConflictList[0];
      setFormError(
        `Tidak bisa disimpan: Nomor PO "${first.poLabel}" ini sudah diinput sebelumnya (${first.message.replace(/^Nomor PO ini sudah diinput\s*/, '')}). Nomor PO yang sama tidak bisa diinput lagi.`
      );
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const firstPic = formPoEntries.find((p) => p.picName.trim())?.picName.trim() || '';
      saveSignatures(formMarketingName.trim(), formAccountingName.trim(), firstPic);

      const payload: SiplahOrderPayload = {
        branchId: isBranchLocked ? activeBranch.id : formBranchId,
        invoiceNumber: formInvoiceNumber.trim(),
        invoiceDate: formInvoiceDate,
        marketplace: formMarketplace,
        schoolName: formSchoolName.trim(),
        schoolMemberId: formSchoolMemberId || undefined,
        poEntries: formPoEntries.map((po) => ({
          id: po.id,
          keterangan: po.keterangan,
          serviceFeePercent: po.serviceFeePercent,
          invoiceAmount: po.invoiceAmount,
          receivedAmount: po.receivedAmount,
          picName: po.picName,
        })),
        servicePpn: formServicePpn,
        goodsItems: formGoodsItems.map((g) => ({
          id: g.id,
          productId: g.productId,
          sku: g.sku,
          name: g.name,
          qty: g.qty,
          unit: g.unit,
          baseQtyMultiplier: g.baseQtyMultiplier,
          unitPrice: g.unitPrice,
          deductStock: g.deductStock,
        })),
        goodsPpn: formGoodsPpn,
        marketingName: formMarketingName.trim(),
        accountingName: formAccountingName.trim(),
        notes: formNotes.trim(),
        status: formStatus,
      };

      const { order } = await saveSiplahOrderApi(payload, editingOrder?.id);
      await onRefreshState();
      setModalOpen(false);
      setNotice({
        type: 'ok',
        text: editingOrder
          ? `Invoice SIPLah ${order.invoiceNumber} diperbarui & stok toko disinkronkan.`
          : `Invoice SIPLah ${order.invoiceNumber} disimpan. ${
              order.stockDeducted
                ? 'Stok barang toko otomatis terpotong dan tercatat di Mutasi Stok.'
                : ''
            }`,
      });

      if (printAfterSave) {
        exportSiplahInvoicePdf(store, order);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan invoice SIPLah.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (order: SiplahOrderRecord, nextStatus: SiplahOrderStatus) => {
    setNotice(null);
    try {
      await updateSiplahOrderStatusApi(order.id, nextStatus);
      await onRefreshState();
      setNotice({
        type: 'ok',
        text:
          nextStatus === 'voided'
            ? `Invoice ${order.invoiceNumber} dibatalkan dan stok barang toko telah dikembalikan.`
            : `Status invoice ${order.invoiceNumber} diperbarui ke ${SIPLAH_STATUS_LABELS[nextStatus]}.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui status invoice SIPLah.',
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
    filteredOrders.length > 0 && filteredOrders.every((o) => selectedSet.has(o.id));
  const someFilteredSelected =
    !allFilteredSelected && filteredOrders.some((o) => selectedSet.has(o.id));

  const toggleSelectPage = () => {
    const pageIds = paginatedOrders.map((o) => o.id);
    if (allOnPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const res = await bulkDeleteSiplahOrdersApi(selectedIds);
      setSelectedIds([]);
      setBulkConfirmOpen(false);
      await onRefreshState();
      setNotice({
        type: 'ok',
        text: `${formatNumber(res.deletedCount)} invoice SIPLah dihapus dan stok terkait dikembalikan ke toko.`,
      });
    } catch (err) {
      setBulkConfirmOpen(false);
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus invoice SIPLah terpilih.',
      });
    } finally {
      setBulkDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Hidden PO PDF / Excel / CSV file input (supports multi-PDF selection) */}
      <input
        ref={importPoFileRef}
        type="file"
        accept=".pdf,.xlsx,.xls,.csv"
        multiple
        onChange={handleImportPoFile}
        className="hidden"
      />

      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 font-[var(--font-display)]">
            Transaksi &amp; Penyelesaian SIPLah
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Impor PO dari Invoice PDF/Excel SIPLah, hitung Jasa SIPLah &amp; pengembalian dana, potong stok barang langsung dari katalog toko, dan cetak invoice resmi PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <>
              <button
                type="button"
                disabled={importingFile}
                onClick={() => importPoFileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Upload className="h-3.5 w-3.5 text-brand-700 dark:text-brand-500" />
                {importingFile ? 'Membaca File...' : 'Impor PO (PDF / Excel)'}
              </button>
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="inline-flex items-center gap-2 rounded-xl bg-brand-700 hover:bg-brand-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Buat Invoice SIPLah
              </button>
            </>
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
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Invoice SIPLah Aktif</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(kpi.count)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            Total {formatNumber(kpi.poCount)} nomor PO tercatat
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Terima Uang SIPLah</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1 truncate">
            {formatRupiah(kpi.totalReceived)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Dana masuk dari mitra SIPLah
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Orderan Barang Toko</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-brand-700 dark:text-brand-500 mt-1 truncate">
            {formatRupiah(kpi.totalGoods)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Otomatis mengurangi stok cabang
          </p>
        </div>

        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Pendapatan Jasa SIPLah</p>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1 truncate">
            {formatRupiah(kpi.totalServiceFee)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums truncate">
            Pengembalian: {formatRupiah(kpi.totalRefund)}
          </p>
        </div>
      </div>

      {/* Main Orders Container with Per Sekolah / Per Akun SIPLah / Semua Invoice views */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-visible">
        <div className="p-4 border-b border-zinc-200/90 dark:border-zinc-800 space-y-3">
          {/* Row 1: View Mode Switcher + Search */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl overflow-x-auto self-start">
              <button
                type="button"
                onClick={() => setViewMode('school')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-colors ${
                  viewMode === 'school'
                    ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                Per Sekolah ({schoolGroups.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('account')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-colors ${
                  viewMode === 'account'
                    ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                Per Akun SIPLah ({accountGroups.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-colors ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-[#121620] text-brand-700 dark:text-brand-400 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Semua Invoice ({filteredOrders.length})
              </button>
            </div>

            <div className="relative min-w-[240px] flex-1 lg:max-w-md">
              <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari no. invoice, sekolah, akun SIPLah, kode PO, atau barang..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              />
            </div>
          </div>

          {/* Row 2: Status Filter + Sekolah & Akun SIPLah Dropdowns */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg overflow-x-auto self-start">
              {(['all', 'sent', 'paid', 'completed', 'voided'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                    statusFilter === st
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {st === 'all' ? 'Semua Status' : SIPLAH_STATUS_LABELS[st]}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SearchableSelect
                value={schoolFilter}
                onChange={setSchoolFilter}
                options={uniqueSchools.map((s) => ({
                  value: s.key,
                  label: s.name,
                }))}
                allLabel={`Semua Sekolah (${uniqueSchools.length})`}
                placeholder="Ketik nama sekolah..."
                ariaLabel="Pilih atau ketik nama Sekolah"
                className="w-full sm:w-60"
              />

              <SearchableSelect
                value={accountFilter}
                onChange={setAccountFilter}
                options={[
                  ...uniqueSiplahAccounts.map((acc) => ({
                    value: acc,
                    label: acc,
                  })),
                  { value: '__EMPTY__', label: 'Tanpa Akun SIPLah' },
                ]}
                allLabel={`Semua Akun SIPLah (${uniqueSiplahAccounts.length})`}
                placeholder="Ketik akun SIPLah..."
                ariaLabel="Pilih atau ketik Akun SIPLah Penyedia"
                className="w-full sm:w-56"
              />

              {(schoolFilter !== 'all' || accountFilter !== 'all' || statusFilter !== 'all' || search.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setSchoolFilter('all');
                    setAccountFilter('all');
                    setStatusFilter('all');
                    setSearch('');
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Global Pilih Semua + Bulk Selection Bar across all views */}
        {canDelete && filteredOrders.length > 0 && (
          <>
            {viewMode !== 'list' && (
              <div className="px-4 py-2.5 border-b border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someFilteredSelected;
                    }}
                    onChange={() =>
                      toggleSelectIds(filteredOrders.map((o) => o.id))
                    }
                    className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                  />
                  <span>
                    Pilih semua ({formatNumber(filteredOrders.length)} invoice SIPLah)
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
              totalSelectableCount={filteredOrders.length}
              allOnPageSelected={viewMode === 'list' ? allOnPageSelected : allFilteredSelected}
              itemLabel="invoice SIPLah"
              deleting={bulkDeleting}
              onSelectAllFiltered={() => setSelectedIds(filteredOrders.map((o) => o.id))}
              onClearSelection={() => setSelectedIds([])}
              onRequestDelete={() => setBulkConfirmOpen(true)}
            />
          </>
        )}

        {/* Empty State */}
        {filteredOrders.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {siplahOrders.length === 0
                  ? 'Belum ada invoice SIPLah tercatat'
                  : 'Tidak ada transaksi SIPLah yang cocok dengan filter'}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                {siplahOrders.length === 0
                  ? 'Buat invoice SIPLah baru atau impor daftar PO dari Excel/CSV mitra SIPLah. Barang orderan yang dipilih dari katalog toko akan otomatis mengurangi stok cabang Anda.'
                  : 'Ubah pilihan sekolah, akun SIPLah penyedia, status, atau kata kunci pencarian.'}
              </p>
            </div>
            {canManage && siplahOrders.length === 0 && (
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Buat Invoice SIPLah Pertama
              </button>
            )}
          </div>
        ) : viewMode === 'school' ? (
          /* VIEW 1: PER SEKOLAH */
          <div className="p-4 space-y-3 bg-zinc-50/40 dark:bg-zinc-950/20">
            {schoolGroups.map((group, idx) => {
              const gKey = `school:${group.key}`;
              const defaultOpen =
                schoolFilter !== 'all' || schoolGroups.length <= 4 || idx === 0;
              const isExpanded = expandedGroups[gKey] ?? defaultOpen;
              const groupIds = group.orders.map((o) => o.id);
              const allGrpSelected =
                groupIds.length > 0 && groupIds.every((id) => selectedSet.has(id));
              const someGrpSelected =
                !allGrpSelected && groupIds.some((id) => selectedSet.has(id));

              return (
                <div
                  key={gKey}
                  className="rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] overflow-hidden"
                >
                  {/* School Group Header */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleGroupExpand(gKey, isExpanded)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleGroupExpand(gKey, isExpanded);
                      }
                    }}
                    className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40 cursor-pointer transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {canDelete && (
                        <input
                          type="checkbox"
                          aria-label={`Pilih semua invoice ${group.schoolName}`}
                          checked={allGrpSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someGrpSelected;
                          }}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleSelectIds(groupIds)}
                          className="mt-1 h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer shrink-0"
                        />
                      )}
                      <div className="mt-0.5 text-zinc-400 dark:text-zinc-500 shrink-0">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                            {group.schoolName}
                          </span>
                          <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-400 border border-brand-200/70 dark:border-brand-800/70">
                            {group.orders.length} Invoice · {group.poCount} PO
                          </span>
                          {group.accounts.map((acc) => (
                            <span
                              key={acc}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                            >
                              <Building2 className="w-3 h-3 text-zinc-400" />
                              {acc}
                            </span>
                          ))}
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                          Transaksi terakhir: <span className="font-mono">{group.latestDate}</span>
                          {' · '}Klik untuk {isExpanded ? 'tutup' : 'lihat'} seluruh riwayat invoice sekolah ini
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 lg:gap-5 pl-7 lg:pl-0">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Terima SIPLah</div>
                          <div className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            {formatRupiah(group.totalReceived)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Orderan Barang</div>
                          <div className="font-mono font-semibold tabular-nums text-brand-700 dark:text-brand-400">
                            {formatRupiah(group.totalGoods)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Jasa SIPLah</div>
                          <div className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatRupiah(group.totalServiceFee)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Pengembalian</div>
                          <div
                            className={`font-mono font-semibold tabular-nums ${
                              group.totalRefund >= 0
                                ? 'text-zinc-900 dark:text-zinc-100'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatRupiah(group.totalRefund)}
                          </div>
                        </div>
                      </div>

                      {canManage && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCreateModal({
                              school: group.schoolName,
                              defaultAccount: group.accounts[0],
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-400 border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 hover:bg-brand-100 dark:hover:bg-brand-900/40 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Buat Invoice
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expanded History Table for this School */}
                  {isExpanded && (
                    <div className="border-t border-zinc-200/80 dark:border-zinc-800 overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-zinc-50/80 dark:bg-zinc-900/60 border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                            {canDelete && (
                              <th className="py-2.5 pl-4 pr-1 w-9">
                                <input
                                  type="checkbox"
                                  aria-label={`Pilih semua invoice ${group.schoolName}`}
                                  checked={allGrpSelected}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someGrpSelected;
                                  }}
                                  onChange={() => toggleSelectIds(groupIds)}
                                  className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                />
                              </th>
                            )}
                            <th className="py-2.5 px-4">No. Invoice &amp; Tanggal</th>
                            <th className="py-2.5 px-3">Akun SIPLah &amp; PO</th>
                            <th className="py-2.5 px-3 text-right">Terima SIPLah</th>
                            <th className="py-2.5 px-3 text-right">Orderan Barang</th>
                            <th className="py-2.5 px-3 text-right">Jasa SIPLah</th>
                            <th className="py-2.5 px-3 text-right">Pengembalian</th>
                            <th className="py-2.5 px-3">Status</th>
                            <th className="py-2.5 px-4 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-xs">
                          {group.orders.map((ord) => {
                            const isSelected = selectedSet.has(ord.id);
                            const linkedGoodsCount = ord.goodsItems.filter(
                              (g) => g.productId && g.deductStock
                            ).length;
                            const ordAccounts = Array.from(
                              new Set(
                                ord.poEntries
                                  .map((p) => (p.picName || '').trim().toUpperCase())
                                  .filter(Boolean)
                              )
                            );
                            return (
                              <tr
                                key={ord.id}
                                className={
                                  isSelected
                                    ? 'bg-rose-50/50 dark:bg-rose-950/20'
                                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                                }
                              >
                                {canDelete && (
                                  <td className="py-2.5 pl-4 pr-1 w-9">
                                    <input
                                      type="checkbox"
                                      aria-label={`Pilih invoice ${ord.invoiceNumber}`}
                                      checked={isSelected}
                                      onChange={() => toggleSelectOne(ord.id)}
                                      className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                    />
                                  </td>
                                )}
                                <td className="py-2.5 px-4">
                                  <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                                    {ord.invoiceNumber}
                                  </div>
                                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono tabular-nums">{ord.invoiceDate}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>{ord.marketplace}</span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-zinc-800 dark:text-zinc-200">
                                      {ord.poEntries.length} PO · {ord.goodsItems.length} item
                                    </span>
                                    {ordAccounts.map((acc) => (
                                      <span
                                        key={acc}
                                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                                      >
                                        {acc}
                                      </span>
                                    ))}
                                  </div>
                                  <div className="mt-0.5 text-[11px]">
                                    {ord.stockDeducted ? (
                                      <span className="text-brand-700 dark:text-brand-400 font-medium">
                                        Stok keluar ({linkedGoodsCount} SKU · {ord.branchName})
                                      </span>
                                    ) : ord.status === 'voided' ? (
                                      <span className="text-rose-600 dark:text-rose-400">
                                        Stok dikembalikan
                                      </span>
                                    ) : (
                                      <span className="text-zinc-400">Tanpa potong stok</span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                                  {formatRupiah(ord.totalReceivedAmount)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                                  {formatRupiah(ord.goodsGrandTotal)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap">
                                  {formatRupiah(ord.serviceGrandTotal)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                                  <span
                                    className={
                                      ord.refundAmount >= 0
                                        ? 'text-zinc-900 dark:text-zinc-100'
                                        : 'text-rose-600 dark:text-rose-400'
                                    }
                                  >
                                    {formatRupiah(ord.refundAmount)}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  {canManage ? (
                                    <select
                                      aria-label={`Ubah status ${ord.invoiceNumber}`}
                                      value={ord.status}
                                      onChange={(e) =>
                                        handleStatusChange(ord, e.target.value as SiplahOrderStatus)
                                      }
                                      className={`rounded-lg border px-2 py-1 text-xs font-semibold bg-white dark:bg-zinc-900 cursor-pointer focus:outline-none ${
                                        ord.status === 'completed'
                                          ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                                          : ord.status === 'paid'
                                            ? 'border-brand-300 dark:border-brand-800 text-brand-700 dark:text-brand-400'
                                            : ord.status === 'voided'
                                              ? 'border-rose-300 dark:border-rose-900 text-rose-600 dark:text-rose-400'
                                              : 'border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300'
                                      }`}
                                    >
                                      {(
                                        ['draft', 'sent', 'paid', 'completed', 'voided'] as SiplahOrderStatus[]
                                      ).map((st) => (
                                        <option key={st} value={st}>
                                          {SIPLAH_STATUS_LABELS[st]}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                                      {SIPLAH_STATUS_LABELS[ord.status]}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    {canManage && ord.goodsItems.length === 0 && ord.status !== 'voided' && (
                                      <button
                                        type="button"
                                        onClick={() => openEditModal(ord, true)}
                                        title="Pilih barang dari Master Data untuk invoice ini"
                                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-md cursor-pointer"
                                      >
                                        <Package className="w-3 h-3" />
                                        + Isi Barang
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => exportSiplahInvoicePdf(store, ord)}
                                      title="Cetak / Preview Invoice SIPLah PDF"
                                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-brand-800 dark:text-brand-200 border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-md cursor-pointer"
                                    >
                                      <FileText className="w-3 h-3" />
                                      PDF
                                    </button>
                                    {canManage && (
                                      <button
                                        type="button"
                                        onClick={() => openEditModal(ord)}
                                        title="Edit Invoice SIPLah"
                                        className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {canDelete && (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteOrder(ord)}
                                        title="Hapus Invoice SIPLah"
                                        className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md cursor-pointer"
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
            })}
          </div>
        ) : viewMode === 'account' ? (
          /* VIEW 2: PER AKUN SIPLAH PENYEDIA */
          <div className="p-4 space-y-3 bg-zinc-50/40 dark:bg-zinc-950/20">
            {accountGroups.map((group, idx) => {
              const gKey = `account:${group.key}`;
              const defaultOpen =
                accountFilter !== 'all' || accountGroups.length <= 4 || idx === 0;
              const isExpanded = expandedGroups[gKey] ?? defaultOpen;
              const groupIds = Array.from(group.orderIds);
              const allGrpSelected =
                groupIds.length > 0 && groupIds.every((id) => selectedSet.has(id));
              const someGrpSelected =
                !allGrpSelected && groupIds.some((id) => selectedSet.has(id));

              return (
                <div
                  key={gKey}
                  className="rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] overflow-hidden"
                >
                  {/* Account Group Header */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleGroupExpand(gKey, isExpanded)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleGroupExpand(gKey, isExpanded);
                      }
                    }}
                    className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40 cursor-pointer transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {canDelete && (
                        <input
                          type="checkbox"
                          aria-label={`Pilih semua invoice akun ${group.accountName}`}
                          checked={allGrpSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someGrpSelected;
                          }}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleSelectIds(groupIds)}
                          className="mt-1 h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer shrink-0"
                        />
                      )}
                      <div className="mt-0.5 text-zinc-400 dark:text-zinc-500 shrink-0">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-zinc-900 dark:text-zinc-100">
                            <Building2 className="w-4 h-4 text-brand-700 dark:text-brand-400 shrink-0" />
                            {group.accountName}
                          </span>
                          <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-400 border border-brand-200/70 dark:border-brand-800/70">
                            {group.schools.length} Sekolah · {group.rows.length} PO · {group.invoiceCount} Invoice
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 flex flex-wrap items-center gap-1">
                          <span>Sekolah:</span>
                          {group.schools.slice(0, 4).map((sc) => (
                            <span
                              key={sc}
                              className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                            >
                              {sc}
                            </span>
                          ))}
                          {group.schools.length > 4 && (
                            <span className="text-zinc-400">+{group.schools.length - 4} sekolah lagi</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 lg:gap-5 pl-7 lg:pl-0">
                      <div className="grid grid-cols-3 gap-3 text-xs">
                        <div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Total Nilai PO</div>
                          <div className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            {formatRupiah(group.totalInvoiceAmount)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Total Terima Uang</div>
                          <div className="font-mono font-semibold tabular-nums text-brand-700 dark:text-brand-400">
                            {formatRupiah(group.totalReceivedAmount)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Total Jasa SIPLah</div>
                          <div className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatRupiah(group.totalServiceFee)}
                          </div>
                        </div>
                      </div>

                      {canManage && !group.isEmpty && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCreateModal({ defaultAccount: group.accountName });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-400 border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 hover:bg-brand-100 dark:hover:bg-brand-900/40 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Input PO / Invoice
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expanded PO & School List for this SIPLah Provider Account */}
                  {isExpanded && (
                    <div className="border-t border-zinc-200/80 dark:border-zinc-800 overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-zinc-50/80 dark:bg-zinc-900/60 border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                            {canDelete && (
                              <th className="py-2.5 pl-4 pr-1 w-9">
                                <input
                                  type="checkbox"
                                  aria-label={`Pilih semua invoice akun ${group.accountName}`}
                                  checked={allGrpSelected}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someGrpSelected;
                                  }}
                                  onChange={() => toggleSelectIds(groupIds)}
                                  className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                />
                              </th>
                            )}
                            <th className="py-2.5 px-4">Sekolah &amp; Invoice</th>
                            <th className="py-2.5 px-3">Kode PO / Keterangan</th>
                            <th className="py-2.5 px-3 text-right">Total Invoice PO</th>
                            <th className="py-2.5 px-3 text-right">Terima Uang</th>
                            <th className="py-2.5 px-3 text-right">Jasa SIPLah</th>
                            <th className="py-2.5 px-3">Status Invoice</th>
                            <th className="py-2.5 px-4 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-xs">
                          {group.rows.map(({ order: ord, po, poIndex }) => {
                            const isSelected = selectedSet.has(ord.id);
                            return (
                            <tr
                              key={`${ord.id}_${po.id}_${poIndex}`}
                              className={
                                isSelected
                                  ? 'bg-rose-50/50 dark:bg-rose-950/20'
                                  : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                              }
                            >
                              {canDelete && (
                                <td className="py-2.5 pl-4 pr-1 w-9">
                                  <input
                                    type="checkbox"
                                    aria-label={`Pilih invoice ${ord.invoiceNumber}`}
                                    checked={isSelected}
                                    onChange={() => toggleSelectOne(ord.id)}
                                    className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                                  />
                                </td>
                              )}
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                  {ord.schoolName}
                                </div>
                                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono">{ord.invoiceNumber}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">{ord.invoiceDate}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{ord.marketplace}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-mono font-medium text-zinc-800 dark:text-zinc-200">
                                {po.keterangan || '-'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                                {formatRupiah(po.invoiceAmount)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                                {formatRupiah(po.receivedAmount)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                {formatRupiah(po.serviceFeeAmount)}{' '}
                                <span className="text-[10px] text-zinc-400">({po.serviceFeePercent}%)</span>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {canManage ? (
                                  <select
                                    aria-label={`Ubah status ${ord.invoiceNumber}`}
                                    value={ord.status}
                                    onChange={(e) =>
                                      handleStatusChange(ord, e.target.value as SiplahOrderStatus)
                                    }
                                    className={`rounded-lg border px-2 py-1 text-xs font-semibold bg-white dark:bg-zinc-900 cursor-pointer focus:outline-none ${
                                      ord.status === 'completed'
                                        ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                                        : ord.status === 'paid'
                                          ? 'border-brand-300 dark:border-brand-800 text-brand-700 dark:text-brand-400'
                                          : ord.status === 'voided'
                                            ? 'border-rose-300 dark:border-rose-900 text-rose-600 dark:text-rose-400'
                                            : 'border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300'
                                    }`}
                                  >
                                    {(
                                      ['draft', 'sent', 'paid', 'completed', 'voided'] as SiplahOrderStatus[]
                                    ).map((st) => (
                                      <option key={st} value={st}>
                                        {SIPLAH_STATUS_LABELS[st]}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                                    {SIPLAH_STATUS_LABELS[ord.status]}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => exportSiplahInvoicePdf(store, ord)}
                                    title="Cetak / Preview Invoice SIPLah PDF"
                                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-brand-800 dark:text-brand-200 border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-md cursor-pointer"
                                  >
                                    <FileText className="w-3 h-3" />
                                    PDF
                                  </button>
                                  {canManage && (
                                    <button
                                      type="button"
                                      onClick={() => openEditModal(ord)}
                                      title="Edit Invoice SIPLah"
                                      className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteOrder(ord)}
                                      title="Hapus Invoice SIPLah"
                                      className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md cursor-pointer"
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
            })}
          </div>
        ) : (
          /* VIEW 3: SEMUA INVOICE (FLAT PAGINATED TABLE) */
          <>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    {canDelete && (
                      <th className="py-3 pl-4 pr-2 w-10">
                        <input
                          type="checkbox"
                          aria-label="Pilih semua invoice SIPLah di halaman ini"
                          checked={allOnPageSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someOnPageSelected;
                          }}
                          onChange={toggleSelectPage}
                          className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="py-3 px-4">Invoice &amp; Sekolah</th>
                    <th className="py-3 px-3">Akun SIPLah, PO &amp; Stok</th>
                    <th className="py-3 px-3 text-right">Terima SIPLah</th>
                    <th className="py-3 px-3 text-right">Orderan Barang</th>
                    <th className="py-3 px-3 text-right">Jasa SIPLah</th>
                    <th className="py-3 px-3 text-right">Pengembalian</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-sm">
                  {paginatedOrders.map((ord) => {
                    const isSelected = selectedSet.has(ord.id);
                    const linkedGoodsCount = ord.goodsItems.filter(
                      (g) => g.productId && g.deductStock
                    ).length;
                    const ordAccounts = Array.from(
                      new Set(
                        ord.poEntries
                          .map((p) => (p.picName || '').trim().toUpperCase())
                          .filter(Boolean)
                      )
                    );
                    return (
                      <tr
                        key={ord.id}
                        className={
                          isSelected
                            ? 'bg-rose-50/50 dark:bg-rose-950/20'
                            : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                        }
                      >
                        {canDelete && (
                          <td className="py-3 pl-4 pr-2 w-10">
                            <input
                              type="checkbox"
                              aria-label={`Pilih invoice ${ord.invoiceNumber}`}
                              checked={isSelected}
                              onChange={() => toggleSelectOne(ord.id)}
                              className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                            />
                          </td>
                        )}
                        <td className="py-3 px-4">
                          <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {ord.schoolName}
                          </div>
                          <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span className="font-mono">{ord.invoiceNumber}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{ord.invoiceDate}</span>
                            <span aria-hidden="true">·</span>
                            <span>{ord.marketplace}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5 text-zinc-800 dark:text-zinc-200 font-mono tabular-nums">
                            <span>
                              {ord.poEntries.length} PO · {ord.goodsItems.length} item
                            </span>
                            {ordAccounts.map((acc) => (
                              <span
                                key={acc}
                                className="px-1.5 py-0.5 font-sans text-[10px] font-semibold rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                              >
                                {acc}
                              </span>
                            ))}
                          </div>
                          <div className="mt-0.5 text-[11px]">
                            {ord.stockDeducted ? (
                              <span className="text-brand-700 dark:text-brand-400 font-medium">
                                Stok keluar ({linkedGoodsCount} SKU · {ord.branchName})
                              </span>
                            ) : ord.status === 'voided' ? (
                              <span className="text-rose-600 dark:text-rose-400">
                                Stok dikembalikan
                              </span>
                            ) : (
                              <span className="text-zinc-400">Tanpa potong stok</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {formatRupiah(ord.totalReceivedAmount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {formatRupiah(ord.goodsGrandTotal)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap">
                          {formatRupiah(ord.serviceGrandTotal)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          <span
                            className={
                              ord.refundAmount >= 0
                                ? 'text-zinc-900 dark:text-zinc-100'
                                : 'text-rose-600 dark:text-rose-400'
                            }
                          >
                            {formatRupiah(ord.refundAmount)}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {canManage ? (
                            <select
                              aria-label={`Ubah status ${ord.invoiceNumber}`}
                              value={ord.status}
                              onChange={(e) =>
                                handleStatusChange(ord, e.target.value as SiplahOrderStatus)
                              }
                              className={`rounded-lg border px-2 py-1 text-xs font-semibold bg-white dark:bg-zinc-900 cursor-pointer focus:outline-none ${
                                ord.status === 'completed'
                                  ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                                  : ord.status === 'paid'
                                    ? 'border-brand-300 dark:border-brand-800 text-brand-700 dark:text-brand-400'
                                    : ord.status === 'voided'
                                      ? 'border-rose-300 dark:border-rose-900 text-rose-600 dark:text-rose-400'
                                      : 'border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              {(
                                ['draft', 'sent', 'paid', 'completed', 'voided'] as SiplahOrderStatus[]
                              ).map((st) => (
                                <option key={st} value={st}>
                                  {SIPLAH_STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                              {SIPLAH_STATUS_LABELS[ord.status]}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {canManage && ord.goodsItems.length === 0 && ord.status !== 'voided' && (
                              <button
                                type="button"
                                onClick={() => openEditModal(ord, true)}
                                title="Pilih barang dari Master Data untuk invoice ini"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-md cursor-pointer"
                              >
                                <Package className="w-3.5 h-3.5" />
                                + Isi Barang
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => exportSiplahInvoicePdf(store, ord)}
                              title="Cetak / Preview Invoice SIPLah PDF"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-brand-800 dark:text-brand-200 border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-md cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              PDF
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => openEditModal(ord)}
                                title="Edit Invoice SIPLah"
                                className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteOrder(ord)}
                                title="Hapus Invoice SIPLah"
                                className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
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

            <TablePagination
              totalItems={filteredOrders.length}
              currentPage={safePage}
              pageSize={DEFAULT_PAGE_SIZE}
              itemLabel="invoice SIPLah"
              onPageChange={setCurrentPage}
            />
          </>
        )}
      </div>

      {/* CREATE / EDIT SIPLAH INVOICE MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-5xl my-auto overflow-hidden flex flex-col max-h-[92vh]">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between gap-4 shrink-0">
              <div>
                <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 font-[var(--font-display)]">
                  {editingOrder ? 'Ubah Invoice SIPLah' : 'Buat Invoice SIPLah Baru'}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Barang dari katalog toko otomatis memotong stok cabang saat disimpan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-6 overflow-y-auto flex-1">
              {/* Invoice Header Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Kepada (Nama Sekolah / Instansi) *
                  </label>
                  <input
                    list="siplah-school-members"
                    required
                    value={formSchoolName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormSchoolName(val);
                      const matched = members.find(
                        (m) => m.name.toLowerCase() === val.trim().toLowerCase()
                      );
                      setFormSchoolMemberId(matched?.id || '');
                    }}
                    placeholder="Contoh: SD NEGERI KLEPUSANGGAR"
                    className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                  <datalist id="siplah-school-members">
                    {members.map((m) => (
                      <option key={m.id} value={m.name} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    No. Invoice *
                  </label>
                  <input
                    required
                    value={formInvoiceNumber}
                    onChange={(e) => setFormInvoiceNumber(e.target.value)}
                    placeholder="06112663/INV/DDM/XI/2026"
                    className="w-full px-3 py-2 text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Tanggal Invoice
                  </label>
                  <input
                    type="date"
                    value={formInvoiceDate}
                    onChange={(e) => setFormInvoiceDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Mitra / Platform SIPLah
                  </label>
                  <select
                    value={formMarketplace}
                    onChange={(e) => setFormMarketplace(e.target.value as SiplahMarketplace)}
                    className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  >
                    {MARKETPLACES.map((mp) => (
                      <option key={mp} value={mp}>
                        {mp}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Cabang Pengeluaran Stok
                  </label>
                  <select
                    disabled={isBranchLocked}
                    value={formBranchId}
                    onChange={(e) => setFormBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600 disabled:opacity-60"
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
                    Status Transaksi
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as SiplahOrderStatus)}
                    className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                  >
                    {(['draft', 'sent', 'paid', 'completed', 'voided'] as SiplahOrderStatus[]).map(
                      (st) => (
                        <option key={st} value={st}>
                          {SIPLAH_STATUS_LABELS[st]}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              {/* SECTION 1: PO & JASA SIPLAH */}
              <div className="border-t border-zinc-200/90 dark:border-zinc-800 pt-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                      1. Daftar PO &amp; Jasa SIPLah
                    </h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Jasa SIPLah dihitung otomatis dari persentase × Total Terima Uang.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={importingFile}
                      onClick={() => importPoFileRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-60"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {importingFile ? 'Membaca...' : 'Impor PDF / Excel PO'}
                    </button>
                    <button
                      type="button"
                      onClick={addPoRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-400 border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 rounded-lg hover:bg-brand-100 dark:hover:bg-brand-900/40 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Tambah PO
                    </button>
                  </div>
                </div>

                {formPoConflictList.length > 0 && (
                  <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                    <div>
                      <div className="font-semibold">
                        Nomor PO ini sudah diinput dan tidak bisa diinput lagi:
                      </div>
                      <div className="mt-0.5 space-y-0.5">
                        {formPoConflictList.map((c, cIdx) => (
                          <div key={`${c.poLabel}-${cIdx}`}>
                            <span className="font-mono font-semibold">{c.poLabel}</span> — {c.message}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                        <th className="py-2.5 px-2.5 w-8 text-center">No</th>
                        <th className="py-2.5 px-2">Keterangan / Kode PO</th>
                        <th className="py-2.5 px-2 w-20 text-center">Jasa (%)</th>
                        <th className="py-2.5 px-2 w-36 text-right">Total Invoice (Rp)</th>
                        <th className="py-2.5 px-2 w-36 text-right">Total Terima Uang</th>
                        <th className="py-2.5 px-2 w-28 text-right">Jasa (Rp)</th>
                        <th className="py-2.5 px-2 w-36">Akun SIPLah</th>
                        <th className="py-2.5 px-2 w-9" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                      {formPoEntries.map((po, idx) => {
                        const feeAmt = Math.round(
                          ((Number(po.receivedAmount) || 0) * (Number(po.serviceFeePercent) || 0)) /
                            100
                        );
                        const poConflict = formPoConflicts[po.id];
                        return (
                          <tr
                            key={po.id}
                            className={poConflict ? 'bg-rose-50/40 dark:bg-rose-950/20' : ''}
                          >
                            <td className="py-2 px-2.5 text-center font-mono text-zinc-500">
                              {idx + 1}
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                value={po.keterangan}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setFormPoEntries((prev) =>
                                    prev.map((row) =>
                                      row.id === po.id
                                        ? { ...row, keterangan: nextVal }
                                        : row
                                    )
                                  );
                                  if (formError) setFormError(null);
                                }}
                                placeholder="PO6AED41BEA8DB7 / 24-11-26"
                                className={`w-full px-2.5 py-1.5 font-mono text-xs rounded-lg focus:outline-none ${
                                  poConflict
                                    ? 'bg-rose-50 dark:bg-rose-950/40 border border-rose-500 text-rose-800 dark:text-rose-200 focus:border-rose-600'
                                    : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 focus:border-brand-600'
                                }`}
                              />
                              {poConflict && (
                                <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>{poConflict.message}</span>
                                </p>
                              )}
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                step="0.1"
                                min={0}
                                max={100}
                                value={po.serviceFeePercent}
                                onChange={(e) =>
                                  setFormPoEntries((prev) =>
                                    prev.map((row) =>
                                      row.id === po.id
                                        ? {
                                            ...row,
                                            serviceFeePercent: Math.max(0, Number(e.target.value)),
                                          }
                                        : row
                                    )
                                  )
                                }
                                className="w-full px-2 py-1.5 text-center font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                min={0}
                                value={po.invoiceAmount || ''}
                                onChange={(e) => {
                                  const nextInv = Math.max(0, Number(e.target.value) || 0);
                                  setFormPoEntries((prev) =>
                                    prev.map((row) => {
                                      if (row.id !== po.id) return row;
                                      const syncRec =
                                        row.receivedAmount === 0 ||
                                        row.receivedAmount === row.invoiceAmount;
                                      return {
                                        ...row,
                                        invoiceAmount: nextInv,
                                        receivedAmount: syncRec ? nextInv : row.receivedAmount,
                                      };
                                    })
                                  );
                                }}
                                placeholder="0"
                                className="w-full px-2.5 py-1.5 text-right font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                min={0}
                                value={po.receivedAmount || ''}
                                onChange={(e) => {
                                  const nextRec = Math.max(0, Number(e.target.value) || 0);
                                  setFormPoEntries((prev) =>
                                    prev.map((row) =>
                                      row.id === po.id
                                        ? { ...row, receivedAmount: nextRec }
                                        : row
                                    )
                                  );
                                }}
                                placeholder="0"
                                className="w-full px-2.5 py-1.5 text-right font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                              />
                            </td>
                            <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                              {formatNumber(feeAmt)}
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                list="siplah-known-accounts"
                                value={po.picName}
                                onChange={(e) =>
                                  setFormPoEntries((prev) =>
                                    prev.map((row) =>
                                      row.id === po.id
                                        ? { ...row, picName: e.target.value.toUpperCase() }
                                        : row
                                    )
                                  )
                                }
                                placeholder="Mis. CV DANUR / RIZKI"
                                className="w-full px-2 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setFormPoEntries((prev) => prev.filter((r) => r.id !== po.id))
                                }
                                className="p-1 text-zinc-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <datalist id="siplah-known-accounts">
                    {uniqueSiplahAccounts.map((acc) => (
                      <option key={acc} value={acc} />
                    ))}
                  </datalist>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5">
                  <div className="italic text-zinc-600 dark:text-zinc-400">
                    Terbilang: <strong className="not-italic text-zinc-800 dark:text-zinc-200">{terbilangRupiah(formTotals.serviceGrandTotal)}</strong>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                    <label className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
                      <span>PPN:</span>
                      <input
                        type="number"
                        min={0}
                        value={formServicePpn || ''}
                        onChange={(e) => setFormServicePpn(Math.max(0, Number(e.target.value) || 0))}
                        placeholder="0"
                        className="w-24 px-2 py-1 text-right bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                      />
                    </label>
                    <span className="font-bold text-zinc-900 dark:text-zinc-100">
                      Grand Total Jasa: {formatRupiah(formTotals.serviceGrandTotal)}
                    </span>
                  </div>
                </div>
              </div>

              {/* SECTION 2: INVOICE BARANG (OUT FROM STORE INVENTORY) */}
              <div className="border-t border-zinc-200/90 dark:border-zinc-800 pt-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                      2. Invoice Barang (Orderan Keluar dari Data Toko)
                    </h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Pilih barang dari katalog toko agar stok cabang otomatis berkurang, atau tambahkan baris jasa manual (Print, Scan, FC Soal).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {formGoodsItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFormGoodsItems([])}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-500 hover:text-rose-600 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={addManualGoodsRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Tambah Jasa / Item Manual
                    </button>
                  </div>
                </div>

                {/* Live Store Product Search Picker (Master Data) */}
                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={goodsSearchInputRef}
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
                        addProductToGoods(matchedProducts[0]);
                        setProductPickerOpen(false);
                      }
                    }}
                    placeholder="Klik atau ketik nama barang / SKU / barcode dari Master Data (satuan, harga & potong stok otomatis)..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-xl focus:outline-none focus:border-brand-600"
                  />
                  {productPickerOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-20 max-h-60 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121620] shadow-lg divide-y divide-zinc-100 dark:divide-zinc-800">
                      {matchedProducts.length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-zinc-500">
                          Barang tidak ditemukan di Master Data. Gunakan tombol &ldquo;Tambah Jasa / Item Manual&rdquo; jika ini jasa fotokopi/print.
                        </div>
                      ) : (
                        matchedProducts.map((p) => {
                          const branchStock = getProductBranchStock(p, formBranchId);
                          const instansiPrice = p.priceGold > 0 ? p.priceGold : p.priceRetail;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                addProductToGoods(p);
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
                                {formatRupiah(instansiPrice)}/{p.unit}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                {/* Goods Table */}
                <div className="overflow-x-auto border border-zinc-200/90 dark:border-zinc-800 rounded-xl">
                  {formGoodsItems.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                      Belum ada barang orderan. Cari barang di kotak pencarian di atas untuk menarik langsung dari stok toko.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                          <th className="py-2.5 px-2.5 w-8 text-center">No</th>
                          <th className="py-2.5 px-2">Nama Barang</th>
                          <th className="py-2.5 px-2 w-20 text-center">Qty</th>
                          <th className="py-2.5 px-2 w-28">Volume</th>
                          <th className="py-2.5 px-2 w-32 text-right">Harga (Rp)</th>
                          <th className="py-2.5 px-2 w-28 text-right">Jumlah</th>
                          <th className="py-2.5 px-2 w-24 text-center">Potong Stok</th>
                          <th className="py-2.5 px-2 w-9" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                        {formGoodsItems.map((item, idx) => {
                          const linkedProd = item.productId
                            ? products.find((p) => p.id === item.productId)
                            : undefined;
                          const availStock = linkedProd
                            ? getProductBranchStock(linkedProd, formBranchId)
                            : null;
                          const neededBaseQty =
                            (Number(item.qty) || 0) * (Number(item.baseQtyMultiplier) || 1);
                          const projectedStock =
                            availStock !== null && item.deductStock
                              ? availStock - neededBaseQty
                              : availStock;
                          const isInsufficient =
                            availStock !== null &&
                            item.deductStock &&
                            !editingOrder &&
                            neededBaseQty > availStock;
                          const subtotal = Math.round(
                            (Number(item.qty) || 0) * (Number(item.unitPrice) || 0)
                          );

                          return (
                            <tr key={item.id}>
                              <td className="py-2 px-2.5 text-center font-mono text-zinc-500">
                                {idx + 1}
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  value={item.name}
                                  onChange={(e) =>
                                    setFormGoodsItems((prev) =>
                                      prev.map((row) =>
                                        row.id === item.id
                                          ? { ...row, name: e.target.value }
                                          : row
                                      )
                                    )
                                  }
                                  placeholder="Nama barang atau jasa (mis. PRINT COPY)"
                                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                                />
                                {linkedProd ? (
                                  <div
                                    className={`mt-0.5 text-[10px] font-mono flex flex-wrap items-center gap-1.5 ${
                                      isInsufficient
                                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                        : 'text-zinc-500 dark:text-zinc-400'
                                    }`}
                                  >
                                    <Package className="w-3 h-3 text-brand-600 shrink-0" />
                                    <span>
                                      {linkedProd.sku} · Stok: {formatNumber(availStock ?? 0)}
                                      {item.deductStock && !editingOrder
                                        ? ` → Sisa: ${formatNumber(projectedStock ?? 0)} ${linkedProd.unit}`
                                        : ` ${linkedProd.unit}`}
                                      {isInsufficient ? ' (Stok tidak cukup!)' : ''}
                                    </span>
                                  </div>
                                ) : (
                                  <div className="mt-1">
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          linkGoodsRowToMasterProduct(item.id, e.target.value);
                                        }
                                      }}
                                      className="w-full max-w-xs px-2 py-1 text-[11px] bg-zinc-50 dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-600 dark:text-zinc-400 focus:outline-none focus:border-brand-600"
                                    >
                                      <option value="">
                                        Hubungkan ke Master Data (potong stok otomatis)...
                                      </option>
                                      {activeProducts.map((p) => (
                                        <option key={p.id} value={p.id}>
                                          {p.name} — Stok: {formatNumber(getProductBranchStock(p, formBranchId))} {p.unit}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="number"
                                  min={1}
                                  value={item.qty}
                                  onChange={(e) =>
                                    setFormGoodsItems((prev) =>
                                      prev.map((row) =>
                                        row.id === item.id
                                          ? { ...row, qty: Math.max(1, Number(e.target.value) || 1) }
                                          : row
                                      )
                                    )
                                  }
                                  className="w-full px-2 py-1.5 text-center font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                                />
                              </td>
                              <td className="py-1.5 px-2">
                                {linkedProd && linkedProd.packUnit && (linkedProd.packConversion || 0) > 1 ? (
                                  <select
                                    value={item.baseQtyMultiplier > 1 ? 'pack' : 'base'}
                                    onChange={(e) => {
                                      const usePack = e.target.value === 'pack';
                                      const conv = linkedProd.packConversion || 1;
                                      const basePrice =
                                        linkedProd.priceGold > 0
                                          ? linkedProd.priceGold
                                          : linkedProd.priceRetail;
                                      setFormGoodsItems((prev) =>
                                        prev.map((row) =>
                                          row.id === item.id
                                            ? {
                                                ...row,
                                                unit: (usePack
                                                  ? linkedProd.packUnit || linkedProd.unit
                                                  : linkedProd.unit
                                                ).toUpperCase(),
                                                baseQtyMultiplier: usePack ? conv : 1,
                                                unitPrice: usePack ? basePrice * conv : basePrice,
                                              }
                                            : row
                                        )
                                      );
                                    }}
                                    className="w-full px-2 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                                  >
                                    <option value="base">
                                      {(linkedProd.unit || 'PCS').toUpperCase()}
                                    </option>
                                    <option value="pack">
                                      {linkedProd.packUnit.toUpperCase()} (×{linkedProd.packConversion})
                                    </option>
                                  </select>
                                ) : (
                                  <input
                                    value={item.unit}
                                    onChange={(e) =>
                                      setFormGoodsItems((prev) =>
                                        prev.map((row) =>
                                          row.id === item.id
                                            ? { ...row, unit: e.target.value.toUpperCase() }
                                            : row
                                        )
                                      )
                                    }
                                    placeholder="PCS / RIM"
                                    className="w-full px-2 py-1.5 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                                  />
                                )}
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="number"
                                  min={0}
                                  value={item.unitPrice || ''}
                                  onChange={(e) =>
                                    setFormGoodsItems((prev) =>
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
                                  placeholder="0"
                                  className="w-full px-2.5 py-1.5 text-right font-mono tabular-nums text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                                />
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                                {formatNumber(subtotal)}
                              </td>
                              <td className="py-2 px-2 text-center">
                                {linkedProd ? (
                                  <label className="inline-flex items-center gap-1 cursor-pointer text-[11px] text-brand-700 dark:text-brand-400 font-medium font-mono">
                                    <input
                                      type="checkbox"
                                      checked={item.deductStock}
                                      onChange={(e) =>
                                        setFormGoodsItems((prev) =>
                                          prev.map((row) =>
                                            row.id === item.id
                                              ? { ...row, deductStock: e.target.checked }
                                              : row
                                          )
                                        )
                                      }
                                      className="h-3.5 w-3.5 rounded border-zinc-300 text-brand-700"
                                    />
                                    <span>
                                      {item.deductStock ? `-${formatNumber(neededBaseQty)}` : 'Off'}
                                    </span>
                                  </label>
                                ) : (
                                  <span className="text-[11px] text-zinc-400">Non-Stok</span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFormGoodsItems((prev) =>
                                      prev.filter((r) => r.id !== item.id)
                                    )
                                  }
                                  className="p-1 text-zinc-400 hover:text-rose-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5">
                  <div className="italic text-zinc-600 dark:text-zinc-400">
                    Terbilang:{' '}
                    <strong className="not-italic text-zinc-800 dark:text-zinc-200">
                      {terbilangRupiah(formTotals.goodsGrandTotal)}
                    </strong>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                    <label className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
                      <span>PPN:</span>
                      <input
                        type="number"
                        min={0}
                        value={formGoodsPpn || ''}
                        onChange={(e) => setFormGoodsPpn(Math.max(0, Number(e.target.value) || 0))}
                        placeholder="0"
                        className="w-24 px-2 py-1 text-right bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                      />
                    </label>
                    <span className="font-bold text-zinc-900 dark:text-zinc-100">
                      Grand Total Orderan: {formatRupiah(formTotals.goodsGrandTotal)}
                    </span>
                  </div>
                </div>
              </div>

              {/* SECTION 3: NOTE RECONCILIATION & SIGNATURES */}
              <div className="border-t border-zinc-200/90 dark:border-zinc-800 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-6 space-y-3">
                  <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    3. Penandatangan &amp; Catatan
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Nama Marketing
                      </label>
                      <input
                        value={formMarketingName}
                        onChange={(e) => setFormMarketingName(e.target.value)}
                        placeholder="Contoh: TITI KHOTIMAH"
                        className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Nama Accounting
                      </label>
                      <input
                        value={formAccountingName}
                        onChange={(e) => setFormAccountingName(e.target.value)}
                        placeholder="Contoh: MELLY"
                        className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Catatan Internal (Opsional)
                    </label>
                    <input
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      placeholder="Mis. Transfer pengembalian ke rekening bendahara BOS..."
                      className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                </div>

                {/* Live NOTE Reconciliation Box */}
                <div className="lg:col-span-6 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60 p-4 space-y-2 text-xs">
                  <div className="font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide text-[11px]">
                    NOTE — Rekap Penyelesaian SIPLah
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-zinc-600 dark:text-zinc-400">Total Invoice SIPLAH (Dana Terima)</span>
                    <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {formatRupiah(formTotals.totalReceivedAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-zinc-600 dark:text-zinc-400">Total Invoice ( Orderan Barang )</span>
                    <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {formatRupiah(formTotals.goodsGrandTotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-zinc-600 dark:text-zinc-400">Jasa SIPLAH</span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRupiah(formTotals.serviceGrandTotal)}
                    </span>
                  </div>
                  <div className="border-t border-zinc-200 dark:border-zinc-800 pt-2 mt-1 flex items-center justify-between text-sm">
                    <span className="font-bold text-zinc-900 dark:text-zinc-100">
                      {formTotals.refundAmount >= 0
                        ? 'Total Pengembalian Uang'
                        : 'Sisa Kurang Bayar Sekolah'}
                    </span>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        formTotals.refundAmount >= 0
                          ? 'text-brand-700 dark:text-brand-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatRupiah(Math.abs(formTotals.refundAmount))}
                    </span>
                  </div>
                </div>
              </div>

              {formError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
                  {formError}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs sm:text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveOrder(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 bg-white dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-700 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 text-brand-700 dark:text-brand-400" />
                {saving ? 'Menyimpan...' : 'Simpan & Potong Stok'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveOrder(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                {saving ? 'Menyimpan...' : 'Simpan & Cetak PDF'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Delete Confirm Modal */}
      {confirmDeleteOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Hapus Invoice SIPLah?
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Invoice <strong>{confirmDeleteOrder.invoiceNumber}</strong> ({confirmDeleteOrder.schoolName}) akan dihapus.
              {confirmDeleteOrder.stockDeducted
                ? ' Stok barang yang sebelumnya terpotong akan otomatis dikembalikan ke cabang.'
                : ''}
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteOrder(null)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteSiplahOrderApi(confirmDeleteOrder.id);
                  await onRefreshState();
                  setConfirmDeleteOrder(null);
                  setNotice({
                    type: 'ok',
                    text: `Invoice ${confirmDeleteOrder.invoiceNumber} dihapus dan stok terkait dikembalikan.`,
                  });
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Smart Excel Rekap SIPLah Auto-Invoice Modal */}
      {excelImportResult && (
        <SiplahExcelImportModal
          parsedResult={excelImportResult}
          store={store}
          activeBranch={activeBranch}
          branches={branches}
          isBranchLocked={isBranchLocked}
          products={products}
          members={members}
          existingOrders={siplahOrders}
          defaultPic={
            readSavedSignatures().defaultPic || operatorName.split(' ')[0]?.toUpperCase() || ''
          }
          knownSiplahAccounts={uniqueSiplahAccounts}
          defaultMarketing={readSavedSignatures().marketing}
          defaultAccounting={readSavedSignatures().accounting}
          marketplaces={MARKETPLACES}
          generateInvoiceNo={(seqOffset) =>
            generateSiplahInvoiceNo(store.name, siplahOrders.length + seqOffset)
          }
          onClose={() => setExcelImportResult(null)}
          onOpenFullFormForGroup={(prefill) => {
            setExcelImportResult(null);
            openCreateModal(prefill);
          }}
          onCompleted={async (summaryText) => {
            await onRefreshState();
            setExcelImportResult(null);
            setNotice({ type: 'ok', text: summaryText });
          }}
        />
      )}

      <BulkDeleteConfirmModal
        open={bulkConfirmOpen}
        count={selectedIds.length}
        itemLabel="invoice SIPLah"
        description={`Sebanyak ${formatNumber(selectedIds.length)} invoice SIPLah terpilih akan dihapus permanen. Seluruh stok barang yang terpotong dari invoice tersebut akan otomatis dikembalikan ke stok toko.`}
        deleting={bulkDeleting}
        onCancel={() => setBulkConfirmOpen(false)}
        onConfirm={handleBulkDelete}
      />
    </div>
  );
};
