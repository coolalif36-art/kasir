import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  ArrowUpDown,
  BookOpen,
  Building2,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  CategoryRecord,
  Distributor,
  getProductBranchStock,
  isBookCategoryName,
  Product,
  ProductType,
  resolveProductType,
  STOCK_LOG_LABELS,
  StockLogRecord,
  StoreConfig,
  UnitRecord,
} from '../types/pos';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import {
  adjustProductStockApi,
  bulkDeleteProductsApi,
  deleteProductApi,
  importExcelProductsApi,
  ProductPayload,
  saveProductApi,
  transferBranchStockApi,
  uploadStorageFileApi,
} from '../lib/apiClient';
import {
  downloadExcelTemplate,
  ExcelProductRow,
  exportProductsToExcel,
  parseExcelProductsFile,
} from '../lib/excelImport';
import { exportInventoryReportPdf, exportStockLogsPdf } from '../lib/pdfReports';
import {
  BulkDeleteConfirmModal,
  BulkSelectionBar,
  DEFAULT_PAGE_SIZE,
  TablePagination,
} from './TablePagination';
import { ProductMutationModal } from './ProductMutationModal';
import { SkuSettingsModal } from './SkuSettingsModal';
import { generateNextSku, resolveSkuSettings } from '../lib/skuGenerator';

interface InventoryViewProps {
  store: StoreConfig;
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  operatorName: string;
  categories: CategoryRecord[];
  units: UnitRecord[];
  products: Product[];
  distributors: Distributor[];
  stockLogs: StockLogRecord[];
  canManage: boolean;
  canSeeCost: boolean;
  canAdjustStock: boolean;
  onRefreshState: () => Promise<void>;
}

const EMPTY_FORM: ProductPayload = {
  sku: '',
  barcode: '',
  name: '',
  productType: 'atk',
  category: 'Alat Tulis & Pulpen',
  publisherBrand: '',
  authorVariant: '',
  shelfLocation: '',
  unit: 'pcs',
  packUnit: '',
  packConversion: 1,
  distributorId: '',
  costPrice: 0,
  priceRetail: 0,
  priceMember: 0,
  priceGold: 0,
  priceWholesale: 0,
  wholesaleMinQty: 5,
  stock: 0,
  minStock: 5,
  active: true,
};

