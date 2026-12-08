import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Barcode,
  Bluetooth,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Filter,
  Gift,
  Lock,
  Minus,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  BundlePromoRecord,
  CartItem,
  CashierShiftRecord,
  Member,
  MEMBER_TIER_LABELS,
  MemberTier,
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
  PRICE_MODE_LABELS,
  PriceMode,
  Product,
  StoreConfig,
  TransactionRecord,
  getProductBranchStock,
} from '../types/pos';
import { formatRupiah, resolveItemPrice } from '../lib/pricing';
import { checkoutTransactionApi, saveMemberApi } from '../lib/apiClient';
import {
  BluetoothPrinterState,
  connectBluetoothPrinter,
  subscribeBluetoothPrinter,
} from '../lib/bluetoothPrinter';
import { ReceiptModal } from './ReceiptModal';

interface PosTerminalViewProps {
  store: StoreConfig;
  activeBranch: BranchRecord;
  products: Product[];
  members: Member[];
  bundles: BundlePromoRecord[];
  activeShift?: CashierShiftRecord | null;
  onNavigateShift?: (action?: 'none' | 'close' | 'expense') => void;
  canDiscount: boolean;
  canManageMembers: boolean;
  canSeedDemo: boolean;
  onRefreshState: () => Promise<void>;
  onSeedDemo: () => Promise<void>;
}

const PRICE_MODES: PriceMode[] = ['auto', 'retail', 'member', 'gold', 'wholesale'];
const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'qris', 'transfer', 'card', 'credit'];

function playScanBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1250, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 150);
  } catch {
    // Audio feedback is best-effort only
  }
}

