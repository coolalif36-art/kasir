import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Barcode,
  Bold,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileDown,
  Grid,
  Layers,
  Maximize2,
  Minus,
  PenTool,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BarcodeFormat,
  BranchRecord,
  CategoryRecord,
  LabelElement,
  LabelElementType,
  LabelPaperMode,
  LabelTemplate,
  Product,
  StoreConfig,
  getProductBranchStock,
  resolveProductType,
} from '../types/pos';
import { updateLabelTemplatesApi } from '../lib/apiClient';
import {
  DEFAULT_LABEL_TEMPLATES,
  LABEL_ELEMENT_META,
  LabelQueueItem,
  computeA4Rows,
  createNewElement,
  expandLabelQueue,
  exportLabelsPdf,
  getEffectiveTemplates,
  printLabelsDirectly,
} from '../lib/labelEngine';
import { formatNumber, formatRupiah } from '../lib/pricing';
import { LabelCanvasPreview } from './LabelCanvasPreview';

interface LabelPrintViewProps {
  store: StoreConfig;
  activeBranch: BranchRecord;
  categories: CategoryRecord[];
  products: Product[];
  canEditTemplates: boolean;
  onRefreshState: () => Promise<void>;
}

const MM_TO_PX = 96 / 25.4;

const FALLBACK_SAMPLE_PRODUCT: Product = {
  id: 'sample_preview',
  sku: 'BKU-NVL-001',
  barcode: '9786020332956',
  name: 'Novel Bumi (Edisi Revisi)',
  productType: 'book',
  category: 'Novel & Fiksi',
  publisherBrand: 'Gramedia Pustaka Utama',
  authorVariant: 'Tere Liye',
  shelfLocation: 'Rak F1',
  unit: 'eksemplar',
  distributorId: '',
  distributorName: 'PT Distribusi Buku Nusantara',
  costPrice: 68000,
  priceRetail: 99000,
  priceMember: 92000,
  priceGold: 88000,
  priceWholesale: 82000,
  wholesaleMinQty: 5,
  stock: 18,
  minStock: 4,
  active: true,
  createdAt: '',
  updatedAt: '',
};

const QUICK_SWATCHES = ['#0f172a', '#334155', '#0f766e', '#b91c1c', '#1d4ed8', '#ffffff'];

function roundHalf(val: number, snap: boolean): number {
  if (!snap) return Math.round(val * 10) / 10;
  return Math.round(val * 2) / 2;
}