export const InventoryView: React.FC<InventoryViewProps> = ({
  store,
  branches,
  activeBranch,
  isBranchLocked,
  operatorName,
  categories,
  units,
  products,
  distributors,
  stockLogs,
  canManage,
  canSeeCost,
  canAdjustStock,
  onRefreshState,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<'catalog' | 'logs'>('catalog');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ProductType>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('Semua');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [skuSettingsOpen, setSkuSettingsOpen] = useState(false);
  const [mutationProduct, setMutationProduct] = useState<Product | null>(null);
  const [formType, setFormType] = useState<ProductType>('atk');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductPayload>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const skuSettings = useMemo(() => resolveSkuSettings(store), [store]);

  const logCountByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const log of stockLogs) {
      map.set(log.productId, (map.get(log.productId) || 0) + 1);
    }
    return map;
  }, [stockLogs]);

  const activeCategoryNames = useMemo(() => {
    const names = categories.filter((c) => c.active).map((c) => c.name);
    for (const p of products) {
      if (p.category && !names.includes(p.category)) names.push(p.category);
    }
    return names.length > 0 ? names : ['Umum'];
  }, [categories, products]);

  const bookCategoryOptions = useMemo(() => {
    const active = categories.filter((c) => c.active).map((c) => c.name);
    const books = active.filter((name) => isBookCategoryName(name));
    const others = active.filter((name) => !isBookCategoryName(name));
    const combined = books.length > 0 ? [...books, ...others] : active;
    if (form.category && !combined.includes(form.category)) {
      combined.unshift(form.category);
    }
    return {
      primary: books.length > 0 ? books : combined,
      secondary: books.length > 0 ? others : [],
      all: combined.length > 0 ? combined : ['Buku Pelajaran & Sekolah'],
    };
  }, [categories, form.category]);

  const atkCategoryOptions = useMemo(() => {
    const active = categories.filter((c) => c.active).map((c) => c.name);
    const nonBooks = active.filter((name) => !isBookCategoryName(name));
    const books = active.filter((name) => isBookCategoryName(name));
    const combined = nonBooks.length > 0 ? [...nonBooks, ...books] : active;
    if (form.category && !combined.includes(form.category)) {
      combined.unshift(form.category);
    }
    return {
      primary: nonBooks.length > 0 ? nonBooks : combined,
      secondary: nonBooks.length > 0 ? books : [],
      all: combined.length > 0 ? combined : ['Alat Tulis & Pulpen'],
    };
  }, [categories, form.category]);

  const unitOptions = useMemo(() => {
    const names = units.filter((u) => u.active).map((u) => u.name);
    if (form.unit && !names.includes(form.unit)) {
      names.push(form.unit);
    }
    return names.length > 0 ? names : ['pcs'];
  }, [units, form.unit]);

  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [adjustMode, setAdjustMode] = useState<'restock' | 'adjustment'>('restock');
  const [adjustQty, setAdjustQty] = useState<string>('10');
  const [adjustReason, setAdjustReason] = useState<string>('');
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  const [transferProduct, setTransferProduct] = useState<Product | null>(null);
  const [transferFromId, setTransferFromId] = useState<string>('');
  const [transferToId, setTransferToId] = useState<string>('');
  const [transferQty, setTransferQty] = useState<string>('1');
  const [transferNote, setTransferNote] = useState<string>('');
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importRows, setImportRows] = useState<ExcelProductRow[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResultMsg, setImportResultMsg] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [catalogPage, setCatalogPage] = useState(1);
  const [logsPage, setLogsPage] = useState(1);

  const activeBranches = useMemo(
    () => branches.filter((b) => b.active),
    [branches]
  );

  const kpis = useMemo(() => {
    const activeCount = products.filter((p) => p.active).length;
    const bookCount = products.filter((p) => resolveProductType(p) === 'book').length;
    const atkCount = products.length - bookCount;
    const lowCount = products.filter((p) => {
      const s = getProductBranchStock(p, activeBranch.id);
      return s > 0 && s <= p.minStock;
    }).length;
    const outCount = products.filter(
      (p) => getProductBranchStock(p, activeBranch.id) <= 0
    ).length;
    const assetValue = products.reduce(
      (sum, p) => sum + getProductBranchStock(p, activeBranch.id) * p.costPrice,
      0
    );
    return { activeCount, bookCount, atkCount, lowCount, outCount, assetValue };
  }, [products, activeBranch.id]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const branchStock = getProductBranchStock(p, activeBranch.id);
      if (typeFilter !== 'all' && resolveProductType(p) !== typeFilter) return false;
      if (categoryFilter !== 'Semua' && p.category !== categoryFilter) return false;
      if (stockFilter === 'low' && !(branchStock > 0 && branchStock <= p.minStock)) return false;
      if (stockFilter === 'out' && branchStock > 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.distributorName.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.publisherBrand || '').toLowerCase().includes(q) ||
        (p.authorVariant || '').toLowerCase().includes(q) ||
        (p.shelfLocation || '').toLowerCase().includes(q)
      );
    });
  }, [products, activeBranch.id, search, typeFilter, categoryFilter, stockFilter]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return stockLogs;
    return stockLogs.filter(
      (log) =>
        log.productName.toLowerCase().includes(q) ||
        log.reason.toLowerCase().includes(q) ||
        log.referenceId.toLowerCase().includes(q)
    );
  }, [stockLogs, search]);

  useEffect(() => {
    setCatalogPage(1);
    setLogsPage(1);
  }, [search, typeFilter, categoryFilter, stockFilter, activeBranch.id]);

  useEffect(() => {
    const validIds = new Set(products.map((p) => p.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [products]);

  const safeCatalogPage = Math.min(
    catalogPage,
    Math.max(1, Math.ceil(filteredProducts.length / DEFAULT_PAGE_SIZE))
  );
  const paginatedProducts = useMemo(() => {
    const start = (safeCatalogPage - 1) * DEFAULT_PAGE_SIZE;
    return filteredProducts.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredProducts, safeCatalogPage]);

  const safeLogsPage = Math.min(
    logsPage,
    Math.max(1, Math.ceil(filteredLogs.length / DEFAULT_PAGE_SIZE))
  );
  const paginatedLogs = useMemo(() => {
    const start = (safeLogsPage - 1) * DEFAULT_PAGE_SIZE;
    return filteredLogs.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredLogs, safeLogsPage]);

  const allOnPageSelected =
    paginatedProducts.length > 0 && paginatedProducts.every((p) => selectedIds.has(p.id));

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        paginatedProducts.forEach((p) => next.delete(p.id));
      } else {
        paginatedProducts.forEach((p) => next.add(p.id));
      }
      return next;
    });
  };

  const handleBulkDeleteProducts = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      await bulkDeleteProductsApi(Array.from(selectedIds));
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
      await onRefreshState();
    } finally {
      setBulkDeleting(false);
    }
  };

  const validImportRows = useMemo(() => importRows.filter((r) => !r.error), [importRows]);

  const buildAutoSku = (mode: ProductType, categoryName: string, overrideSettings = skuSettings) =>
    generateNextSku({
      products,
      categories,
      mode,
      categoryName,
      settings: overrideSettings,
      excludeProductId: editingProduct?.id,
    });

  const openCreateModal = (mode: ProductType) => {
    setEditingProduct(null);
    setFormType(mode);
    const defaultCat =
      mode === 'book'
        ? bookCategoryOptions.primary[0] || 'Buku Pelajaran & Sekolah'
        : atkCategoryOptions.primary[0] || 'Alat Tulis & Pulpen';
    const defaultUnit =
      mode === 'book'
        ? unitOptions.find((u) => u.toLowerCase() === 'eksemplar') || unitOptions[0] || 'eksemplar'
        : unitOptions.find((u) => u.toLowerCase() === 'pcs') || unitOptions[0] || 'pcs';
    const nextSku = skuSettings.autoGenerate
      ? generateNextSku({
          products,
          categories,
          mode,
          categoryName: defaultCat,
          settings: skuSettings,
        })
      : '';
    setForm({
      ...EMPTY_FORM,
      productType: mode,
      category: defaultCat,
      unit: defaultUnit,
      sku: nextSku,
      wholesaleMinQty: mode === 'book' ? 5 : 12,
    });
    setFormError(null);
    setProductModalOpen(true);
  };

  const handleSwitchFormType = (nextType: ProductType) => {
    setFormType(nextType);
    const nextDefaultCat =
      nextType === 'book'
        ? bookCategoryOptions.primary[0] || form.category
        : atkCategoryOptions.primary[0] || form.category;
    const nextDefaultUnit =
      nextType === 'book'
        ? unitOptions.find((u) => u.toLowerCase() === 'eksemplar') || form.unit
        : unitOptions.find((u) => u.toLowerCase() === 'pcs') || form.unit;
    setForm((prev) => ({
      ...prev,
      productType: nextType,
      category: editingProduct ? prev.category : nextDefaultCat,
      unit: editingProduct ? prev.unit : nextDefaultUnit,
      sku:
        !editingProduct && skuSettings.autoGenerate
          ? generateNextSku({
              products,
              categories,
              mode: nextType,
              categoryName: nextDefaultCat,
              settings: skuSettings,
            })
          : prev.sku,
    }));
  };

  const handleRegenerateFormSku = () => {
    const nextSku = buildAutoSku(formType, form.category);
    setForm((prev) => ({ ...prev, sku: nextSku }));
  };

  const handleFormCategoryChange = (nextCategory: string) => {
    setForm((prev) => {
      const shouldUpdateSku =
        !editingProduct && skuSettings.autoGenerate && skuSettings.useCategoryCode;
      return {
        ...prev,
        category: nextCategory,
        sku: shouldUpdateSku
          ? generateNextSku({
              products,
              categories,
              mode: formType,
              categoryName: nextCategory,
              settings: skuSettings,
            })
          : prev.sku,
      };
    });
  };

  const openEditModal = (product: Product) => {
    const detectedType = resolveProductType(product);
    setEditingProduct(product);
    setFormType(detectedType);
    setForm({
      sku: product.sku,
      barcode: product.barcode,
      name: product.name,
      productType: detectedType,
      category: product.category,
      publisherBrand: product.publisherBrand || '',
      authorVariant: product.authorVariant || '',
      shelfLocation: product.shelfLocation || '',
      unit: product.unit,
      packUnit: product.packUnit || '',
      packConversion: product.packConversion && product.packConversion > 1 ? product.packConversion : 1,
      distributorId: product.distributorId || '',
      costPrice: product.costPrice,
      priceRetail: product.priceRetail,
      priceMember: product.priceMember,
      priceGold: product.priceGold,
      priceWholesale: product.priceWholesale,
      wholesaleMinQty: product.wholesaleMinQty,
      stock: getProductBranchStock(product, activeBranch.id),
      minStock: product.minStock,
      active: product.active,
    });
    setFormError(null);
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await saveProductApi(
        { ...form, productType: formType, branchId: activeBranch.id },
        editingProduct?.id
      );
      await onRefreshState();
      setProductModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan produk.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustProduct) return;
    const rawQty = Number(adjustQty);
    if (!Number.isFinite(rawQty) || rawQty === 0) {
      setAdjustError('Masukkan jumlah perubahan stok yang valid.');
      return;
    }
    const delta = adjustMode === 'restock' ? Math.abs(rawQty) : rawQty;
    setAdjustSaving(true);
    setAdjustError(null);
    try {
      await adjustProductStockApi(adjustProduct.id, {
        type: adjustMode,
        quantityChange: delta,
        reason: adjustReason,
        branchId: activeBranch.id,
      });
      await onRefreshState();
      setAdjustProduct(null);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'Gagal memperbarui stok.');
    } finally {
      setAdjustSaving(false);
    }
  };

  const openTransferModal = (product: Product) => {
    const fromId = activeBranch.id;
    const toId = activeBranches.find((b) => b.id !== fromId)?.id || '';
    setTransferProduct(product);
    setTransferFromId(fromId);
    setTransferToId(toId);
    setTransferQty('1');
    setTransferNote('');
    setTransferError(null);
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferProduct) return;
    const qtyNum = Math.round(Number(transferQty) || 0);
    const avail = getProductBranchStock(transferProduct, transferFromId);
    if (!transferFromId || !transferToId || transferFromId === transferToId) {
      setTransferError('Pilih cabang asal dan cabang tujuan yang berbeda.');
      return;
    }
    if (qtyNum <= 0 || qtyNum > avail) {
      setTransferError(`Jumlah transfer harus antara 1 hingga ${avail} ${transferProduct.unit}.`);
      return;
    }
    setTransferring(true);
    setTransferError(null);
    try {
      await transferBranchStockApi({
        productId: transferProduct.id,
        fromBranchId: transferFromId,
        toBranchId: transferToId,
        qty: qtyNum,
        notes: transferNote.trim(),
      });
      await onRefreshState();
      setTransferProduct(null);
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : 'Gagal memindahkan stok antar cabang.');
    } finally {
      setTransferring(false);
    }
  };

  const importFileArchiveRef = useRef<{
    fileName: string;
    contentBase64: string;
    contentType: string;
  } | null>(null);

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportResultMsg(null);
    setImportFileName(file.name);
    importFileArchiveRef.current = null;
    try {
      const parsed = await parseExcelProductsFile(file);
      setImportRows(parsed);
      if (file.size <= 8 * 1024 * 1024) {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        importFileArchiveRef.current = {
          fileName: file.name,
          contentBase64: btoa(binary),
          contentType:
            file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        };
      }
    } catch (err) {
      setImportRows([]);
      setImportError(err instanceof Error ? err.message : 'Gagal membaca file Excel.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExecuteImport = async () => {
    if (validImportRows.length === 0) return;
    setImporting(true);
    setImportError(null);
    try {
      const res = await importExcelProductsApi(validImportRows, activeBranch.id);
      if (importFileArchiveRef.current) {
        uploadStorageFileApi({
          folder: 'imports',
          ...importFileArchiveRef.current,
        }).catch(() => {
          // Non-blocking archive when Supabase Storage is inactive
        });
        importFileArchiveRef.current = null;
      }
      await onRefreshState();
      setImportResultMsg(
        `Import selesai ke ${activeBranch.name}: ${res.createdCount} barang baru ditambahkan, ${res.updatedCount} SKU diperbarui.`
      );
      setImportRows([]);
      setImportFileName('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Gagal mengimpor data barang.');
    } finally {
      setImporting(false);
    }
  };

  const retailMarginPct =
    form.priceRetail > 0 && canSeeCost
      ? (((form.priceRetail - form.costPrice) / form.priceRetail) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-6">
      {/* 4-Column Inventory KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Total SKU Aktif</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(kpis.activeCount)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            {kpis.bookCount} Buku · {kpis.atkCount} ATK &amp; Lainnya
          </p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Stok Menipis ({activeBranch.code})</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              kpis.lowCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-900 dark:text-zinc-100'
            }`}
          >
            {formatNumber(kpis.lowCount)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Di bawah batas minimum</p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Stok Habis ({activeBranch.code})</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              kpis.outCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-900 dark:text-zinc-100'
            }`}
          >
            {formatNumber(kpis.outCount)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Restok atau transfer cabang</p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Aset Stok {activeBranch.name}</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1 truncate">
            {canSeeCost ? formatRupiah(kpis.assetValue) : 'Terbatas'}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            {canSeeCost ? 'Valuasi HPP cabang aktif' : 'Akses HPP dibatasi peran'}
          </p>
        </div>
      </div>

      {/* Main Catalog & Logs Container */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-zinc-200/90 dark:border-zinc-800 space-y-3">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
                <button
                  type="button"
                  onClick={() => setActiveTab('catalog')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                    activeTab === 'catalog'
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  Katalog &amp; Multi-Harga
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('logs')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                    activeTab === 'logs'
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  Mutasi Stok ({stockLogs.length})
                </button>
              </div>

              {activeTab === 'catalog' && (
                <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
                  {(
                    [
                      ['all', `Semua (${products.length})`],
                      ['book', `Buku (${kpis.bookCount})`],
                      ['atk', `ATK & Lainnya (${kpis.atkCount})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTypeFilter(key)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                        typeFilter === key
                          ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {canManage && activeTab === 'catalog' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSkuSettingsOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500" />
                  Setting SKU
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportError(null);
                    setImportResultMsg(null);
                    setImportRows([]);
                    setImportFileName('');
                    setImportModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500" />
                  Import Excel
                </button>
                <button
                  type="button"
                  onClick={() => openCreateModal('book')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-zinc-900 dark:bg-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-zinc-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  + Input Buku
                </button>
                <button
                  type="button"
                  onClick={() => openCreateModal('atk')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Input ATK &amp; Lainnya
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-800/70">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    activeTab === 'catalog'
                      ? 'Cari judul buku, ATK, ISBN, penerbit, atau rak...'
                      : 'Cari riwayat mutasi...'
                  }
                  className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-brand-600"
                />
              </div>

              {activeTab === 'catalog' && (
                <>
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-brand-600"
                  >
                    <option value="Semua">Semua Kategori</option>
                    {activeCategoryNames.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>

                  <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
                    {(
                      [
                        ['all', 'Semua Stok'],
                        ['low', 'Menipis'],
                        ['out', 'Habis'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setStockFilter(key)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                          stockFilter === key
                            ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeTab === 'catalog' ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      exportProductsToExcel({
                        products: filteredProducts,
                        includeCost: canSeeCost,
                        scope: typeFilter,
                        branchId: activeBranch.id,
                        branchLabel: activeBranch.name,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Export Excel
                    {typeFilter === 'book'
                      ? ' (Buku)'
                      : typeFilter === 'atk'
                        ? ' (ATK)'
                        : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportInventoryReportPdf({
                        store,
                        operatorName,
                        products: filteredProducts,
                        includeCost: canSeeCost,
                        scope: 'book',
                        categoryLabel: categoryFilter === 'Semua' ? 'Semua Kategori' : categoryFilter,
                        branchId: activeBranch.id,
                        branchLabel: activeBranch.name,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    PDF Data Buku
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportInventoryReportPdf({
                        store,
                        operatorName,
                        products: filteredProducts,
                        includeCost: canSeeCost,
                        scope: 'atk',
                        categoryLabel: categoryFilter === 'Semua' ? 'Semua Kategori' : categoryFilter,
                        branchId: activeBranch.id,
                        branchLabel: activeBranch.name,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    PDF Data ATK
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => exportStockLogsPdf({ store, operatorName, logs: filteredLogs })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  PDF Mutasi Stok
                </button>
              )}
            </div>
          </div>
        </div>

        {activeTab === 'catalog' ? (
          <>
            {canManage && (
              <BulkSelectionBar
                selectedCount={selectedIds.size}
                totalSelectableCount={filteredProducts.length}
                allOnPageSelected={allOnPageSelected}
                itemLabel="barang"
                deleting={bulkDeleting}
                onSelectAllFiltered={() =>
                  setSelectedIds(new Set(filteredProducts.map((p) => p.id)))
                }
                onClearSelection={() => setSelectedIds(new Set())}
                onRequestDelete={() => setBulkDeleteOpen(true)}
              />
            )}
            <div className="overflow-x-auto">
              {filteredProducts.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Belum ada barang di daftar ini</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Tambahkan barang manual atau gunakan menu Import Excel untuk unggah katalog massal.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      {canManage && (
                        <th className="py-3 pl-4 pr-2 w-10">
                          <input
                            type="checkbox"
                            checked={allOnPageSelected}
                            onChange={toggleSelectPage}
                            aria-label="Pilih semua barang di halaman ini"
                            className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                          />
                        </th>
                      )}
                      <th className="py-3 px-4">Buku / ATK, Penerbit &amp; Rak</th>
                      <th className="py-3 px-3 text-right">Stok ({activeBranch.code})</th>
                      {canSeeCost && <th className="py-3 px-3 text-right">HPP</th>}
                      <th className="py-3 px-3 text-right">Eceran</th>
                      <th className="py-3 px-3 text-right">Member</th>
                      <th className="py-3 px-3 text-right">Instansi</th>
                      <th className="py-3 px-3 text-right">Grosir</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-sm">
                    {paginatedProducts.map((p) => {
                      const branchStock = getProductBranchStock(p, activeBranch.id);
                      const isOut = branchStock <= 0;
                      const isLow = branchStock > 0 && branchStock <= p.minStock;
                      const isBook = resolveProductType(p) === 'book';
                      const hasPack = Boolean(p.packUnit && (p.packConversion || 1) > 1);
                      const isSelected = selectedIds.has(p.id);
                      return (
                        <tr
                          key={p.id}
                          className={`transition-colors ${
                            isSelected
                              ? 'bg-brand-50/50 dark:bg-brand-950/25'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                          }`}
                        >
                          {canManage && (
                            <td className="py-3 pl-4 pr-2 w-10">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectRow(p.id)}
                                aria-label={`Pilih ${p.name}`}
                                className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                              />
                            </td>
                          )}
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[10px] font-mono font-semibold uppercase tracking-wide ${
                                isBook
                                  ? 'text-brand-700 dark:text-brand-500'
                                  : 'text-zinc-500 dark:text-zinc-400'
                              }`}
                            >
                              {isBook ? 'BUKU' : 'ATK'}
                            </span>
                            <span className="font-medium text-zinc-900 dark:text-zinc-100">
                              {p.name}
                            </span>
                          </div>
                          <div className="text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-1.5 mt-0.5">
                            <span className="font-mono">{p.sku}</span>
                            {p.barcode && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-zinc-600 dark:text-zinc-400">
                                  {isBook ? 'ISBN' : 'BC'}: {p.barcode}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{p.category}</span>
                            {p.publisherBrand && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-zinc-700 dark:text-zinc-300 font-medium">{p.publisherBrand}</span>
                              </>
                            )}
                            {p.authorVariant && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{p.authorVariant}</span>
                              </>
                            )}
                            {p.shelfLocation && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-brand-800 dark:text-brand-200">{p.shelfLocation}</span>
                              </>
                            )}
                            {p.distributorName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-zinc-500 dark:text-zinc-400">{p.distributorName}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setMutationProduct(p)}
                            title="Klik untuk cek kartu mutasi detail barang ini"
                            className="text-right group cursor-pointer"
                          >
                            <div
                              className={`font-mono font-semibold tabular-nums group-hover:underline ${
                                isOut
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : isLow
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-zinc-900 dark:text-zinc-100'
                              }`}
                            >
                              {formatNumber(branchStock)} {p.unit}
                            </div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {branches.length > 1
                                ? `Total semua: ${formatNumber(p.stock)}`
                                : isOut
                                  ? 'Habis'
                                  : isLow
                                    ? `Min ${p.minStock}`
                                    : 'Aman'}
                              {hasPack ? ` · 1 ${p.packUnit}=${p.packConversion}` : ''}
                            </div>
                          </button>
                        </td>
                        {canSeeCost && (
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                            {formatRupiah(p.costPrice)}
                          </td>
                        )}
                        <td className="py-3 px-3 text-right font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {formatRupiah(p.priceRetail)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                          {formatRupiah(p.priceMember)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                          {formatRupiah(p.priceGold)}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="font-mono font-medium tabular-nums text-brand-700 dark:text-brand-500">
                            {formatRupiah(p.priceWholesale)}
                          </div>
                          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                            &ge; {p.wholesaleMinQty} {p.unit}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setMutationProduct(p)}
                              title="Cek kartu mutasi detail barang ini"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-brand-800 dark:text-brand-200 border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 hover:bg-brand-100 dark:hover:bg-brand-900/40 rounded-md cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                              Mutasi
                              {(logCountByProductId.get(p.id) || 0) > 0 && (
                                <span className="font-mono text-[10px] opacity-80">
                                  ({logCountByProductId.get(p.id)})
                                </span>
                              )}
                            </button>
                            {canAdjustStock && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdjustProduct(p);
                                    setAdjustMode('restock');
                                    setAdjustQty('10');
                                    setAdjustReason('');
                                    setAdjustError(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                >
                                  <ArrowUpDown className="w-3.5 h-3.5" />
                                  Stok
                                </button>
                                {activeBranches.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => openTransferModal(p)}
                                    title="Transfer stok ke cabang lain"
                                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-brand-700 dark:text-brand-500 border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-900/20 rounded-md hover:bg-brand-100 dark:hover:bg-brand-900/40 cursor-pointer"
                                  >
                                    <ArrowRightLeft className="w-3.5 h-3.5" />
                                    Transfer
                                  </button>
                                )}
                              </>
                            )}
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(p)}
                                  className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  </tbody>
                </table>
              )}
            </div>
            <TablePagination
              totalItems={filteredProducts.length}
              currentPage={safeCatalogPage}
              itemLabel="barang"
              onPageChange={setCatalogPage}
            />
          </>
        ) : (
          <>
            <div className="overflow-x-auto">
              {filteredLogs.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  Belum ada catatan mutasi stok.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-4">Waktu</th>
                      <th className="py-3 px-3">Barang</th>
                      <th className="py-3 px-3">Jenis</th>
                      <th className="py-3 px-3 text-right">Perubahan</th>
                      <th className="py-3 px-3 text-right">Stok Akhir</th>
                      <th className="py-3 px-4">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-sm">
                    {paginatedLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                        <td className="py-3 px-4 text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td className="py-3 px-3 font-medium text-zinc-900 dark:text-zinc-100">
                          {(() => {
                            const matchedProd = products.find((item) => item.id === log.productId);
                            if (!matchedProd) return log.productName;
                            return (
                              <button
                                type="button"
                                onClick={() => setMutationProduct(matchedProd)}
                                className="text-left hover:text-brand-700 dark:hover:text-brand-400 hover:underline cursor-pointer"
                              >
                                {log.productName}
                              </button>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-3 text-xs text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                          {STOCK_LOG_LABELS[log.type]}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                            log.quantityChange >= 0 ? 'text-brand-700 dark:text-brand-500' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {log.quantityChange > 0 ? `+${log.quantityChange}` : log.quantityChange}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                          {log.stockBefore} &rarr; <span className="font-semibold">{log.stockAfter}</span>
                        </td>
                        <td className="py-3 px-4 text-xs text-zinc-600 dark:text-zinc-400">
                          {log.reason}{' '}
                          <span className="text-zinc-400 dark:text-zinc-500">
                            · {log.actorName}
                            {log.branchName ? ` · ${log.branchName}` : ''}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <TablePagination
              totalItems={filteredLogs.length}
              currentPage={safeLogsPage}
              itemLabel="mutasi stok"
              onPageChange={setLogsPage}
            />
          </>
        )}
      </div>

      {/* Excel Import Wizard Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-3xl overflow-hidden my-auto">
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Import Barang Massal dari Excel
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Mendukung format .xlsx, .xls, dan .csv (maksimal 500 barang per file)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="p-4 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">1. Unduh Template Excel</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Isi kolom SKU, Barcode, Nama Produk, Distributor, HPP, Multi-Harga, dan Stok.
                    SKU yang sama otomatis diperbarui.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={downloadExcelTemplate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh Template (.xlsx)
                </button>
              </div>

              <div className="p-5 border border-dashed border-zinc-300 dark:border-zinc-700 rounded-2xl text-center space-y-2.5 bg-white dark:bg-[#121620]">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleExcelFileChange}
                  className="hidden"
                />
                <Upload className="w-6 h-6 text-brand-700 dark:text-brand-500 mx-auto" />
                <div>
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {importFileName ? `File dipilih: ${importFileName}` : '2. Pilih File Excel Anda'}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Data akan ditampilkan sebagai pratinjau sebelum disimpan ke database
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-zinc-900 dark:bg-zinc-100 hover:bg-zinc-800 dark:hover:bg-zinc-200 rounded-lg cursor-pointer dark:text-zinc-950"
                >
                  Pilih File Excel / CSV
                </button>
              </div>

              {importError && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {importError}
                </div>
              )}

              {importResultMsg && (
                <div className="p-3 text-xs text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 rounded-lg font-medium">
                  {importResultMsg}
                </div>
              )}

              {importRows.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      Pratinjau Import ({validImportRows.length} valid dari {importRows.length} baris)
                    </span>
                    {importRows.length > validImportRows.length && (
                      <span className="text-rose-600 dark:text-rose-400">
                        {importRows.length - validImportRows.length} baris tidak valid akan dilewati
                      </span>
                    )}
                  </div>
                  <div className="border border-zinc-200/90 dark:border-zinc-800 rounded-lg overflow-x-auto max-h-60">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/90 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                          <th className="py-2 px-3">SKU</th>
                          <th className="py-2 px-3">Nama Produk</th>
                          <th className="py-2 px-3">Distributor</th>
                          <th className="py-2 px-3 text-right">Eceran</th>
                          <th className="py-2 px-3 text-right">Grosir</th>
                          <th className="py-2 px-3 text-right">Stok</th>
                          <th className="py-2 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                        {importRows.slice(0, 50).map((row, i) => (
                          <tr key={`${row.sku}-${i}`} className={row.error ? 'bg-red-50/60' : ''}>
                            <td className="py-2 px-3 font-mono">{row.sku}</td>
                            <td className="py-2 px-3 font-medium text-zinc-900 dark:text-zinc-100">{row.name || '-'}</td>
                            <td className="py-2 px-3 text-zinc-600 dark:text-zinc-400">{row.distributorName || '-'}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {formatRupiah(row.priceRetail)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {formatRupiah(row.priceWholesale)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">{row.stock}</td>
                            <td className="py-2 px-3">
                              {row.error ? (
                                <span className="text-rose-600 dark:text-rose-400 font-medium">{row.error}</span>
                              ) : (
                                <span className="text-brand-700 dark:text-brand-500 font-medium">Siap</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={importing || validImportRows.length === 0}
                onClick={handleExecuteImport}
                className="px-5 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {importing
                  ? 'Mengimpor...'
                  : `Import ${validImportRows.length} Barang ke Katalog`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal (Separated Book vs ATK & Other Categories) */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-2xl overflow-hidden my-auto"
          >
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {editingProduct
                    ? formType === 'book'
                      ? 'Ubah Data Buku & Multi-Harga'
                      : 'Ubah Barang ATK / Lainnya'
                    : formType === 'book'
                      ? 'Input Data Buku Baru'
                      : 'Input Barang ATK & Kategori Lain'}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {formType === 'book'
                    ? 'Formulir lengkap khusus buku (ISBN, Pengarang, Penerbit, dan Rak)'
                    : 'Formulir ringkas untuk ATK, kertas, perlengkapan kantor & kategori umum'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => handleSwitchFormType('book')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                      formType === 'book'
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Khusus Buku
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchFormType('atk')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                      formType === 'atk'
                        ? 'bg-brand-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <Package className="w-3.5 h-3.5" />
                    ATK &amp; Lainnya
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
              {formType === 'book' ? (
                /* Formulir Khusus Buku */
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Judul Buku *
                    </label>
                    <input
                      required
                      maxLength={120}
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Contoh: Matematika SMP Kelas 8 Kurikulum Merdeka / Novel Bumi"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Kode SKU Buku *
                      </label>
                      <button
                        type="button"
                        onClick={() => setSkuSettingsOpen(true)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-700 dark:text-brand-400 hover:underline cursor-pointer"
                      >
                        <Settings2 className="w-3 h-3" />
                        Setting SKU
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        required
                        maxLength={40}
                        value={form.sku}
                        onChange={(e) => setForm({ ...form, sku: e.target.value })}
                        placeholder="Otomatis / ketik SKU"
                        className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                      />
                      <button
                        type="button"
                        onClick={handleRegenerateFormSku}
                        title="Generate Kode SKU otomatis berikutnya"
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 border border-zinc-200/90 dark:border-zinc-700 rounded-lg shrink-0 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Auto
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      ISBN-13 / Barcode Buku
                    </label>
                    <input
                      maxLength={64}
                      value={form.barcode}
                      onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                      placeholder="Contoh: 9786020332956"
                      className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Penerbit
                    </label>
                    <input
                      maxLength={80}
                      value={form.publisherBrand || ''}
                      onChange={(e) => setForm({ ...form, publisherBrand: e.target.value })}
                      placeholder="Contoh: Erlangga, Gramedia, Yudhistira, Mizan"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Pengarang / Penulis
                    </label>
                    <input
                      maxLength={80}
                      value={form.authorVariant || ''}
                      onChange={(e) => setForm({ ...form, authorVariant: e.target.value })}
                      placeholder="Contoh: Tere Liye / Tim Kurikulum Merdeka"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Kategori Buku *
                    </label>
                    <select
                      required
                      value={form.category}
                      onChange={(e) => handleFormCategoryChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    >
                      <optgroup label="Kategori Buku">
                        {bookCategoryOptions.primary.map((catName) => (
                          <option key={catName} value={catName}>
                            {catName}
                          </option>
                        ))}
                      </optgroup>
                      {bookCategoryOptions.secondary.length > 0 && (
                        <optgroup label="Kategori Lainnya">
                          {bookCategoryOptions.secondary.map((catName) => (
                            <option key={catName} value={catName}>
                              {catName}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Lokasi Rak Buku
                    </label>
                    <input
                      maxLength={60}
                      value={form.shelfLocation || ''}
                      onChange={(e) => setForm({ ...form, shelfLocation: e.target.value })}
                      placeholder="Contoh: Rak F1 (Fiksi), Rak P2 (Pelajaran)"
                      className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Satuan Buku *
                    </label>
                    <select
                      required
                      value={form.unit}
                      onChange={(e) => setForm({ ...form, unit: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    >
                      {unitOptions.map((unitName) => (
                        <option key={unitName} value={unitName}>
                          {unitName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Distributor / Pemasok Buku
                    </label>
                    <select
                      value={form.distributorId}
                      onChange={(e) => setForm({ ...form, distributorId: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    >
                      <option value="">-- Tanpa Distributor --</option>
                      {distributors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                /* Formulir Ringkas ATK & Kategori Lainnya */
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Nama Barang ATK / Produk *
                    </label>
                    <input
                      required
                      maxLength={120}
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Contoh: Pulpen Gel Joyko 0.5mm Hitam / Kertas HVS A4 75gsm"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Kode SKU *
                      </label>
                      <button
                        type="button"
                        onClick={() => setSkuSettingsOpen(true)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-700 dark:text-brand-400 hover:underline cursor-pointer"
                      >
                        <Settings2 className="w-3 h-3" />
                        Setting SKU
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        required
                        maxLength={40}
                        value={form.sku}
                        onChange={(e) => setForm({ ...form, sku: e.target.value })}
                        placeholder="Otomatis / ketik SKU"
                        className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                      />
                      <button
                        type="button"
                        onClick={handleRegenerateFormSku}
                        title="Generate Kode SKU otomatis berikutnya"
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 border border-zinc-200/90 dark:border-zinc-700 rounded-lg shrink-0 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Auto
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Barcode (Opsional)
                    </label>
                    <input
                      maxLength={64}
                      value={form.barcode}
                      onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                      placeholder="Scan barcode produk"
                      className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Kategori (ATK &amp; Lainnya) *
                    </label>
                    <select
                      required
                      value={form.category}
                      onChange={(e) => handleFormCategoryChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    >
                      <optgroup label="ATK & Kategori Umum">
                        {atkCategoryOptions.primary.map((catName) => (
                          <option key={catName} value={catName}>
                            {catName}
                          </option>
                        ))}
                      </optgroup>
                      {atkCategoryOptions.secondary.length > 0 && (
                        <optgroup label="Kategori Buku">
                          {atkCategoryOptions.secondary.map((catName) => (
                            <option key={catName} value={catName}>
                              {catName}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Merek (Opsional)
                    </label>
                    <input
                      maxLength={80}
                      value={form.publisherBrand || ''}
                      onChange={(e) => setForm({ ...form, publisherBrand: e.target.value })}
                      placeholder="Contoh: SiDU, Joyko, Faber-Castell, Snowman"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Satuan Dasar *
                    </label>
                    <select
                      required
                      value={form.unit}
                      onChange={(e) => setForm({ ...form, unit: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    >
                      {unitOptions.map((unitName) => (
                        <option key={unitName} value={unitName}>
                          {unitName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Distributor Pemasok
                    </label>
                    <select
                      value={form.distributorId}
                      onChange={(e) => setForm({ ...form, distributorId: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                    >
                      <option value="">-- Tanpa Distributor --</option>
                      {distributors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Multi-Satuan Grosir (Pak / Lusin / Box / Dus) - praktis untuk ATK */}
                  <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Satuan Kemasan / Pak (Opsional)
                      </label>
                      <select
                        value={form.packUnit || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setForm({
                            ...form,
                            packUnit: val,
                            packConversion: val ? Math.max(2, form.packConversion || 12) : 1,
                          });
                        }}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
                      >
                        <option value="">-- Tidak ada satuan kemasan --</option>
                        {unitOptions
                          .filter((u) => u !== form.unit)
                          .map((unitName) => (
                            <option key={unitName} value={unitName}>
                              {unitName}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Isi per {form.packUnit || 'Kemasan'} (dalam {form.unit})
                      </label>
                      <input
                        type="number"
                        min={1}
                        disabled={!form.packUnit}
                        value={form.packUnit ? form.packConversion || 12 : 1}
                        onChange={(e) =>
                          setForm({ ...form, packConversion: Math.max(1, Number(e.target.value)) })
                        }
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-200/90 dark:border-zinc-800 rounded-lg disabled:bg-zinc-100 dark:disabled:bg-zinc-800 disabled:text-zinc-400 dark:disabled:text-zinc-500"
                      />
                      {form.packUnit && (form.packConversion || 1) > 1 && (
                        <p className="text-[11px] text-brand-700 dark:text-brand-500 font-mono">
                          1 {form.packUnit} = {form.packConversion} {form.unit}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-zinc-200/90 dark:border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {formType === 'book' ? 'Multi-Harga Buku' : 'Multi-Harga Barang ATK'}
                  </h4>
                  {canSeeCost && (
                    <span className="text-xs font-mono tabular-nums text-brand-700 dark:text-brand-500">
                      Margin Eceran: {retailMarginPct}%
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {canSeeCost && (
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Harga Modal (HPP)</label>
                      <input
                        type="number"
                        min={0}
                        value={form.costPrice}
                        onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Harga Eceran *</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={form.priceRetail}
                      onChange={(e) => setForm({ ...form, priceRetail: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Harga Member Pelajar</label>
                    <input
                      type="number"
                      min={0}
                      value={form.priceMember}
                      onChange={(e) => setForm({ ...form, priceMember: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Harga Instansi / Sekolah</label>
                    <input
                      type="number"
                      min={0}
                      value={form.priceGold}
                      onChange={(e) => setForm({ ...form, priceGold: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Harga Grosir / Reseller</label>
                    <input
                      type="number"
                      min={0}
                      value={form.priceWholesale}
                      onChange={(e) => setForm({ ...form, priceWholesale: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Min. Qty Grosir</label>
                    <input
                      type="number"
                      min={1}
                      value={form.wholesaleMinQty}
                      onChange={(e) => setForm({ ...form, wholesaleMinQty: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-zinc-200/90 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Stok di {activeBranch.name}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={form.stock}
                    onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Stok Minimum</label>
                  <input
                    type="number"
                    min={0}
                    value={form.minStock}
                    onChange={(e) => setForm({ ...form, minStock: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300 pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => setForm({ ...form, active: e.target.checked })}
                    className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500"
                  />
                  Tampil di Kasir
                </label>
              </div>

              {formError && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {formError}
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 flex justify-end gap-3 bg-zinc-50 dark:bg-zinc-900/70">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : 'Simpan Barang'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {adjustProduct && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmAdjust}
            className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Kelola Stok Barang</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">{adjustProduct.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustProduct(null)}
                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg flex justify-between text-xs">
                <span className="text-zinc-600 dark:text-zinc-400 inline-flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500" />
                  Stok di {activeBranch.name}
                </span>
                <span className="font-mono font-bold tabular-nums">
                  {getProductBranchStock(adjustProduct, activeBranch.id)} {adjustProduct.unit}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustMode('restock')}
                  className={`py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                    adjustMode === 'restock'
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white border-zinc-900 dark:border-zinc-100 dark:text-zinc-950'
                      : 'bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 border-zinc-200/90 dark:border-zinc-800'
                  }`}
                >
                  Stok Masuk (+)
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustMode('adjustment')}
                  className={`py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                    adjustMode === 'adjustment'
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white border-zinc-900 dark:border-zinc-100 dark:text-zinc-950'
                      : 'bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 border-zinc-200/90 dark:border-zinc-800'
                  }`}
                >
                  Stok Opname (+/-)
                </button>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Jumlah Perubahan</label>
                <input
                  type="number"
                  required
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Keterangan</label>
                <input
                  maxLength={200}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Contoh: Restok gudang / opname harian"
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>
              {adjustError && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {adjustError}
                </div>
              )}
            </div>
            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 flex justify-end gap-3 bg-zinc-50 dark:bg-zinc-900/70">
              <button
                type="button"
                onClick={() => setAdjustProduct(null)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={adjustSaving}
                className="px-4 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {adjustSaving ? 'Menyimpan...' : 'Simpan Mutasi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inter-Branch Stock Transfer Modal */}
      {transferProduct && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmTransfer}
            className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Transfer Stok Antar Cabang
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                  {transferProduct.name} ({transferProduct.sku})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferProduct(null)}
                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Cabang Asal
                  </label>
                  <select
                    value={transferFromId}
                    disabled={isBranchLocked}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setTransferFromId(nextFrom);
                      if (transferToId === nextFrom) {
                        setTransferToId(
                          activeBranches.find((b) => b.id !== nextFrom)?.id || ''
                        );
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({getProductBranchStock(transferProduct, b.id)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Cabang Tujuan
                  </label>
                  <select
                    value={transferToId}
                    onChange={(e) => setTransferToId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                  >
                    {activeBranches
                      .filter((b) => b.id !== transferFromId)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({getProductBranchStock(transferProduct, b.id)})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="p-3 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg flex justify-between text-xs">
                <span className="text-zinc-600 dark:text-zinc-400">Stok Tersedia di Asal</span>
                <span className="font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {getProductBranchStock(transferProduct, transferFromId)} {transferProduct.unit}
                </span>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Jumlah Transfer ({transferProduct.unit})
                </label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, getProductBranchStock(transferProduct, transferFromId))}
                  required
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Catatan / Surat Jalan
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="Misal: Drop stok buku ke cabang 2"
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>

              {transferError && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {transferError}
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 flex justify-end gap-3 bg-zinc-50 dark:bg-zinc-900/70">
              <button
                type="button"
                onClick={() => setTransferProduct(null)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={transferring || getProductBranchStock(transferProduct, transferFromId) <= 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <ArrowRightLeft className="w-4 h-4" />
                {transferring ? 'Memproses...' : 'Kirim Stok'}
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Hapus Barang?</h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">Barang akan dihapus dari katalog toko.</p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteProductApi(confirmDeleteId);
                  await onRefreshState();
                  setConfirmDeleteId(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
      {mutationProduct && (
        <ProductMutationModal
          product={mutationProduct}
          stockLogs={stockLogs}
          branches={branches}
          activeBranch={activeBranch}
          isBranchLocked={isBranchLocked}
          store={store}
          operatorName={operatorName}
          onClose={() => setMutationProduct(null)}
        />
      )}

      <BulkDeleteConfirmModal
        open={bulkDeleteOpen}
        count={selectedIds.size}
        itemLabel="barang"
        deleting={bulkDeleting}
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={handleBulkDeleteProducts}
      />

      <SkuSettingsModal
        open={skuSettingsOpen}
        store={store}
        products={products}
        categories={categories}
        onClose={() => setSkuSettingsOpen(false)}
        onRefreshState={onRefreshState}
        onSaved={(saved) => {
          if (productModalOpen && !editingProduct && saved.autoGenerate) {
            setForm((prev) => ({
              ...prev,
              sku: generateNextSku({
                products,
                categories,
                mode: formType,
                categoryName: prev.category,
                settings: saved,
              }),
            }));
          }
        }}
      />
    </div>
  );
};