export const PosTerminalView: React.FC<PosTerminalViewProps> = ({
  store,
  activeBranch,
  products,
  members,
  bundles,
  activeShift,
  onNavigateShift,
  canDiscount,
  canManageMembers,
  canSeedDemo,
  onRefreshState,
  onSeedDemo,
}) => {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const memberPickerRef = useRef<HTMLDivElement>(null);
  const memberSearchInputRef = useRef<HTMLInputElement>(null);
  const scanBufferRef = useRef<string>('');
  const scanLastKeyTimeRef = useRef<number>(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Semua');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [appliedBundleIds, setAppliedBundleIds] = useState<string[]>([]);
  const [bundleMenuOpen, setBundleMenuOpen] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [priceMode, setPriceMode] = useState<PriceMode>('auto');
  const [applyPpn, setApplyPpn] = useState<boolean>(false);
  const [extraDiscount, setExtraDiscount] = useState<string>('0');

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [amountPaidInput, setAmountPaidInput] = useState<string>('');
  const [dpPaymentMethod, setDpPaymentMethod] = useState<Exclude<PaymentMethod, 'credit'>>('cash');
  const [dueDateInput, setDueDateInput] = useState<string>(() => {
    const d = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [txNotes, setTxNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const [quickMemberOpen, setQuickMemberOpen] = useState(false);
  const [quickMemberName, setQuickMemberName] = useState('');
  const [quickMemberPhone, setQuickMemberPhone] = useState('');
  const [savingMember, setSavingMember] = useState(false);

  const [seeding, setSeeding] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  const [btState, setBtState] = useState<BluetoothPrinterState>({
    connected: false,
    deviceName: '',
    supported: false,
  });

  const [completedReceipt, setCompletedReceipt] = useState<{
    transaction: TransactionRecord;
    upgradedTier: MemberTier | null;
    pointsEarned: number;
  } | null>(null);

  useEffect(() => subscribeBluetoothPrinter(setBtState), []);

  // Reset cart when switching active branch so stock always matches branch
  useEffect(() => {
    setCart([]);
    setAppliedBundleIds([]);
    setCheckoutOpen(false);
    setCheckoutError(null);
  }, [activeBranch.id]);

  // Cashier productivity keyboard shortcuts (F2 search, F4 pay, Esc close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (cart.length > 0 && !checkoutOpen) {
          setCheckoutOpen(true);
        }
      } else if (e.key === 'Escape') {
        setCheckoutOpen(false);
        setQuickMemberOpen(false);
        setMemberPickerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cart.length, checkoutOpen]);

  useEffect(() => {
    if (!memberPickerOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (memberPickerRef.current && !memberPickerRef.current.contains(e.target as Node)) {
        setMemberPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [memberPickerOpen]);

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(activeProducts.map((p) => p.category))).sort();
    return ['Semua', ...unique];
  }, [activeProducts]);

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) || null,
    [members, selectedMemberId]
  );

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        MEMBER_TIER_LABELS[m.tier].toLowerCase().includes(q)
    );
  }, [members, memberQuery]);

  const defaultPpnRate = Math.max(0, Number(store.taxRate) || 0) || 11;

  const activeMemberTier = selectedMember ? selectedMember.tier : 'walkin';
  const effectivePriceMode: PriceMode = canDiscount ? priceMode : 'auto';

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeProducts.filter((product) => {
      const matchCat = selectedCategory === 'Semua' || product.category === selectedCategory;
      if (!matchCat) return false;
      if (!q) return true;
      return (
        product.name.toLowerCase().includes(q) ||
        product.sku.toLowerCase().includes(q) ||
        product.barcode.toLowerCase().includes(q) ||
        (product.publisherBrand || '').toLowerCase().includes(q) ||
        (product.authorVariant || '').toLowerCase().includes(q) ||
        (product.shelfLocation || '').toLowerCase().includes(q)
      );
    });
  }, [activeProducts, searchQuery, selectedCategory]);

  const syncedCart = useMemo(() => {
    return cart
      .map((item) => {
        const live = products.find((p) => p.id === item.product.id) || item.product;
        return { product: live, qty: item.qty };
      })
      .filter((item) => item.qty > 0);
  }, [cart, products]);

  const cartSummary = useMemo(() => {
    let subtotal = 0;
    let retailTotal = 0;
    let totalItems = 0;

    const lines = syncedCart.map((item) => {
      const resolved = resolveItemPrice(
        item.product,
        item.qty,
        activeMemberTier,
        effectivePriceMode
      );
      const lineTotal = Math.round(resolved.unitPrice * item.qty);
      const lineRetail = Math.round(resolved.retailPrice * item.qty);
      subtotal += lineTotal;
      retailTotal += lineRetail;
      totalItems += item.qty;
      return { ...item, resolved, lineTotal };
    });

    const activeBundlesList = bundles.filter((bn) => {
      if (!bn.active || bn.items.length === 0) return false;
      const todayIso = new Date().toISOString().slice(0, 10);
      if (bn.startDate && todayIso < bn.startDate) return false;
      if (bn.endDate && todayIso > bn.endDate) return false;
      return true;
    });

    // Calculate qualifying bundle promo discounts matching server logic
    let bundleDiscount = 0;
    const qualifiedBundleIds: string[] = [];
    if (appliedBundleIds.length > 0 && activeBundlesList.length > 0) {
      const qtyPool = new Map<string, number>();
      for (const l of lines) {
        qtyPool.set(l.product.id, (qtyPool.get(l.product.id) || 0) + l.qty);
      }
      for (const bId of appliedBundleIds) {
        const bn = activeBundlesList.find((x) => x.id === bId);
        if (!bn) continue;
        const ok = bn.items.every((bi) => (qtyPool.get(bi.productId) || 0) >= bi.qty);
        if (!ok) continue;
        let lineSum = 0;
        for (const bi of bn.items) {
          qtyPool.set(bi.productId, (qtyPool.get(bi.productId) || 0) - bi.qty);
          const ml = lines.find((l) => l.product.id === bi.productId);
          if (ml) lineSum += ml.resolved.unitPrice * bi.qty;
        }
        const saving = Math.max(0, Math.round(lineSum - bn.bundlePrice));
        bundleDiscount += saving;
        qualifiedBundleIds.push(bn.id);
      }
    }

    const safeBundleDiscount = Math.min(subtotal, bundleDiscount);
    const parsedExtraDiscount = canDiscount
      ? Math.min(
          Math.max(0, subtotal - safeBundleDiscount),
          Math.max(0, Math.round(Number(extraDiscount) || 0))
        )
      : 0;
    const tierSavings = Math.max(0, retailTotal - subtotal);
    const taxableBase = Math.max(0, subtotal - safeBundleDiscount - parsedExtraDiscount);
    const taxRate = applyPpn ? defaultPpnRate : 0;
    const taxAmount = applyPpn ? Math.round((taxableBase * taxRate) / 100) : 0;
    const grandTotal = taxableBase + taxAmount;

    return {
      lines,
      totalItems,
      subtotal,
      tierSavings,
      bundleDiscount: safeBundleDiscount,
      qualifiedBundleIds,
      extraDiscount: parsedExtraDiscount,
      applyPpn,
      taxRate,
      taxAmount,
      grandTotal,
    };
  }, [
    syncedCart,
    activeMemberTier,
    effectivePriceMode,
    extraDiscount,
    canDiscount,
    applyPpn,
    defaultPpnRate,
    bundles,
    appliedBundleIds,
  ]);

  const activeBundles = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    return bundles.filter((bn) => {
      if (!bn.active || bn.items.length === 0) return false;
      if (bn.startDate && todayIso < bn.startDate) return false;
      if (bn.endDate && todayIso > bn.endDate) return false;
      return true;
    });
  }, [bundles]);

  const applyBundleToCart = (bundle: BundlePromoRecord) => {
    const productById = new Map(products.map((p) => [p.id, p]));
    // Validate branch stock for every component in the bundle
    for (const bi of bundle.items) {
      const prod = productById.get(bi.productId);
      if (!prod || !prod.active) {
        showNotice(`Produk "${bi.productName}" dalam paket tidak tersedia.`);
        return;
      }
      const inCart = cart.find((c) => c.product.id === prod.id)?.qty || 0;
      const avail = getProductBranchStock(prod, activeBranch.id);
      if (inCart + bi.qty > avail) {
        showNotice(
          `Stok "${prod.name}" di ${activeBranch.name} kurang untuk paket "${bundle.name}" (tersisa ${avail} ${prod.unit}).`
        );
        return;
      }
    }

    setCart((prev) => {
      const next = [...prev];
      for (const bi of bundle.items) {
        const prod = productById.get(bi.productId)!;
        const idx = next.findIndex((c) => c.product.id === prod.id);
        if (idx >= 0) {
          next[idx] = { ...next[idx], qty: next[idx].qty + bi.qty };
        } else {
          next.push({ product: prod, qty: bi.qty });
        }
      }
      return next;
    });
    setAppliedBundleIds((prev) => [...prev, bundle.id]);
    setBundleMenuOpen(false);
    playScanBeep();
    showNotice(`Paket "${bundle.name}" ditambahkan (${formatRupiah(bundle.bundlePrice)}).`);
  };

  const showNotice = (msg: string) => {
    setFeedbackToast(msg);
    setTimeout(() => {
      setFeedbackToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  const addToCart = (product: Product, qtyToAdd = 1) => {
    const step = Math.max(1, Math.round(qtyToAdd));
    const branchStock = getProductBranchStock(product, activeBranch.id);
    if (branchStock <= 0) {
      showNotice(`Stok "${product.name}" di ${activeBranch.name} sedang habis.`);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      const currentQty = existing ? existing.qty : 0;
      if (currentQty + step > branchStock) {
        showNotice(
          `Stok "${product.name}" di ${activeBranch.name} hanya ${branchStock} ${product.unit}.`
        );
        return prev;
      }
      if (existing) {
        return prev.map((c) =>
          c.product.id === product.id ? { ...c, qty: c.qty + step } : c
        );
      }
      return [...prev, { product, qty: step }];
    });
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id !== productId) return item;
          const live = products.find((p) => p.id === productId) || item.product;
          const branchStock = getProductBranchStock(live, activeBranch.id);
          const nextQty = item.qty + delta;
          if (nextQty > branchStock) {
            showNotice(
              `Stok "${live.name}" di ${activeBranch.name} tersisa ${branchStock} ${live.unit}.`
            );
            return item;
          }
          return { ...item, qty: nextQty };
        })
        .filter((item) => item.qty > 0)
    );
  };

  const handleBarcodeMatch = (rawCode: string, silentIfMissing = false): boolean => {
    const q = rawCode.trim().toLowerCase();
    if (!q) return false;
    const exactBundle = activeBundles.find(
      (bn) =>
        (bn.barcode && bn.barcode.trim().toLowerCase() === q) ||
        bn.code.trim().toLowerCase() === q
    );
    if (exactBundle) {
      applyBundleToCart(exactBundle);
      return true;
    }
    const exact = activeProducts.find(
      (p) =>
        (p.barcode && p.barcode.trim().toLowerCase() === q) ||
        p.sku.trim().toLowerCase() === q
    );
    if (exact) {
      addToCart(exact, 1);
      playScanBeep();
      showNotice(`Scan otomatis: +1 ${exact.name}`);
      return true;
    }
    if (!silentIfMissing) {
      showNotice(`Barcode / SKU "${rawCode.trim()}" tidak ditemukan di katalog aktif.`);
    }
    return false;
  };

  // Global hardware HID barcode scanner listener (works hands-free without clicking input)
  useEffect(() => {
    const onGlobalScannerKey = (e: KeyboardEvent) => {
      if (checkoutOpen || quickMemberOpen || completedReceipt || memberPickerOpen) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const activeEl = document.activeElement as HTMLElement | null;
      const isSearchFocused = activeEl === searchInputRef.current;
      const isOtherFieldFocused =
        !isSearchFocused &&
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable);
      if (isOtherFieldFocused) return;

      // When search input is focused, its own onChange & form submit handle scanning cleanly
      if (isSearchFocused) return;

      const now = Date.now();
      if (e.key === 'Enter' || e.key === 'Tab') {
        const scanned = scanBufferRef.current.trim();
        if (scanned.length >= 3 && now - scanLastKeyTimeRef.current <= 250) {
          e.preventDefault();
          handleBarcodeMatch(scanned, scanned.length < 5);
        }
        scanBufferRef.current = '';
        return;
      }

      if (e.key.length === 1) {
        if (now - scanLastKeyTimeRef.current > 120) {
          scanBufferRef.current = '';
        }
        scanBufferRef.current += e.key;
        scanLastKeyTimeRef.current = now;
      }
    };

    window.addEventListener('keydown', onGlobalScannerKey);
    return () => window.removeEventListener('keydown', onGlobalScannerKey);
  }, [checkoutOpen, quickMemberOpen, completedReceipt, memberPickerOpen, activeProducts, activeBundles]);

  // Keep barcode search input ready when terminal opens or receipt closes
  useEffect(() => {
    if (!checkoutOpen && !quickMemberOpen && !completedReceipt) {
      searchInputRef.current?.focus();
    }
  }, [checkoutOpen, quickMemberOpen, completedReceipt]);

  const handleSearchChange = (value: string) => {
    const trimmed = value.trim().toLowerCase();
    // Auto-add immediately when scanned barcode matches an exact bundle or product barcode (no click / no Enter needed)
    if (trimmed.length >= 5) {
      const exactBundle = activeBundles.find(
        (bn) => bn.barcode && bn.barcode.trim().toLowerCase() === trimmed
      );
      if (exactBundle) {
        applyBundleToCart(exactBundle);
        setSearchQuery('');
        return;
      }
      const exactBarcode = activeProducts.find(
        (p) => p.barcode && p.barcode.trim().toLowerCase() === trimmed
      );
      if (exactBarcode) {
        addToCart(exactBarcode, 1);
        playScanBeep();
        showNotice(`Scan otomatis: +1 ${exactBarcode.name}`);
        setSearchQuery('');
        return;
      }
    }
    setSearchQuery(value);
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    if (handleBarcodeMatch(q, true)) {
      setSearchQuery('');
      searchInputRef.current?.focus();
      return;
    }
    if (filteredProducts.length === 1) {
      addToCart(filteredProducts[0], 1);
      playScanBeep();
      showNotice(`+1 ${filteredProducts[0].name} ditambahkan ke keranjang.`);
      setSearchQuery('');
      searchInputRef.current?.focus();
    }
  };

  const openPaymentModal = () => {
    if (cartSummary.lines.length === 0) return;
    setCheckoutError(null);
    setPaymentMethod('cash');
    setAmountPaidInput(String(cartSummary.grandTotal));
    setDpPaymentMethod('cash');
    setTxNotes('');
    setCheckoutOpen(true);
  };

  const parsedAmountPaid = Math.max(0, Math.round(Number(amountPaidInput) || 0));
  const changeAmount =
    paymentMethod === 'cash' ? Math.max(0, parsedAmountPaid - cartSummary.grandTotal) : 0;
  const creditRemainingPreview =
    paymentMethod === 'credit'
      ? Math.max(0, cartSummary.grandTotal - Math.min(cartSummary.grandTotal, parsedAmountPaid))
      : 0;
  const isPaymentInsufficient =
    paymentMethod === 'cash' && parsedAmountPaid < cartSummary.grandTotal;

  const handleConfirmCheckout = async () => {
    if (isPaymentInsufficient) {
      setCheckoutError('Nominal pembayaran tunai kurang dari total tagihan.');
      return;
    }

    setSubmitting(true);
    setCheckoutError(null);
    try {
      const result = await checkoutTransactionApi({
        branchId: activeBranch.id,
        items: syncedCart.map((c) => ({ productId: c.product.id, qty: c.qty })),
        memberId: selectedMemberId,
        priceMode: effectivePriceMode,
        extraDiscount: cartSummary.extraDiscount,
        applyPpn,
        paymentMethod,
        amountPaid:
          paymentMethod === 'cash' || paymentMethod === 'credit'
            ? parsedAmountPaid
            : cartSummary.grandTotal,
        dueDate: paymentMethod === 'credit' ? dueDateInput : undefined,
        dpPaymentMethod: paymentMethod === 'credit' ? dpPaymentMethod : undefined,
        bundleIds:
          cartSummary.qualifiedBundleIds.length > 0 ? cartSummary.qualifiedBundleIds : undefined,
        notes: txNotes,
      });

      setCheckoutOpen(false);
      setCart([]);
      setAppliedBundleIds([]);
      setExtraDiscount('0');
      setApplyPpn(false);
      setCompletedReceipt(result);
      await onRefreshState();
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Gagal menyelesaikan transaksi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickConnectBt = async () => {
    try {
      const state = await connectBluetoothPrinter();
      showNotice(`Printer Bluetooth terhubung: ${state.deviceName || 'Perangkat Thermal'}`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Gagal menghubungkan printer Bluetooth.');
    }
  };

  const handleQuickMemberSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickMemberName.trim()) return;
    setSavingMember(true);
    try {
      const code = `MBR-${String(members.length + 1).padStart(3, '0')}`;
      const res = await saveMemberApi({
        memberCode: code,
        name: quickMemberName.trim(),
        tier: 'regular',
        phone: quickMemberPhone.trim(),
        email: '',
        address: '',
        notes: 'Daftar cepat dari kasir',
      });
      await onRefreshState();
      setSelectedMemberId(res.member.id);
      setQuickMemberOpen(false);
      setQuickMemberName('');
      setQuickMemberPhone('');
      showNotice(`Member baru "${res.member.name}" berhasil dipilih.`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Gagal mendaftarkan member.');
    } finally {
      setSavingMember(false);
    }
  };

  const quickCashOptions = useMemo(() => {
    const gt = cartSummary.grandTotal;
    const rounded50 = Math.ceil(gt / 50000) * 50000;
    const rounded100 = Math.ceil(gt / 100000) * 100000;
    return Array.from(new Set<number>([gt, rounded50, rounded100, rounded100 + 50000]))
      .filter((v) => v >= gt)
      .sort((a, b) => a - b)
      .slice(0, 4);
  }, [cartSummary.grandTotal]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      {/* Left: Fast Search, Category Filter & Product Catalog */}
      <section className="xl:col-span-7 2xl:col-span-8 space-y-4">
        {feedbackToast && (
          <div className="px-4 py-3 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-sm font-medium rounded-xl flex items-center justify-between gap-3">
            <span>{feedbackToast}</span>
            <button
              type="button"
              onClick={() => setFeedbackToast(null)}
              className="text-zinc-400 hover:text-white dark:text-zinc-500 dark:hover:text-zinc-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Cashier Control Bar */}
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4 space-y-3.5">
          <form onSubmit={handleBarcodeSubmit} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Scan barcode/ISBN (otomatis masuk keranjang) atau cari judul buku & ATK..."
                className="w-full pl-10 pr-14 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
              />
              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-semibold text-zinc-400 dark:text-zinc-500 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-md absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                F2
              </kbd>
            </div>
            <button
              type="submit"
              title="Scanner barcode langsung otomatis menambah barang tanpa klik"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 rounded-xl hover:bg-brand-100 dark:hover:bg-brand-900/50 whitespace-nowrap shrink-0 transition-colors"
            >
              <Barcode className="w-4 h-4" />
              Auto-Scan
            </button>
            <button
              type="button"
              onClick={handleQuickConnectBt}
              className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-xl border whitespace-nowrap shrink-0 transition-colors ${
                btState.connected
                  ? 'border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 text-brand-800 dark:text-brand-200'
                  : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800'
              }`}
            >
              <Bluetooth className="w-4 h-4" />
              {btState.connected ? btState.deviceName || 'BT Terhubung' : 'Printer BT'}
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs text-zinc-500 dark:text-zinc-400">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                <Building2 className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500" />
                <span>
                  Cabang: <strong className="text-zinc-900 dark:text-zinc-100">{activeBranch.name}</strong> ({activeBranch.code})
                </span>
              </div>

              <span className="hidden sm:inline text-zinc-300 dark:text-zinc-700">|</span>

              <div className="relative inline-flex items-center">
                <Filter className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400" />
                <select
                  aria-label="Filter kategori barang"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className={`appearance-none rounded-lg border py-1.5 pl-8 pr-7 text-xs font-semibold transition-colors focus:outline-none focus:border-brand-600 cursor-pointer ${
                    selectedCategory !== 'Semua'
                      ? 'border-brand-300 bg-brand-50 text-brand-800 dark:border-brand-800 dark:bg-brand-900/30 dark:text-brand-200'
                      : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  {categories.map((cat) => (
                    <option
                      key={cat}
                      value={cat}
                      className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    >
                      {cat === 'Semua' ? 'Semua Kategori' : cat}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400" />
              </div>

              {selectedCategory !== 'Semua' && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory('Semua')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  <X className="h-3 w-3" />
                  Reset
                </button>
              )}

              {activeBundles.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setBundleMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1.5 text-xs font-semibold text-brand-800 hover:bg-brand-100 dark:border-brand-800 dark:bg-brand-900/30 dark:text-brand-200"
                  >
                    <Gift className="h-3.5 w-3.5" />
                    Paket Bundling ({activeBundles.length})
                  </button>
                  {bundleMenuOpen && (
                    <div className="absolute left-0 z-30 mt-1.5 w-72 rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-[#121620] overflow-hidden">
                      <div className="flex items-center justify-between border-b border-zinc-100 px-3 py-2 text-[11px] font-semibold text-zinc-500 dark:border-zinc-800">
                        <span>Pilih Paket Promo (Otomatis Diskon)</span>
                        <button type="button" onClick={() => setBundleMenuOpen(false)}>
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="max-h-64 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
                        {activeBundles.map((bn) => (
                          <button
                            key={bn.id}
                            type="button"
                            onClick={() => applyBundleToCart(bn)}
                            className="w-full px-3 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/70"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-zinc-900 dark:text-zinc-100 text-xs">
                                {bn.name}
                              </span>
                              <span className="font-mono font-bold text-brand-700 dark:text-brand-400 text-xs shrink-0">
                                {formatRupiah(bn.bundlePrice)}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              {bn.items.map((i) => `${i.productName} (${i.qty})`).join(', ')}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {onNavigateShift && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigateShift('none')}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                      activeShift
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    <Clock className="h-3 w-3" />
                    {activeShift
                      ? `Shift Aktif · Laci ${formatRupiah(activeShift.expectedCash)}`
                      : 'Buka Shift Kasir'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateShift('expense')}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/50"
                  >
                    <ArrowUpCircle className="h-3 w-3" />
                    Kas Keluar
                  </button>

                  {activeShift && (
                    <button
                      type="button"
                      onClick={() => onNavigateShift('close')}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-amber-600 dark:border-amber-600"
                    >
                      <Lock className="h-3 w-3" />
                      Tutup Kasir
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500 whitespace-nowrap shrink-0">
              <span>{filteredProducts.length} produk</span>
              <span className="hidden lg:inline">· F2 Cari · F4 Bayar</span>
            </div>
          </div>
        </div>

        {/* Product Grid */}
        {activeProducts.length === 0 ? (
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-10 text-center space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                Belum Ada Katalog Buku &amp; ATK
              </h3>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                Tambahkan produk buku &amp; alat tulis lewat Master Data → Data Barang, import dari
                Excel, atau muat paket contoh Toko Buku &amp; ATK untuk langsung menguji kasir.
              </p>
            </div>
            {canSeedDemo && !store.seededDemo && (
              <button
                type="button"
                disabled={seeding}
                onClick={async () => {
                  setSeeding(true);
                  try {
                    await onSeedDemo();
                    showNotice('Data contoh Toko Buku & ATK, distributor, dan member berhasil dimuat.');
                  } finally {
                    setSeeding(false);
                  }
                }}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-xl disabled:opacity-60 transition-colors"
              >
                {seeding ? 'Memuat Katalog Contoh...' : 'Muat Data Contoh Toko Buku & ATK'}
              </button>
            )}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
            Barang atau buku dengan kata kunci &ldquo;{searchQuery}&rdquo; tidak ditemukan.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredProducts.map((product) => {
              const inCart = syncedCart.find((c) => c.product.id === product.id);
              const previewQty = inCart ? inCart.qty : 1;
              const resolved = resolveItemPrice(
                product,
                previewQty,
                activeMemberTier,
                effectivePriceMode
              );
              const branchStock = getProductBranchStock(product, activeBranch.id);
              const isOut = branchStock <= 0;
              const isLow = branchStock > 0 && branchStock <= product.minStock;
              const packConv =
                product.packConversion && product.packConversion > 1 ? product.packConversion : 0;
              const hasPack = Boolean(product.packUnit && packConv > 1);
              const canAddPack = hasPack && (inCart ? inCart.qty : 0) + packConv <= branchStock;

              return (
                <div
                  key={product.id}
                  className={`bg-white dark:bg-[#121620] border rounded-2xl p-4 flex flex-col justify-between gap-3 transition-all duration-150 ${
                    isOut
                      ? 'border-zinc-200 dark:border-zinc-800 opacity-50'
                      : inCart
                        ? 'border-brand-600 ring-2 ring-brand-600/15'
                        : 'border-zinc-200/90 dark:border-zinc-800 hover:-translate-y-0.5 hover:border-zinc-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <button
                    type="button"
                    disabled={isOut}
                    onClick={() => addToCart(product, 1)}
                    className={`text-left space-y-1.5 flex-1 ${
                      isOut ? 'cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span className="font-mono truncate">{product.sku}</span>
                      <span className="font-mono font-medium text-brand-700 dark:text-brand-500 truncate">
                        {product.shelfLocation || product.category}
                      </span>
                    </div>
                    <h4 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100 leading-snug line-clamp-2">
                      {product.name}
                    </h4>
                    {(product.publisherBrand || product.authorVariant) && (
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {[product.publisherBrand, product.authorVariant].filter(Boolean).join(' · ')}
                      </p>
                    )}

                    <div className="space-y-1 pt-2.5 border-t border-zinc-100 dark:border-zinc-800/80">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-base font-bold font-mono tabular-nums text-zinc-950 dark:text-white">
                          {formatRupiah(resolved.unitPrice)}
                          <span className="text-[11px] font-normal text-zinc-400 dark:text-zinc-500">
                            /{product.unit}
                          </span>
                        </span>
                        {resolved.savingsPerUnit > 0 && (
                          <span className="text-xs font-mono tabular-nums text-zinc-400 dark:text-zinc-500 line-through">
                            {formatRupiah(resolved.retailPrice)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-medium tabular-nums ${
                            isOut
                              ? 'text-rose-600 dark:text-rose-400'
                              : isLow
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {isOut ? 'Stok Cabang Habis' : `Stok: ${branchStock} ${product.unit}`}
                        </span>
                        <span className="text-zinc-400 dark:text-zinc-500 tabular-nums">
                          Grosir &ge;{product.wholesaleMinQty}
                        </span>
                      </div>

                      {inCart && (
                        <div className="text-xs font-semibold text-brand-700 dark:text-brand-500 flex items-center justify-between pt-0.5">
                          <span>
                            Dipilih: {inCart.qty} {product.unit}
                          </span>
                          <span className="truncate">{resolved.reasonLabel}</span>
                        </div>
                      )}
                    </div>
                  </button>

                  {!isOut && hasPack && (
                    <div className="flex items-center gap-1.5 pt-2.5 border-t border-zinc-100 dark:border-zinc-800/80">
                      <button
                        type="button"
                        onClick={() => addToCart(product, 1)}
                        className="flex-1 py-1.5 px-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.98] border border-zinc-200 dark:border-zinc-800 rounded-xl whitespace-nowrap transition-all"
                      >
                        +1 {product.unit}
                      </button>
                      <button
                        type="button"
                        disabled={!canAddPack}
                        onClick={() => addToCart(product, packConv)}
                        className="flex-1 py-1.5 px-2 text-xs font-semibold text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 hover:bg-brand-100 dark:hover:bg-brand-900/50 active:scale-[0.98] border border-brand-200 dark:border-brand-800 rounded-xl whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                      >
                        +1 {product.packUnit} ({packConv})
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Right: Ergonomic Active Cart Panel */}
      <aside className="xl:col-span-5 2xl:col-span-4 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden xl:sticky xl:top-20">
        <div className="px-5 py-4 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingCart className="w-4 h-4 text-brand-700 dark:text-brand-500" />
            <h3 className="text-base font-bold text-zinc-900 dark:text-white">
              Keranjang Transaksi
            </h3>
          </div>
          <div className="flex items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="font-mono font-medium tabular-nums">{cartSummary.totalItems} item</span>
            {syncedCart.length > 0 && (
              <button
                type="button"
                onClick={() => setCart([])}
                className="text-rose-600 dark:text-rose-400 hover:underline font-semibold"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Member Selector & Multi-Price Switch */}
        <div className="p-4 border-b border-zinc-200/80 dark:border-zinc-800 space-y-3 bg-zinc-50/70 dark:bg-zinc-900/40">
          <div className="space-y-1.5" ref={memberPickerRef}>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5" />
                Pelanggan &amp; Level Member
              </label>
              {canManageMembers && (
                <button
                  type="button"
                  onClick={() => setQuickMemberOpen(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-brand-500 hover:underline"
                >
                  <UserPlus className="w-3 h-3" />
                  Daftar Cepat
                </button>
              )}
            </div>

            <div className="relative">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setMemberPickerOpen((prev) => {
                      const next = !prev;
                      if (next) {
                        setTimeout(() => memberSearchInputRef.current?.focus(), 20);
                      }
                      return next;
                    });
                  }}
                  className="w-full px-3 py-2 text-left text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 hover:border-zinc-300 dark:hover:border-zinc-700 focus:outline-none focus:border-brand-600 flex items-center justify-between gap-2 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    {selectedMember ? (
                      <div className="truncate">
                        <span className="font-semibold">{selectedMember.name}</span>
                        <span className="text-xs text-zinc-500 dark:text-zinc-400 ml-1.5">
                          · {MEMBER_TIER_LABELS[selectedMember.tier]} ({selectedMember.points} poin)
                        </span>
                      </div>
                    ) : (
                      <span className="text-zinc-700 dark:text-zinc-300">
                        Pelanggan Umum (Eceran / Grosir Qty)
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
                      memberPickerOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {selectedMember && (
                  <button
                    type="button"
                    title="Reset ke Pelanggan Umum"
                    onClick={() => {
                      setSelectedMemberId('');
                      setMemberQuery('');
                    }}
                    className="p-2 text-zinc-400 hover:text-zinc-900 dark:hover:text-white bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {memberPickerOpen && (
                <div className="absolute left-0 right-0 mt-1.5 z-30 bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-700 rounded-xl shadow-lg overflow-hidden">
                  <div className="p-2 border-b border-zinc-100 dark:border-zinc-800">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={memberSearchInputRef}
                        type="text"
                        value={memberQuery}
                        onChange={(e) => setMemberQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (filteredMembers.length > 0 && memberQuery.trim()) {
                              setSelectedMemberId(filteredMembers[0].id);
                              setMemberPickerOpen(false);
                              setMemberQuery('');
                            }
                          }
                        }}
                        placeholder="Cari nama, kode member, no. HP, atau instansi..."
                        className="w-full pl-8 pr-7 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-brand-600"
                      />
                      {memberQuery && (
                        <button
                          type="button"
                          onClick={() => setMemberQuery('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-56 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMemberId('');
                        setMemberPickerOpen(false);
                        setMemberQuery('');
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                        !selectedMemberId
                          ? 'bg-brand-50 dark:bg-brand-900/30 text-brand-900 dark:text-brand-100 font-semibold'
                          : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <div>
                        <p className="font-semibold">Pelanggan Umum (Walk-in)</p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Harga Eceran otomatis / Grosir berdasarkan Qty
                        </p>
                      </div>
                      {!selectedMemberId && <Check className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500 shrink-0" />}
                    </button>

                    {filteredMembers.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                        Pelanggan &ldquo;{memberQuery}&rdquo; tidak ditemukan.
                      </div>
                    ) : (
                      filteredMembers.map((m) => {
                        const isSelected = m.id === selectedMemberId;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setSelectedMemberId(m.id);
                              setMemberPickerOpen(false);
                              setMemberQuery('');
                            }}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                              isSelected
                                ? 'bg-brand-50 dark:bg-brand-900/30 text-brand-900 dark:text-brand-100'
                                : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60 text-zinc-800 dark:text-zinc-200'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold truncate">{m.name}</span>
                                <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                                  {m.memberCode}
                                </span>
                              </div>
                              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5 mt-0.5 truncate">
                                <span className="text-brand-700 dark:text-brand-500 font-medium">
                                  {MEMBER_TIER_LABELS[m.tier]}
                                </span>
                                {m.phone && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">{m.phone}</span>
                                  </>
                                )}
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">{m.points} poin</span>
                              </div>
                            </div>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500 shrink-0" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                Skema Multi-Harga
              </span>
              {!canDiscount && (
                <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Terkunci Otomatis
                </span>
              )}
            </div>
            <div className="grid grid-cols-5 gap-1 p-1 bg-zinc-200/70 dark:bg-zinc-800 rounded-xl">
              {PRICE_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  disabled={!canDiscount && mode !== 'auto'}
                  onClick={() => setPriceMode(mode)}
                  className={`py-1.5 px-1 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap truncate ${
                    effectivePriceMode === mode
                      ? 'bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-40'
                  } disabled:cursor-not-allowed`}
                >
                  {PRICE_MODE_LABELS[mode]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Cart Items */}
        <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 max-h-[320px] overflow-y-auto">
          {cartSummary.lines.length === 0 ? (
            <div className="p-9 text-center text-sm text-zinc-400 dark:text-zinc-500">
              Ketuk buku atau ATK di sebelah kiri, atau pindai ISBN/barcode untuk memasukkan ke
              keranjang.
            </div>
          ) : (
            cartSummary.lines.map((line) => (
              <div
                key={line.product.id}
                className="px-4 py-3 flex items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {line.product.name}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                      {formatRupiah(line.resolved.unitPrice)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-brand-700 dark:text-brand-500 font-medium">
                      {line.resolved.reasonLabel}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <span className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-white">
                    {formatRupiah(line.lineTotal)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateCartQty(line.product.id, -1)}
                      className="w-7 h-7 flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-8 text-center text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {line.qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(line.product.id, 1)}
                      className="w-7 h-7 flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) => prev.filter((i) => i.product.id !== line.product.id))
                      }
                      className="w-7 h-7 flex items-center justify-center rounded-lg text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 ml-0.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Summary & Checkout */}
        <div className="p-4 border-t border-zinc-200/80 dark:border-zinc-800 space-y-3 bg-white dark:bg-[#121620]">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              Status Pajak
            </span>
            <div className="inline-flex items-center gap-1 p-0.5 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
              <button
                type="button"
                onClick={() => setApplyPpn(false)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  !applyPpn
                    ? 'bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                Non PPN
              </button>
              <button
                type="button"
                onClick={() => setApplyPpn(true)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  applyPpn
                    ? 'bg-brand-600 text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                PPN {defaultPpnRate}%
              </button>
            </div>
          </div>

          {canDiscount && (
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="pos-extra-disc"
                className="text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Diskon Tambahan (Rp)
              </label>
              <input
                id="pos-extra-disc"
                type="number"
                min={0}
                value={extraDiscount}
                onChange={(e) => setExtraDiscount(e.target.value)}
                className="w-32 px-2.5 py-1.5 text-right text-xs font-mono tabular-nums bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-brand-600"
              />
            </div>
          )}

          <div className="space-y-1.5 text-xs pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
            <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatRupiah(cartSummary.subtotal)}</span>
            </div>
            {cartSummary.tierSavings > 0 && (
              <div className="flex justify-between text-brand-700 dark:text-brand-500 font-medium">
                <span>Hemat Multi-Harga / Member</span>
                <span className="font-mono tabular-nums">
                  -{formatRupiah(cartSummary.tierSavings)}
                </span>
              </div>
            )}
            {cartSummary.bundleDiscount > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                <span>Diskon Paket Bundling ({cartSummary.qualifiedBundleIds.length})</span>
                <span className="font-mono tabular-nums">
                  -{formatRupiah(cartSummary.bundleDiscount)}
                </span>
              </div>
            )}
            {cartSummary.extraDiscount > 0 && (
              <div className="flex justify-between text-brand-700 dark:text-brand-500 font-medium">
                <span>Diskon Tambahan</span>
                <span className="font-mono tabular-nums">
                  -{formatRupiah(cartSummary.extraDiscount)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
              <span>{cartSummary.applyPpn ? `PPN (${cartSummary.taxRate}%)` : 'Pajak (Non PPN)'}</span>
              <span className="font-mono tabular-nums">
                {cartSummary.applyPpn ? formatRupiah(cartSummary.taxAmount) : 'Rp 0'}
              </span>
            </div>
            <div className="flex justify-between items-baseline pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800">
              <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Total Bayar
              </span>
              <span className="text-2xl font-extrabold font-mono tabular-nums text-zinc-950 dark:text-white">
                {formatRupiah(cartSummary.grandTotal)}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={cartSummary.lines.length === 0}
            onClick={openPaymentModal}
            className="w-full py-3.5 px-4 text-sm font-bold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl transition-all duration-150 disabled:opacity-40 flex items-center justify-center gap-2"
          >
            <span>Bayar Sekarang</span>
            <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white/15 rounded-md">F4</kbd>
          </button>
        </div>
      </aside>

      {/* Checkout Payment Modal */}
      {checkoutOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                Pembayaran Kasir
              </h3>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="p-4 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Tagihan</p>
                    <p className="text-2xl font-extrabold font-mono tabular-nums text-zinc-950 dark:text-white mt-0.5">
                      {formatRupiah(cartSummary.grandTotal)}
                    </p>
                  </div>
                  <div className="text-right text-xs text-zinc-500 dark:text-zinc-400">
                    <p className="font-mono font-medium">{cartSummary.totalItems} item</p>
                    <p className="mt-0.5">{selectedMember ? selectedMember.name : 'Pelanggan Umum'}</p>
                  </div>
                </div>
                <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Jenis Faktur Pajak
                  </span>
                  <div className="inline-flex items-center gap-1 p-0.5 bg-zinc-200/70 dark:bg-zinc-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        const taxableBase = Math.max(0, cartSummary.subtotal - cartSummary.extraDiscount);
                        setApplyPpn(false);
                        setAmountPaidInput(String(taxableBase));
                      }}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                        !applyPpn
                          ? 'bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      Non PPN (0%)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const taxableBase = Math.max(0, cartSummary.subtotal - cartSummary.extraDiscount);
                        const nextTotal = taxableBase + Math.round((taxableBase * defaultPpnRate) / 100);
                        setApplyPpn(true);
                        setAmountPaidInput(String(nextTotal));
                      }}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                        applyPpn
                          ? 'bg-brand-600 text-white shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      PPN ({defaultPpnRate}%)
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 block">
                  Metode Pembayaran
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {PAYMENT_METHODS.map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(method);
                        if (method === 'credit') {
                          setAmountPaidInput('0');
                        } else if (method !== 'cash') {
                          setAmountPaidInput(String(cartSummary.grandTotal));
                        } else {
                          setAmountPaidInput(String(cartSummary.grandTotal));
                        }
                      }}
                      className={`py-2.5 px-3 text-xs font-semibold rounded-xl border transition-colors ${
                        method === 'credit' ? 'col-span-2' : ''
                      } ${
                        paymentMethod === method
                          ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                          : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {PAYMENT_METHOD_LABELS[method]}
                    </button>
                  ))}
                </div>
              </div>

              {paymentMethod === 'cash' && (
                <div className="space-y-2.5">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 block">
                    Uang Diterima (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    autoFocus
                    value={amountPaidInput}
                    onChange={(e) => setAmountPaidInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-base font-mono tabular-nums bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-900 dark:text-white focus:outline-none focus:border-brand-600"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {quickCashOptions.map((nominal) => (
                      <button
                        key={nominal}
                        type="button"
                        onClick={() => setAmountPaidInput(String(nominal))}
                        className="px-2.5 py-1.5 text-xs font-mono tabular-nums font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 rounded-lg"
                      >
                        {nominal === cartSummary.grandTotal ? 'Uang Pas' : formatRupiah(nominal)}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between pt-2 text-sm">
                    <span className="text-zinc-600 dark:text-zinc-400">Kembalian</span>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        isPaymentInsufficient
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-brand-700 dark:text-brand-500'
                      }`}
                    >
                      {isPaymentInsufficient
                        ? `Kurang ${formatRupiah(cartSummary.grandTotal - parsedAmountPaid)}`
                        : formatRupiah(changeAmount)}
                    </span>
                  </div>
                </div>
              )}

              {paymentMethod === 'credit' && (
                <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/20">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Uang Muka / DP (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={cartSummary.grandTotal}
                        value={amountPaidInput}
                        onChange={(e) => setAmountPaidInput(e.target.value)}
                        className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs font-bold tabular-nums text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Tanggal Jatuh Tempo
                      </label>
                      <input
                        type="date"
                        value={dueDateInput}
                        onChange={(e) => setDueDateInput(e.target.value)}
                        className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>
                  {parsedAmountPaid > 0 && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Metode Pembayaran DP
                      </label>
                      <select
                        value={dpPaymentMethod}
                        onChange={(e) =>
                          setDpPaymentMethod(e.target.value as Exclude<PaymentMethod, 'credit'>)
                        }
                        className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      >
                        <option value="cash">Tunai</option>
                        <option value="transfer">Transfer Bank</option>
                        <option value="qris">QRIS</option>
                        <option value="card">Kartu</option>
                      </select>
                    </div>
                  )}
                  <div className="flex items-center justify-between border-t border-amber-200/80 pt-2 text-xs dark:border-amber-900/50">
                    <span className="font-medium text-zinc-700 dark:text-zinc-300">
                      Sisa Piutang Tercatat
                    </span>
                    <span className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                      {formatRupiah(creditRemainingPreview)}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 block">
                  Catatan (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={txNotes}
                  onChange={(e) => setTxNotes(e.target.value)}
                  placeholder="Catatan pengiriman atau pesanan"
                  className="w-full px-3.5 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-brand-600"
                />
              </div>

              {checkoutError && (
                <div className="p-3 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl">
                  {checkoutError}
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end gap-2.5 bg-zinc-50 dark:bg-zinc-900/50">
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                disabled={submitting}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting || isPaymentInsufficient}
                onClick={handleConfirmCheckout}
                className="px-5 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-xl disabled:opacity-50"
              >
                {submitting ? 'Memproses...' : 'Bayar & Cetak Nota'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Register Member Modal */}
      {quickMemberOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleQuickMemberSave}
            className="bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-sm overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                Daftar Member Cepat
              </h3>
              <button
                type="button"
                onClick={() => setQuickMemberOpen(false)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Nama Pelanggan *
                </label>
                <input
                  required
                  autoFocus
                  value={quickMemberName}
                  onChange={(e) => setQuickMemberName(e.target.value)}
                  placeholder="Nama lengkap pelanggan / instansi"
                  className="w-full px-3.5 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-brand-600"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  No. HP / WhatsApp
                </label>
                <input
                  value={quickMemberPhone}
                  onChange={(e) => setQuickMemberPhone(e.target.value)}
                  placeholder="0812-xxxx-xxxx"
                  className="w-full px-3.5 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-brand-600"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickMemberOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingMember}
                className="px-4 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-xl disabled:opacity-50"
              >
                {savingMember ? 'Menyimpan...' : 'Simpan & Pilih'}
              </button>
            </div>
          </form>
        </div>
      )}

      {completedReceipt && (
        <ReceiptModal
          store={store}
          transaction={completedReceipt.transaction}
          upgradedTier={completedReceipt.upgradedTier}
          pointsEarned={completedReceipt.pointsEarned}
          onClose={() => setCompletedReceipt(null)}
        />
      )}
    </div>
  );
};