export const LabelPrintView: React.FC<LabelPrintViewProps> = ({
  store,
  activeBranch,
  categories,
  products,
  canEditTemplates,
  onRefreshState,
}) => {
  const [workspaceMode, setWorkspaceMode] = useState<'print' | 'editor'>('print');

  // Template state initialized from server store config
  const [templates, setTemplates] = useState<LabelTemplate[]>(() =>
    getEffectiveTemplates(store)
  );
  const [activeTemplateId, setActiveTemplateId] = useState<string>(() => {
    const eff = getEffectiveTemplates(store);
    if (store.activeLabelTemplateId && eff.some((t) => t.id === store.activeLabelTemplateId)) {
      return store.activeLabelTemplateId;
    }
    return eff[0].id;
  });
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savingTemplates, setSavingTemplates] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    printTabUrl?: string;
  } | null>(null);

  // Sync from server only when there are no local unsaved edits
  useEffect(() => {
    if (hasUnsavedChanges) return;
    const eff = getEffectiveTemplates(store);
    setTemplates(eff);
    setActiveTemplateId((prev) => {
      if (eff.some((t) => t.id === prev)) return prev;
      if (store.activeLabelTemplateId && eff.some((t) => t.id === store.activeLabelTemplateId)) {
        return store.activeLabelTemplateId;
      }
      return eff[0].id;
    });
  }, [store, hasUnsavedChanges]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeTemplateId) || templates[0],
    [templates, activeTemplateId]
  );

  // Print queue state
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'book' | 'atk'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [queue, setQueue] = useState<LabelQueueItem[]>(() => {
    const firstActive = products.filter((p) => p.active).slice(0, 3);
    return firstActive.map((p) => ({ productId: p.id, qty: 2 }));
  });

  // Editor state
  const [selectedElementId, setSelectedElementId] = useState<string | null>(
    () => activeTemplate?.elements[0]?.id || null
  );
  const [inspectorTab, setInspectorTab] = useState<'element' | 'paper'>('element');
  const [editorZoom, setEditorZoom] = useState<number>(2.4);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [sampleProductId, setSampleProductId] = useState<string>(
    () => products.find((p) => p.active)?.id || ''
  );

  // Drag state ref for smooth pointer manipulation
  const dragRef = useRef<{
    elementId: string;
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);

  const sampleProduct = useMemo(() => {
    if (sampleProductId) {
      const found = activeProducts.find((p) => p.id === sampleProductId);
      if (found) return found;
    }
    return activeProducts[0] || FALLBACK_SAMPLE_PRODUCT;
  }, [activeProducts, sampleProductId]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (typeFilter !== 'all' && resolveProductType(p) !== typeFilter) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.shelfLocation || '').toLowerCase().includes(q) ||
        (p.publisherBrand || '').toLowerCase().includes(q) ||
        (p.authorVariant || '').toLowerCase().includes(q)
      );
    });
  }, [activeProducts, searchQuery, typeFilter, categoryFilter]);

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const expandedItems = useMemo(
    () => expandLabelQueue(queue, products),
    [queue, products]
  );

  const totalLabels = expandedItems.length;
  const pageEstimate = useMemo(() => {
    if (!activeTemplate || totalLabels === 0) return 0;
    const cols = Math.max(1, activeTemplate.columns);
    if (activeTemplate.paperMode === 'thermal') {
      return Math.ceil(totalLabels / cols);
    }
    const perPage = cols * computeA4Rows(activeTemplate);
    return Math.ceil(totalLabels / Math.max(1, perPage));
  }, [activeTemplate, totalLabels]);

  const selectedElement = useMemo(
    () => activeTemplate?.elements.find((e) => e.id === selectedElementId) || null,
    [activeTemplate, selectedElementId]
  );

  // Auto-fit zoom cleanly when switching templates in editor
  useEffect(() => {
    if (!activeTemplate) return;
    const idealW = 360 / (activeTemplate.labelWidthMm * MM_TO_PX);
    const idealH = 260 / (activeTemplate.labelHeightMm * MM_TO_PX);
    const clamped = Math.max(1.2, Math.min(3.4, Math.round(Math.min(idealW, idealH) * 10) / 10));
    setEditorZoom(clamped);
    setSelectedElementId((prev) =>
      activeTemplate.elements.some((e) => e.id === prev)
        ? prev
        : activeTemplate.elements[0]?.id || null
    );
  }, [activeTemplateId]);

  const updateActiveTemplate = (updater: (prev: LabelTemplate) => LabelTemplate) => {
    setTemplates((prevList) =>
      prevList.map((tpl) => (tpl.id === activeTemplate.id ? updater(tpl) : tpl))
    );
    setHasUnsavedChanges(true);
  };

  const updateSelectedElement = (patch: Partial<LabelElement>) => {
    if (!selectedElementId) return;
    updateActiveTemplate((tpl) => ({
      ...tpl,
      elements: tpl.elements.map((el) =>
        el.id === selectedElementId ? { ...el, ...patch } : el
      ),
    }));
  };

  // Global pointer drag listeners for smooth canvas editing
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || !activeTemplate) return;
      const pxPerMm = MM_TO_PX * editorZoom;
      const dxMm = (e.clientX - drag.startClientX) / pxPerMm;
      const dyMm = (e.clientY - drag.startClientY) / pxPerMm;

      setTemplates((prevList) =>
        prevList.map((tpl) => {
          if (tpl.id !== activeTemplate.id) return tpl;
          return {
            ...tpl,
            elements: tpl.elements.map((el) => {
              if (el.id !== drag.elementId) return el;
              if (drag.mode === 'move') {
                const nx = roundHalf(
                  Math.max(0, Math.min(tpl.labelWidthMm - el.w, drag.origX + dxMm)),
                  snapToGrid
                );
                const ny = roundHalf(
                  Math.max(0, Math.min(tpl.labelHeightMm - el.h, drag.origY + dyMm)),
                  snapToGrid
                );
                return { ...el, x: nx, y: ny };
              }
              const minH = el.type === 'divider' ? 0.5 : 2.5;
              const nw = roundHalf(
                Math.max(4, Math.min(tpl.labelWidthMm - el.x, drag.origW + dxMm)),
                snapToGrid
              );
              const nh = roundHalf(
                Math.max(minH, Math.min(tpl.labelHeightMm - el.y, drag.origH + dyMm)),
                snapToGrid
              );
              return { ...el, w: nw, h: nh };
            }),
          };
        })
      );
      setHasUnsavedChanges(true);
    };

    const handlePointerUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [activeTemplate, editorZoom, snapToGrid]);

  // Keyboard nudge shortcuts in Editor mode
  useEffect(() => {
    if (workspaceMode !== 'editor' || !selectedElement || !activeTemplate) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const step = e.shiftKey ? 2 : 0.5;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        updateSelectedElement({ x: Math.max(0, Math.round((selectedElement.x - step) * 10) / 10) });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        updateSelectedElement({
          x: Math.min(
            activeTemplate.labelWidthMm - selectedElement.w,
            Math.round((selectedElement.x + step) * 10) / 10
          ),
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updateSelectedElement({ y: Math.max(0, Math.round((selectedElement.y - step) * 10) / 10) });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        updateSelectedElement({
          y: Math.min(
            activeTemplate.labelHeightMm - selectedElement.h,
            Math.round((selectedElement.y + step) * 10) / 10
          ),
        });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteElement(selectedElement.id);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [workspaceMode, selectedElement, activeTemplate]);

  // Queue Helpers
  const addToQueue = (productId: string, delta = 1) => {
    setQueue((prev) => {
      const idx = prev.findIndex((item) => item.productId === productId);
      if (idx >= 0) {
        const nextQty = Math.max(1, Math.min(500, prev[idx].qty + delta));
        return prev.map((item, i) => (i === idx ? { ...item, qty: nextQty } : item));
      }
      return [{ productId, qty: Math.max(1, Math.min(500, delta)) }, ...prev];
    });
  };

  const setQueueQty = (productId: string, qty: number) => {
    const clean = Math.max(0, Math.min(500, Math.round(qty)));
    if (clean <= 0) {
      setQueue((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }
    setQueue((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, qty: clean } : item))
    );
  };

  const handleScanOrSearchEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const raw = searchQuery.trim().toLowerCase();
    if (!raw) return;
    const exact = activeProducts.find(
      (p) => (p.barcode || '').toLowerCase() === raw || p.sku.toLowerCase() === raw
    );
    if (exact) {
      e.preventDefault();
      addToQueue(exact.id, 1);
      setSearchQuery('');
      setFeedback({ type: 'ok', text: `Ditambahkan ke antrean cetak: ${exact.name} (+1)` });
    }
  };

  const handleAddFilteredToQueue = () => {
    if (filteredCatalog.length === 0) return;
    setQueue((prev) => {
      const map = new Map<string, number>(prev.map((item) => [item.productId, item.qty]));
      for (const prod of filteredCatalog.slice(0, 80)) {
        map.set(prod.id, Math.min(500, (map.get(prod.id) || 0) + 1));
      }
      return Array.from(map.entries()).map(([productId, qty]) => ({ productId, qty }));
    });
    setFeedback({
      type: 'ok',
      text: `${Math.min(80, filteredCatalog.length)} produk ditambahkan ke antrean label.`,
    });
  };

  const handleMatchBranchStock = () => {
    if (queue.length === 0) return;
    setQueue((prev) =>
      prev.map((item) => {
        const prod = productMap.get(item.productId);
        if (!prod) return item;
        const stock = getProductBranchStock(prod, activeBranch.id);
        return { ...item, qty: Math.max(1, Math.min(200, stock || 1)) };
      })
    );
    setFeedback({
      type: 'ok',
      text: `Jumlah label diselaraskan dengan stok cabang ${activeBranch.name}.`,
    });
  };

  // Template Actions
  const handleAddElement = (type: LabelElementType) => {
    const nextEl = createNewElement(type, activeTemplate);
    updateActiveTemplate((tpl) => ({
      ...tpl,
      elements: [...tpl.elements, nextEl],
    }));
    setSelectedElementId(nextEl.id);
    setInspectorTab('element');
  };

  const handleDeleteElement = (elementId: string) => {
    updateActiveTemplate((tpl) => ({
      ...tpl,
      elements: tpl.elements.filter((el) => el.id !== elementId),
    }));
    if (selectedElementId === elementId) {
      const remaining = activeTemplate.elements.filter((el) => el.id !== elementId);
      setSelectedElementId(remaining[0]?.id || null);
    }
  };

  const handleDuplicateTemplate = () => {
    const newId = `tpl_custom_${Date.now().toString(36)}`;
    const copy: LabelTemplate = {
      ...activeTemplate,
      id: newId,
      name: `${activeTemplate.name} (Salinan)`,
      isPreset: false,
      elements: activeTemplate.elements.map((el, idx) => ({
        ...el,
        id: `${el.id}_c${idx}`,
      })),
    };
    setTemplates((prev) => [...prev, copy]);
    setActiveTemplateId(newId);
    setHasUnsavedChanges(true);
    setFeedback({ type: 'ok', text: `Template baru "${copy.name}" dibuat. Klik Simpan untuk menyimpannya.` });
  };

  const handleDeleteTemplate = () => {
    if (templates.length <= 1) return;
    const nextList = templates.filter((t) => t.id !== activeTemplate.id);
    setTemplates(nextList);
    setActiveTemplateId(nextList[0].id);
    setHasUnsavedChanges(true);
  };

  const handleResetPresets = () => {
    setTemplates(DEFAULT_LABEL_TEMPLATES);
    setActiveTemplateId(DEFAULT_LABEL_TEMPLATES[0].id);
    setHasUnsavedChanges(true);
    setFeedback({
      type: 'ok',
      text: 'Seluruh template dikembalikan ke preset bawaan. Klik Simpan untuk menerapkan ke server.',
    });
  };

  const handleSaveTemplates = async () => {
    if (!canEditTemplates) return;
    setSavingTemplates(true);
    setFeedback(null);
    try {
      await updateLabelTemplatesApi({
        labelTemplates: templates,
        activeLabelTemplateId: activeTemplate.id,
      });
      setHasUnsavedChanges(false);
      await onRefreshState();
      setFeedback({ type: 'ok', text: 'Desain & daftar template label berhasil disimpan ke sistem.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan template label.',
      });
    } finally {
      setSavingTemplates(false);
    }
  };

  const handleDownloadPdf = () => {
    if (expandedItems.length === 0) {
      setFeedback({ type: 'err', text: 'Tambahkan minimal 1 barang ke antrean cetak terlebih dahulu.' });
      return;
    }
    exportLabelsPdf({
      template: activeTemplate,
      items: expandedItems,
      store,
      branch: activeBranch,
      mode: 'preview',
    });
  };

  const handleBrowserPrint = async () => {
    if (expandedItems.length === 0) {
      setFeedback({ type: 'err', text: 'Tambahkan minimal 1 barang ke antrean cetak terlebih dahulu.' });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Menyiapkan dialog print langsung untuk ${formatNumber(totalLabels)} stiker (${activeTemplate.labelWidthMm} × ${activeTemplate.labelHeightMm} mm)...`,
    });
    const result = await printLabelsDirectly({
      template: activeTemplate,
      items: expandedItems,
      store,
      branch: activeBranch,
    });
    if (result.openedInNewTab) {
      setFeedback({
        type: 'ok',
        text: `Halaman cetak ${formatNumber(totalLabels)} stiker dibuka di tab baru dan dialog printer akan muncul otomatis.`,
      });
    } else if (result.blockedBySandbox) {
      setFeedback({
        type: 'ok',
        text: `Dialog print otomatis dibatasi browser. Klik tombol di samping untuk mencetak ${formatNumber(totalLabels)} stiker.`,
        printTabUrl: result.printTabUrl,
      });
    }
  };

  const handleStartDrag = (
    e: React.PointerEvent,
    el: LabelElement,
    mode: 'move' | 'resize'
  ) => {
    dragRef.current = {
      elementId: el.id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.w,
      origH: el.h,
    };
    setInspectorTab('element');
  };

  const uniqueCategories = useMemo(() => {
    const set = new Set<string>(categories.filter((c) => c.active).map((c) => c.name));
    activeProducts.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [categories, activeProducts]);

  // Ruler tick marks (every 5mm)
  const horizontalTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let m = 0; m <= activeTemplate.labelWidthMm; m += 5) ticks.push(m);
    return ticks;
  }, [activeTemplate.labelWidthMm]);

  const verticalTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let m = 0; m <= activeTemplate.labelHeightMm; m += 5) ticks.push(m);
    return ticks;
  }, [activeTemplate.labelHeightMm]);

  return (
    <div className="space-y-5">
      {/* Top Page Header & Mode Switcher */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Cetak Label &amp; Barcode Barang
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            {activeTemplate.name} · {activeTemplate.labelWidthMm} × {activeTemplate.labelHeightMm} mm ·{' '}
            {activeTemplate.paperMode === 'thermal'
              ? `Roll Thermal (${activeTemplate.columns} kolom)`
              : `Lembar A4 (${activeTemplate.columns} × ${computeA4Rows(activeTemplate)})`}{' '}
            · Cabang {activeBranch.name}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Mode Control */}
          <div className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-100 p-1 dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setWorkspaceMode('print')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                workspaceMode === 'print'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              Antrean &amp; Cetak ({formatNumber(totalLabels)})
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('editor')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                workspaceMode === 'editor'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <PenTool className="h-3.5 w-3.5" />
              Editor Desain Label
            </button>
          </div>

          {canEditTemplates && hasUnsavedChanges && (
            <button
              type="button"
              onClick={handleSaveTemplates}
              disabled={savingTemplates}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-brand-700 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingTemplates ? 'Menyimpan...' : 'Simpan Template'}
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-brand-200 bg-brand-50 text-brand-900 dark:border-brand-800 dark:bg-brand-900/25 dark:text-brand-100'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <div className="flex items-center gap-2">
            {feedback.printTabUrl && (
              <a
                href={feedback.printTabUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-brand-800"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Buka Halaman Print di Tab Baru
              </a>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 whitespace-nowrap"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 1: ANTREAN & CETAK LABEL                                        */}
      {/* =================================================================== */}
      {workspaceMode === 'print' ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
          {/* Left Column: Catalog Picker */}
          <div className="xl:col-span-7 rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
            <div className="border-b border-zinc-200 dark:border-zinc-800 p-4 space-y-3">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    Pilih Barang untuk Dicetak
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Ketik judul/SKU atau scan barcode lalu tekan Enter untuk tambah cepat.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddFilteredToQueue}
                  disabled={filteredCatalog.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 whitespace-nowrap hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah Hasil Filter
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <div className="relative sm:col-span-6">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={handleScanOrSearchEnter}
                    placeholder="Cari nama, SKU, ISBN/barcode, rak..."
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-brand-600 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-950"
                  />
                </div>
                <div className="sm:col-span-3 flex items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-800 dark:bg-zinc-900">
                  {(['all', 'book', 'atk'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`flex-1 rounded-lg py-1 text-[11px] font-semibold transition-colors ${
                        typeFilter === t
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                          : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                      }`}
                    >
                      {t === 'all' ? 'Semua' : t === 'book' ? 'Buku' : 'ATK'}
                    </button>
                  ))}
                </div>
                <select
                  aria-label="Filter kategori barang"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="sm:col-span-3 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-800 focus:border-brand-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="all">Semua Kategori</option>
                  {uniqueCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Catalog List */}
            <div className="max-h-[540px] overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {filteredCatalog.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  Tidak ada barang yang cocok dengan pencarian saat ini.
                </div>
              ) : (
                filteredCatalog.map((p) => {
                  const branchStock = getProductBranchStock(p, activeBranch.id);
                  const queued = queue.find((q) => q.productId === p.id);
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {p.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                          <span className="font-mono tabular-nums">{p.sku}</span>
                          {p.barcode && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{p.barcode}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{p.category}</span>
                          {p.shelfLocation && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{p.shelfLocation}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Stok {formatNumber(branchStock)} {p.unit}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        <div className="text-right">
                          <div className="font-mono text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                            {formatRupiah(p.priceRetail)}
                          </div>
                          {queued && (
                            <div className="text-[11px] font-medium text-brand-700 dark:text-brand-500 font-mono tabular-nums">
                              Di antrean: {queued.qty}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => addToQueue(p.id, 1)}
                          className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-zinc-800 dark:bg-brand-600 dark:hover:bg-brand-700"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Tambah
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Print Queue + Template Selector + Live Preview + Export Actions */}
          <div className="xl:col-span-5 space-y-5">
            {/* Template Picker & Primary Print Actions */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620] space-y-4">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="print-template-select"
                  className="text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                >
                  Template Label Aktif
                </label>
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('editor')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-500 whitespace-nowrap"
                >
                  <PenTool className="h-3 w-3" />
                  Ubah Desain di Editor
                </button>
              </div>

              <select
                id="print-template-select"
                value={activeTemplate.id}
                onChange={(e) => setActiveTemplateId(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs font-semibold text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
              >
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.labelWidthMm}×{tpl.labelHeightMm} mm ·{' '}
                    {tpl.paperMode === 'thermal' ? 'Roll' : 'A4'})
                  </option>
                ))}
              </select>

              {/* Queue Stats Strip */}
              <div className="grid grid-cols-3 divide-x divide-zinc-200 rounded-xl border border-zinc-200 bg-zinc-50/70 py-2.5 text-center dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/50">
                <div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Produk</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatNumber(queue.length)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Total Label</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-brand-700 dark:text-brand-500">
                    {formatNumber(totalLabels)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {activeTemplate.paperMode === 'thermal' ? 'Baris Roll' : 'Lembar A4'}
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatNumber(pageEstimate)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={totalLabels === 0}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-brand-700 disabled:opacity-50"
                >
                  <FileDown className="h-4 w-4" />
                  Pratinjau PDF
                </button>
                <button
                  type="button"
                  onClick={handleBrowserPrint}
                  disabled={totalLabels === 0}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-semibold text-zinc-800 whitespace-nowrap transition-colors hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                >
                  <Printer className="h-4 w-4" />
                  Print Langsung
                </button>
              </div>
            </div>

            {/* Print Queue List */}
            <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
                <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  Antrean Cetak
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleMatchBranchStock}
                    disabled={queue.length === 0}
                    className="text-xs font-medium text-brand-700 hover:underline disabled:opacity-40 dark:text-brand-500 whitespace-nowrap"
                  >
                    Ikuti Stok Cabang
                  </button>
                  <span className="text-zinc-300 dark:text-zinc-700">·</span>
                  <button
                    type="button"
                    onClick={() => setQueue([])}
                    disabled={queue.length === 0}
                    className="text-xs font-medium text-rose-600 hover:underline disabled:opacity-40 dark:text-rose-400 whitespace-nowrap"
                  >
                    Kosongkan
                  </button>
                </div>
              </div>

              <div className="max-h-[240px] overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {queue.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    Antrean cetak masih kosong. Pilih barang di sebelah kiri untuk mulai mencetak label.
                  </div>
                ) : (
                  queue.map((item) => {
                    const prod = productMap.get(item.productId);
                    if (!prod) return null;
                    return (
                      <div
                        key={item.productId}
                        className="flex items-center justify-between gap-3 px-4 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {prod.name}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                            {prod.barcode || prod.sku} · {formatRupiah(prod.priceRetail)}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            aria-label="Kurangi jumlah label"
                            onClick={() => setQueueQty(item.productId, item.qty - 1)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={500}
                            aria-label="Jumlah cetak label"
                            value={item.qty}
                            onChange={(e) =>
                              setQueueQty(item.productId, Number(e.target.value) || 1)
                            }
                            className="h-7 w-12 rounded-lg border border-zinc-200 bg-white text-center font-mono text-xs font-semibold tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                          />
                          <button
                            type="button"
                            aria-label="Tambah jumlah label"
                            onClick={() => setQueueQty(item.productId, item.qty + 1)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Hapus dari antrean"
                            onClick={() => setQueueQty(item.productId, 0)}
                            className="ml-1 flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Live Scaled Label Preview Card */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  Pratinjau Hasil Label ({activeTemplate.labelWidthMm} × {activeTemplate.labelHeightMm} mm)
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  Menampilkan {Math.min(expandedItems.length || 1, 6)} contoh
                </span>
              </div>

              <div className="rounded-xl border border-zinc-200 bg-zinc-100/90 p-4 dark:border-zinc-800 dark:bg-zinc-950 flex flex-wrap items-center justify-center gap-3 overflow-x-auto">
                {(expandedItems.length > 0 ? expandedItems.slice(0, 6) : [sampleProduct]).map(
                  (prod, idx) => (
                    <div key={`${prod.id}_${idx}`} className="shadow-xs">
                      <LabelCanvasPreview
                        template={activeTemplate}
                        product={prod}
                        store={store}
                        branch={activeBranch}
                        scale={Math.min(1.45, 220 / (activeTemplate.labelWidthMm * MM_TO_PX))}
                      />
                    </div>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ================================================================= */
        /* TAB 2: VISUAL LABEL EDITOR (DRAG, RESIZE & LIVE PROPERTIES)       */
        /* ================================================================= */
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
          {/* Left Panel: Template Manager & Elements Layer List */}
          <div className="xl:col-span-3 space-y-4">
            {/* Template Selector & Actions */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  Template Label
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {templates.length} desain
                </span>
              </div>

              <select
                aria-label="Pilih template label untuk diedit"
                value={activeTemplate.id}
                onChange={(e) => setActiveTemplateId(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
              >
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={handleDuplicateTemplate}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <Copy className="h-3 w-3" />
                  Duplikat
                </button>
                <button
                  type="button"
                  onClick={handleResetPresets}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
                <button
                  type="button"
                  onClick={handleDeleteTemplate}
                  disabled={templates.length <= 1}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-rose-400 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="h-3 w-3" />
                  Hapus
                </button>
              </div>
            </div>

            {/* Add Element Palette */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121620] space-y-3">
              <h2 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                Tambah Elemen ke Label
              </h2>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(LABEL_ELEMENT_META) as LabelElementType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => handleAddElement(type)}
                    className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50/70 px-2.5 py-1.5 text-left text-[11px] font-medium text-zinc-800 transition-colors hover:border-brand-600 hover:bg-brand-50/60 hover:text-brand-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-brand-500 dark:hover:text-brand-200"
                  >
                    <Plus className="h-3 w-3 shrink-0 text-zinc-400" />
                    <span className="truncate">{LABEL_ELEMENT_META[type].label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Layer List */}
            <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
              <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  <Layers className="h-3.5 w-3.5 text-zinc-500" />
                  Daftar Layer ({activeTemplate.elements.length})
                </span>
              </div>
              <div className="max-h-[240px] overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {activeTemplate.elements.map((el) => {
                  const isSel = selectedElementId === el.id;
                  return (
                    <div
                      key={el.id}
                      onClick={() => {
                        setSelectedElementId(el.id);
                        setInspectorTab('element');
                      }}
                      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors ${
                        isSel
                          ? 'bg-brand-50 text-brand-900 dark:bg-brand-900/30 dark:text-brand-100'
                          : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-900'
                      }`}
                    >
                      <span className={`truncate font-medium ${!el.visible ? 'opacity-45 line-through' : ''}`}>
                        {LABEL_ELEMENT_META[el.type]?.label || el.type}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label={el.visible ? 'Sembunyikan elemen' : 'Tampilkan elemen'}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateActiveTemplate((tpl) => ({
                              ...tpl,
                              elements: tpl.elements.map((item) =>
                                item.id === el.id ? { ...item, visible: !item.visible } : item
                              ),
                            }));
                          }}
                          className="rounded p-1 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          {el.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          aria-label="Hapus elemen"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteElement(el.id);
                          }}
                          className="rounded p-1 text-zinc-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Center Panel: Interactive WYSIWYG Millimeter Artboard */}
          <div className="xl:col-span-5 rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden flex flex-col">
            {/* Artboard Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  Contoh Data:
                </span>
                <select
                  aria-label="Pilih produk contoh pratinjau"
                  value={sampleProduct.id}
                  onChange={(e) => setSampleProductId(e.target.value)}
                  className="max-w-[180px] truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  {activeProducts.length === 0 ? (
                    <option value={FALLBACK_SAMPLE_PRODUCT.id}>
                      {FALLBACK_SAMPLE_PRODUCT.name}
                    </option>
                  ) : (
                    activeProducts.slice(0, 60).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSnapToGrid((v) => !v)}
                  title="Aktifkan/Matikan Snap Grid 0.5mm"
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                    snapToGrid
                      ? 'border-brand-600 bg-brand-50 text-brand-800 dark:bg-brand-900/30 dark:text-brand-200'
                      : 'border-zinc-200 text-zinc-500 dark:border-zinc-700 dark:text-zinc-400'
                  }`}
                >
                  <Grid className="h-3 w-3" />
                  Snap
                </button>
                <button
                  type="button"
                  aria-label="Perkecil zoom"
                  onClick={() => setEditorZoom((z) => Math.max(1, Math.round((z - 0.3) * 10) / 10))}
                  className="rounded-lg border border-zinc-200 p-1 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[42px] text-center font-mono text-[11px] font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">
                  {Math.round(editorZoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Perbesar zoom"
                  onClick={() => setEditorZoom((z) => Math.min(4, Math.round((z + 0.3) * 10) / 10))}
                  className="rounded-lg border border-zinc-200 p-1 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Quick Align Bar for Selected Element */}
            {selectedElement && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50/70 px-4 py-2 text-[11px] dark:border-zinc-800/80 dark:bg-zinc-900/50">
                <span className="font-semibold text-zinc-700 dark:text-zinc-200 truncate">
                  Terpilih: {LABEL_ELEMENT_META[selectedElement.type]?.label} (
                  <span className="font-mono tabular-nums">
                    {selectedElement.x}×{selectedElement.y} mm · {selectedElement.w}×{selectedElement.h} mm
                  </span>
                  )
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Tengahkan horizontal pada label"
                    onClick={() =>
                      updateSelectedElement({
                        x: roundHalf(
                          Math.max(0, (activeTemplate.labelWidthMm - selectedElement.w) / 2),
                          snapToGrid
                        ),
                      })
                    }
                    className="rounded border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    Tengah X
                  </button>
                  <button
                    type="button"
                    title="Rentangkan selebar label"
                    onClick={() =>
                      updateSelectedElement({
                        x: 2,
                        w: Math.max(4, Math.round((activeTemplate.labelWidthMm - 4) * 10) / 10),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    <Maximize2 className="h-2.5 w-2.5" />
                    Penuh
                  </button>
                </div>
              </div>
            )}

            {/* Drafting Mat & Millimeter Rulers */}
            <div className="relative flex min-h-[380px] flex-1 items-center justify-center overflow-auto bg-[#ECEEF2] p-8 dark:bg-[#090C12]">
              <div className="relative inline-block">
                {/* Top Ruler (mm) */}
                <div
                  style={{ width: `${activeTemplate.labelWidthMm * MM_TO_PX * editorZoom}px` }}
                  className="relative mb-1.5 h-4 border-b border-zinc-400/50 dark:border-zinc-700"
                >
                  {horizontalTicks.map((mm) => (
                    <div
                      key={mm}
                      style={{ left: `${mm * MM_TO_PX * editorZoom}px` }}
                      className="absolute bottom-0 flex flex-col items-start"
                    >
                      <span className="-translate-x-1/2 font-mono text-[9px] tabular-nums text-zinc-500 dark:text-zinc-400">
                        {mm}
                      </span>
                      <div className="h-1.5 w-px bg-zinc-400 dark:bg-zinc-600" />
                    </div>
                  ))}
                </div>

                <div className="flex">
                  {/* Left Ruler (mm) */}
                  <div
                    style={{ height: `${activeTemplate.labelHeightMm * MM_TO_PX * editorZoom}px` }}
                    className="relative mr-1.5 w-5 border-r border-zinc-400/50 dark:border-zinc-700"
                  >
                    {verticalTicks.map((mm) => (
                      <div
                        key={mm}
                        style={{ top: `${mm * MM_TO_PX * editorZoom}px` }}
                        className="absolute right-0 flex items-center"
                      >
                        <span className="mr-0.5 -translate-y-1/2 font-mono text-[9px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          {mm}
                        </span>
                        <div className="h-px w-1.5 bg-zinc-400 dark:bg-zinc-600" />
                      </div>
                    ))}
                  </div>

                  {/* Interactive Label Artboard */}
                  <div className="shadow-md">
                    <LabelCanvasPreview
                      template={activeTemplate}
                      product={sampleProduct}
                      store={store}
                      branch={activeBranch}
                      scale={editorZoom}
                      interactive
                      showGrid={snapToGrid}
                      selectedElementId={selectedElementId}
                      onSelectElement={(id) => {
                        setSelectedElementId(id);
                        if (id) setInspectorTab('element');
                      }}
                      onStartDrag={handleStartDrag}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 px-4 py-2.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              <span>Seret elemen untuk geser · Tarik sudut kanan bawah untuk ubah ukuran · Panah keyboard untuk geser presisi</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    exportLabelsPdf({
                      template: activeTemplate,
                      items: [sampleProduct, sampleProduct],
                      store,
                      branch: activeBranch,
                      mode: 'preview',
                    });
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline dark:text-brand-500 whitespace-nowrap"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  Pratinjau PDF (2 stiker)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void printLabelsDirectly({
                      template: activeTemplate,
                      items: [sampleProduct, sampleProduct],
                      store,
                      branch: activeBranch,
                    });
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-zinc-700 hover:underline dark:text-zinc-200 whitespace-nowrap"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Tes Print
                </button>
              </div>
            </div>
          </div>

          {/* Right Panel: Properties Inspector (Element / Paper & Layout) */}
          <div className="xl:col-span-4 rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121620] overflow-hidden">
            {/* Inspector Tabs */}
            <div className="grid grid-cols-2 border-b border-zinc-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setInspectorTab('element')}
                className={`flex items-center justify-center gap-1.5 py-3 text-xs font-semibold border-b-2 transition-colors ${
                  inspectorTab === 'element'
                    ? 'border-brand-600 text-brand-700 dark:text-brand-500'
                    : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Properti Elemen
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('paper')}
                className={`flex items-center justify-center gap-1.5 py-3 text-xs font-semibold border-b-2 transition-colors ${
                  inspectorTab === 'paper'
                    ? 'border-brand-600 text-brand-700 dark:text-brand-500'
                    : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <Barcode className="h-3.5 w-3.5" />
                Kertas &amp; Ukuran
              </button>
            </div>

            <div className="p-4 space-y-4 max-h-[600px] overflow-y-auto">
              {inspectorTab === 'element' ? (
                selectedElement ? (
                  <>
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                          {LABEL_ELEMENT_META[selectedElement.type]?.label}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Ubah posisi, ukuran, tipografi, dan warna elemen ini.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteElement(selectedElement.id)}
                        className="rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/30"
                      >
                        Hapus
                      </button>
                    </div>

                    {/* Geometry X, Y, W, H */}
                    <div className="grid grid-cols-4 gap-2">
                      {(
                        [
                          ['X (mm)', 'x', 0, activeTemplate.labelWidthMm],
                          ['Y (mm)', 'y', 0, activeTemplate.labelHeightMm],
                          ['Lebar', 'w', 2, activeTemplate.labelWidthMm],
                          ['Tinggi', 'h', 0.5, activeTemplate.labelHeightMm],
                        ] as const
                      ).map(([label, key, minVal, maxVal]) => (
                        <div key={key}>
                          <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                            {label}
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            min={minVal}
                            max={maxVal}
                            value={selectedElement[key]}
                            onChange={(e) =>
                              updateSelectedElement({
                                [key]: Math.max(
                                  minVal,
                                  Math.min(maxVal, Number(e.target.value) || 0)
                                ),
                              })
                            }
                            className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                          />
                        </div>
                      ))}
                    </div>

                    {/* Barcode-specific controls */}
                    {selectedElement.type === 'barcode' && (
                      <div className="space-y-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Format Barcode
                            </label>
                            <select
                              value={selectedElement.barcodeFormat || 'CODE128'}
                              onChange={(e) =>
                                updateSelectedElement({
                                  barcodeFormat: e.target.value as BarcodeFormat,
                                })
                              }
                              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                            >
                              <option value="CODE128">CODE128 (Universal)</option>
                              <option value="EAN13">EAN-13 / ISBN-13</option>
                              <option value="CODE39">CODE39</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Sumber Kode
                            </label>
                            <select
                              value={selectedElement.barcodeSource || 'barcode'}
                              onChange={(e) =>
                                updateSelectedElement({
                                  barcodeSource: e.target.value === 'sku' ? 'sku' : 'barcode',
                                })
                              }
                              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                            >
                              <option value="barcode">Barcode / ISBN</option>
                              <option value="sku">Kode SKU</option>
                            </select>
                          </div>
                        </div>

                        <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedElement.showBarcodeText !== false}
                            onChange={(e) =>
                              updateSelectedElement({ showBarcodeText: e.target.checked })
                            }
                            className="h-4 w-4 rounded accent-brand-600"
                          />
                          Tampilkan angka kode di bawah garis barcode
                        </label>
                      </div>
                    )}

                    {/* Text-specific controls */}
                    {selectedElement.type !== 'barcode' && selectedElement.type !== 'divider' && (
                      <div className="space-y-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                        {selectedElement.type === 'custom_text' && (
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Isi Teks Kustom
                            </label>
                            <input
                              type="text"
                              value={selectedElement.customText || ''}
                              onChange={(e) =>
                                updateSelectedElement({ customText: e.target.value })
                              }
                              placeholder="Contoh: PROMO / BUKU ORIGINAL"
                              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                            />
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Ukuran Font (pt)
                            </label>
                            <input
                              type="number"
                              step={0.5}
                              min={4}
                              max={28}
                              value={selectedElement.fontSize}
                              onChange={(e) =>
                                updateSelectedElement({
                                  fontSize: Math.max(4, Math.min(28, Number(e.target.value) || 7)),
                                })
                              }
                              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Maksimal Baris
                            </label>
                            <select
                              value={selectedElement.maxLines === 2 ? 2 : 1}
                              onChange={(e) =>
                                updateSelectedElement({
                                  maxLines: Number(e.target.value) === 2 ? 2 : 1,
                                })
                              }
                              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                            >
                              <option value={1}>1 Baris</option>
                              <option value={2}>2 Baris (Wrap)</option>
                            </select>
                          </div>
                        </div>

                        {/* Weight & Alignment */}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedElement({
                                fontWeight:
                                  selectedElement.fontWeight === 'bold' ? 'normal' : 'bold',
                              })
                            }
                            className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                              selectedElement.fontWeight === 'bold'
                                ? 'border-brand-600 bg-brand-600 text-white'
                                : 'border-zinc-200 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                            }`}
                          >
                            <Bold className="h-3.5 w-3.5" />
                            Tebal
                          </button>

                          <div className="flex flex-1 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-700 dark:bg-zinc-900">
                            {(
                              [
                                ['left', AlignLeft],
                                ['center', AlignCenter],
                                ['right', AlignRight],
                              ] as const
                            ).map(([alignKey, Icon]) => (
                              <button
                                key={alignKey}
                                type="button"
                                aria-label={`Rata ${alignKey}`}
                                onClick={() => updateSelectedElement({ align: alignKey })}
                                className={`flex flex-1 items-center justify-center rounded-md py-1 transition-colors ${
                                  selectedElement.align === alignKey
                                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Prefix & Suffix */}
                        {selectedElement.type !== 'custom_text' && (
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                                Awalan (Prefix)
                              </label>
                              <input
                                type="text"
                                value={selectedElement.prefix || ''}
                                onChange={(e) =>
                                  updateSelectedElement({ prefix: e.target.value })
                                }
                                placeholder="Contoh: Rak: "
                                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                                Akhiran (Suffix)
                              </label>
                              <input
                                type="text"
                                value={selectedElement.suffix || ''}
                                onChange={(e) =>
                                  updateSelectedElement({ suffix: e.target.value })
                                }
                                placeholder="Contoh: /pcs"
                                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Colors */}
                    <div className="space-y-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                          {selectedElement.type === 'divider'
                            ? 'Warna Garis'
                            : selectedElement.type === 'barcode'
                              ? 'Warna Barcode'
                              : 'Warna Teks'}
                        </label>
                        <div className="flex items-center gap-1.5">
                          {QUICK_SWATCHES.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`Pilih warna ${hex}`}
                              onClick={() => updateSelectedElement({ color: hex })}
                              style={{ backgroundColor: hex }}
                              className={`h-6 w-6 rounded-md border transition-transform ${
                                selectedElement.color === hex
                                  ? 'scale-110 border-brand-600 ring-2 ring-brand-500/40'
                                  : 'border-zinc-300 dark:border-zinc-600'
                              }`}
                            />
                          ))}
                          <input
                            type="color"
                            aria-label="Pilih warna kustom"
                            value={selectedElement.color || '#0f172a'}
                            onChange={(e) => updateSelectedElement({ color: e.target.value })}
                            className="h-6 w-8 cursor-pointer rounded border border-zinc-300 bg-transparent p-0.5 dark:border-zinc-700"
                          />
                        </div>
                      </div>

                      {selectedElement.type !== 'barcode' && selectedElement.type !== 'divider' && (
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                              Latar Belakang Kotak (Opsional)
                            </label>
                            {selectedElement.bgColor && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateSelectedElement({ bgColor: '', color: '#0f172a' })
                                }
                                className="text-[11px] text-rose-600 hover:underline dark:text-rose-400"
                              >
                                Transparan
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {['#0f172a', '#0f766e', '#b91c1c', '#fef3c7', '#e2e8f0'].map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                aria-label={`Latar ${hex}`}
                                onClick={() =>
                                  updateSelectedElement({
                                    bgColor: hex,
                                    color:
                                      hex === '#0f172a' || hex === '#0f766e' || hex === '#b91c1c'
                                        ? '#ffffff'
                                        : '#0f172a',
                                  })
                                }
                                style={{ backgroundColor: hex }}
                                className={`h-6 w-6 rounded-md border ${
                                  selectedElement.bgColor === hex
                                    ? 'border-brand-600 ring-2 ring-brand-500/40'
                                    : 'border-zinc-300 dark:border-zinc-600'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    Klik salah satu elemen di kanvas label atau daftar layer untuk mengatur propertinya.
                  </div>
                )
              ) : (
                /* Paper & Layout Settings Tab */
                <div className="space-y-4">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Nama Template
                    </label>
                    <input
                      type="text"
                      value={activeTemplate.name}
                      onChange={(e) =>
                        updateActiveTemplate((tpl) => ({ ...tpl, name: e.target.value }))
                      }
                      className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Jenis Kertas Printer
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          ['thermal', 'Stiker Roll Thermal'],
                          ['a4', 'Lembar Kertas A4'],
                        ] as Array<[LabelPaperMode, string]>
                      ).map(([modeKey, label]) => (
                        <button
                          key={modeKey}
                          type="button"
                          onClick={() =>
                            updateActiveTemplate((tpl) => ({ ...tpl, paperMode: modeKey }))
                          }
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                            activeTemplate.paperMode === modeKey
                              ? 'border-brand-600 bg-brand-50 text-brand-800 dark:bg-brand-900/30 dark:text-brand-200'
                              : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Lebar Label (mm)
                      </label>
                      <input
                        type="number"
                        min={15}
                        max={200}
                        step={1}
                        value={activeTemplate.labelWidthMm}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({
                            ...tpl,
                            labelWidthMm: Math.max(15, Math.min(200, Number(e.target.value) || 40)),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Tinggi Label (mm)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={200}
                        step={1}
                        value={activeTemplate.labelHeightMm}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({
                            ...tpl,
                            labelHeightMm: Math.max(10, Math.min(200, Number(e.target.value) || 30)),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Kolom per Baris
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={activeTemplate.columns}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({
                            ...tpl,
                            columns: Math.max(1, Math.min(8, Math.round(Number(e.target.value) || 1))),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    {activeTemplate.paperMode === 'a4' ? (
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Baris per A4 (0 = Auto)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={activeTemplate.rowsPerPage || 0}
                          onChange={(e) =>
                            updateActiveTemplate((tpl) => ({
                              ...tpl,
                              rowsPerPage: Math.max(
                                0,
                                Math.min(20, Math.round(Number(e.target.value) || 0))
                              ),
                            }))
                          }
                          className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Radius Sudut (mm)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={8}
                          step={0.5}
                          value={activeTemplate.borderRadiusMm}
                          onChange={(e) =>
                            updateActiveTemplate((tpl) => ({
                              ...tpl,
                              borderRadiusMm: Math.max(0, Math.min(8, Number(e.target.value) || 0)),
                            }))
                          }
                          className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Jarak Kolom (mm)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step={0.5}
                        value={activeTemplate.gapXMm}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({
                            ...tpl,
                            gapXMm: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Jarak Baris (mm)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step={0.5}
                        value={activeTemplate.gapYMm}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({
                            ...tpl,
                            gapYMm: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Margin Kiri (mm)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={40}
                        step={0.5}
                        value={activeTemplate.marginLeftMm}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({
                            ...tpl,
                            marginLeftMm: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Margin Atas (mm)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={40}
                        step={0.5}
                        value={activeTemplate.marginTopMm}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({
                            ...tpl,
                            marginTopMm: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-900 focus:border-brand-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeTemplate.showBorder}
                        onChange={(e) =>
                          updateActiveTemplate((tpl) => ({ ...tpl, showBorder: e.target.checked }))
                        }
                        className="h-4 w-4 rounded accent-brand-600"
                      />
                      Tampilkan garis tepi kotak label
                    </label>

                    {activeTemplate.paperMode === 'a4' && (
                      <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={activeTemplate.showCutMarks}
                          onChange={(e) =>
                            updateActiveTemplate((tpl) => ({
                              ...tpl,
                              showCutMarks: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded accent-brand-600"
                        />
                        Cetak tanda potong (crop marks) di sudut A4
                      </label>
                    )}
                  </div>

                  {canEditTemplates && (
                    <button
                      type="button"
                      onClick={handleSaveTemplates}
                      disabled={savingTemplates}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-50"
                    >
                      {savingTemplates ? (
                        'Menyimpan...'
                      ) : hasUnsavedChanges ? (
                        <>
                          <Save className="h-4 w-4" />
                          Simpan Perubahan ke Server
                        </>
                      ) : (
                        <>
                          <Check className="h-4 w-4" />
                          Template Tersimpan
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Hidden Printable Sheet for Direct Browser Printing */}
      <div
        id="printable-labels"
        className="hidden print:block"
        style={{
          paddingTop: `${activeTemplate.marginTopMm}mm`,
          paddingLeft: `${activeTemplate.marginLeftMm}mm`,
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.max(1, activeTemplate.columns)}, ${activeTemplate.labelWidthMm}mm)`,
            columnGap: `${activeTemplate.gapXMm}mm`,
            rowGap: `${activeTemplate.gapYMm}mm`,
          }}
        >
          {expandedItems.map((prod, idx) => (
            <div key={`print_${prod.id}_${idx}`} style={{ breakInside: 'avoid' }}>
              <LabelCanvasPreview
                template={activeTemplate}
                product={prod}
                store={store}
                branch={activeBranch}
                printUnits
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
