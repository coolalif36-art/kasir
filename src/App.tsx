import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bluetooth,
  BookOpen,
  Boxes,
  Building2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Database,
  FolderTree,
  Gift,
  GraduationCap,
  Landmark,
  Lock,
  LogOut,
  Menu,
  Moon,
  PackagePlus,
  Printer,
  ReceiptText,
  RefreshCw,
  Ruler,
  ShieldCheck,
  ShoppingCart,
  Store,
  Sun,
  Tag,
  TrendingUp,
  Truck,
  Users,
  X,
} from 'lucide-react';
import {
  BootstrapPayload,
  BranchRecord,
  PermissionKey,
  ROLE_LABELS,
  getProductBranchStock,
} from './types/pos';
import {
  fetchWorkspaceState,
  getActiveAuthMode,
  getCachedStoreName,
  loginWithSupabaseToken,
  restoreSavedSession,
  seedDemoStore,
  setSessionToken,
  setSessionTokenProvider,
  syncBrowserStoreTitle,
} from './lib/apiClient';
import { getSupabaseClient } from './lib/supabase';
import {
  BluetoothPrinterState,
  subscribeBluetoothPrinter,
} from './lib/bluetoothPrinter';
import { ACCENT_OPTIONS, useAppTheme } from './lib/theme';
import { LoginScreen } from './components/LoginScreen';
import { PosTerminalView } from './components/PosTerminalView';
import { InventoryView } from './components/InventoryView';
import { CategoriesView } from './components/CategoriesView';
import { UnitsView } from './components/UnitsView';
import { DistributorsView } from './components/DistributorsView';
import { MembersView } from './components/MembersView';
import { BranchesView } from './components/BranchesView';
import { PurchasesView } from './components/PurchasesView';
import { StockOpnameView } from './components/StockOpnameView';
import { ReportsView } from './components/ReportsView';
import { ReceiptSettingsView } from './components/ReceiptSettingsView';
import { SettingsView } from './components/SettingsView';
import { LabelPrintView } from './components/LabelPrintView';
import { SalesDataView } from './components/SalesDataView';
import { CashierShiftView } from './components/CashierShiftView';
import { ReceivablesView } from './components/ReceivablesView';
import { ReturnsView } from './components/ReturnsView';
import { BundlesView } from './components/BundlesView';
import { SiplahView } from './components/SiplahView';
import { ConsignmentView } from './components/ConsignmentView';
import { ConsignmentReportView } from './components/ConsignmentReportView';
import { ProfitReportView } from './components/ProfitReportView';
import { PdfPreviewModal } from './components/PdfPreviewModal';

type NavTabId =
  | 'pos'
  | 'shifts'
  | 'sales_data'
  | 'siplah'
  | 'consignments'
  | 'consignment_reports'
  | 'receivables'
  | 'returns'
  | 'bundles'
  | 'master_products'
  | 'master_categories'
  | 'master_units'
  | 'master_distributors'
  | 'master_members'
  | 'master_branches'
  | 'purchases'
  | 'stock_opname'
  | 'labels'
  | 'profit_reports'
  | 'reports'
  | 'receipt'
  | 'backup'
  | 'settings';

interface NavItem {
  id: NavTabId;
  label: string;
  group?: string;
  icon: React.ComponentType<{ className?: string }>;
  visible: boolean;
}

const MASTER_TAB_IDS: NavTabId[] = [
  'master_products',
  'master_categories',
  'master_units',
  'master_distributors',
  'master_members',
  'master_branches',
];

export default function App() {
  const { mode, toggleMode, accent, setAccent } = useAppTheme();
  const [workspace, setWorkspace] = useState<BootstrapPayload | null>(null);
  const [activeTab, setActiveTab] = useState<NavTabId>(() => {
    try {
      const saved = window.sessionStorage.getItem('pos_active_tab') as NavTabId | null;
      return saved || 'pos';
    } catch {
      return 'pos';
    }
  });
  const [shiftAction, setShiftAction] = useState<'none' | 'close' | 'expense'>('none');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [masterOpen, setMasterOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [authRestoring, setAuthRestoring] = useState(true);
  const [btState, setBtState] = useState<BluetoothPrinterState>({
    connected: false,
    deviceName: '',
    supported: false,
  });

  useEffect(() => subscribeBluetoothPrinter(setBtState), []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem('pos_active_tab', activeTab);
    } catch {
      // Ignore storage errors
    }
  }, [activeTab]);

  useEffect(() => {
    if (workspace?.store?.name) {
      syncBrowserStoreTitle(workspace.store.name, workspace.store.tagline);
    }
  }, [workspace?.store?.name, workspace?.store?.tagline]);

  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | null = null;

    (async () => {
      try {
        // 1. Restore saved username/password RPC or local session first
        const restored = await restoreSavedSession();
        if (restored && active) {
          setWorkspace(restored);
        }

        const supabase = await getSupabaseClient();
        if (!active) return;
        if (!supabase) {
          setAuthRestoring(false);
          return;
        }

        // 2. Fallback to Supabase Auth session if no RPC/local session was restored
        if (!restored) {
          const { data: sessionData } = await supabase.auth.getSession();
          const initialToken = sessionData.session?.access_token;
          if (initialToken && active) {
            setSessionTokenProvider(async () => {
              const { data } = await supabase.auth.getSession();
              return data.session?.access_token ?? null;
            });
            try {
              const res = await loginWithSupabaseToken(initialToken);
              if (active) {
                setWorkspace(res.data);
              }
            } catch {
              // Let LoginScreen handle manual login if auto-restore fails
            }
          }
        }

        const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
          if (!active) return;
          if (event === 'SIGNED_OUT') {
            if (getActiveAuthMode() === 'supabase') {
              setSessionTokenProvider(null);
              setSessionToken(null);
            }
          } else if (session?.access_token && getActiveAuthMode() === 'supabase') {
            setSessionToken(session.access_token);
          }
        });
        subscription = listener.subscription;
      } catch {
        // Fallback silently to LoginScreen
      } finally {
        if (active) setAuthRestoring(false);
      }
    })();

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  const hasPerm = useCallback(
    (key: PermissionKey): boolean => {
      if (!workspace) return false;
      if (workspace.user.role === 'owner') return true;
      return Boolean(workspace.store.permissions[workspace.user.role]?.[key]);
    },
    [workspace]
  );

  const masterItems: NavItem[] = useMemo(() => {
    if (!workspace) return [];
    return [
      {
        id: 'master_products',
        label: 'Data Barang',
        group: 'Master Data',
        icon: Boxes,
        visible: hasPerm('inventory_view'),
      },
      {
        id: 'master_categories',
        label: 'Data Kategori',
        group: 'Master Data',
        icon: FolderTree,
        visible: hasPerm('inventory_view'),
      },
      {
        id: 'master_units',
        label: 'Data Satuan',
        group: 'Master Data',
        icon: Ruler,
        visible: hasPerm('inventory_view'),
      },
      {
        id: 'master_distributors',
        label: 'Data Distributor',
        group: 'Master Data',
        icon: Truck,
        visible: hasPerm('distributors_manage') || hasPerm('inventory_view'),
      },
      {
        id: 'master_members',
        label: 'Data Pelanggan / Member',
        group: 'Master Data',
        icon: Users,
        visible: hasPerm('members_manage'),
      },
      {
        id: 'master_branches',
        label: 'Data Cabang',
        group: 'Master Data',
        icon: Building2,
        visible: hasPerm('branches_manage') || hasPerm('inventory_view'),
      },
    ];
  }, [workspace, hasPerm]);

  const operationItems: NavItem[] = useMemo(() => {
    if (!workspace) return [];
    return [
      {
        id: 'purchases',
        label: 'Pembelian',
        icon: PackagePlus,
        visible: hasPerm('stock_adjust') || hasPerm('distributors_manage'),
      },
      {
        id: 'stock_opname',
        label: 'Stok Opname',
        icon: ClipboardCheck,
        visible: hasPerm('stock_adjust') || hasPerm('inventory_view'),
      },
      {
        id: 'labels',
        label: 'Cetak Label',
        icon: Tag,
        visible: hasPerm('inventory_view'),
      },
      {
        id: 'pos',
        label: 'Terminal Kasir',
        icon: ShoppingCart,
        visible: hasPerm('pos_checkout'),
      },
      {
        id: 'shifts',
        label: 'Shift & Tutup Kasir',
        icon: Clock,
        visible: hasPerm('pos_checkout'),
      },
      {
        id: 'sales_data',
        label: 'Penjualan',
        icon: ReceiptText,
        visible: hasPerm('pos_checkout') || hasPerm('reports_view'),
      },
      {
        id: 'siplah',
        label: 'SIPLah Sekolah',
        icon: GraduationCap,
        visible: hasPerm('pos_checkout') || hasPerm('receivables_manage') || hasPerm('reports_view'),
      },
      {
        id: 'consignments',
        label: 'Konsinyasi / Titip Jual',
        icon: Store,
        visible:
          hasPerm('pos_checkout') ||
          hasPerm('stock_adjust') ||
          hasPerm('receivables_manage') ||
          hasPerm('reports_view'),
      },
      {
        id: 'consignment_reports',
        label: 'Laporan Konsinyasi',
        icon: BarChart3,
        visible:
          hasPerm('reports_view') ||
          hasPerm('pos_checkout') ||
          hasPerm('stock_adjust') ||
          hasPerm('receivables_manage'),
      },
      {
        id: 'receivables',
        label: 'Piutang B2B',
        icon: Landmark,
        visible: hasPerm('receivables_manage') || hasPerm('reports_view'),
      },
      {
        id: 'returns',
        label: 'Retur & Tukar',
        icon: ArrowLeftRight,
        visible: hasPerm('returns_manage') || hasPerm('stock_adjust'),
      },
      {
        id: 'bundles',
        label: 'Paket Bundling',
        icon: Gift,
        visible: hasPerm('bundles_manage') || hasPerm('inventory_view'),
      },
      {
        id: 'profit_reports',
        label: 'Laporan Keuntungan',
        icon: TrendingUp,
        visible: hasPerm('reports_profit'),
      },
      {
        id: 'reports',
        label: 'Laporan PDF',
        icon: BarChart3,
        visible: hasPerm('reports_view'),
      },
      {
        id: 'receipt',
        label: 'Nota & Printer',
        icon: Printer,
        visible: hasPerm('receipt_settings'),
      },
      {
        id: 'backup',
        label: 'Backup & Restore',
        icon: Database,
        visible: hasPerm('audit_backup'),
      },
      {
        id: 'settings',
        label: 'Pengguna & Akses',
        icon: ShieldCheck,
        visible: hasPerm('users_manage') || hasPerm('audit_backup'),
      },
    ];
  }, [workspace, hasPerm]);

  const visibleMasterItems = useMemo(
    () => masterItems.filter((i) => i.visible),
    [masterItems]
  );

  const visibleOperationItems = useMemo(
    () => operationItems.filter((i) => i.visible),
    [operationItems]
  );

  const allVisibleNav = useMemo(
    () => [...visibleOperationItems, ...visibleMasterItems],
    [visibleOperationItems, visibleMasterItems]
  );

  useEffect(() => {
    if (!workspace || allVisibleNav.length === 0) return;
    if (!allVisibleNav.some((item) => item.id === activeTab)) {
      const preferPos = allVisibleNav.find((i) => i.id === 'pos');
      setActiveTab(preferPos ? preferPos.id : allVisibleNav[0].id);
    }
  }, [workspace, allVisibleNav, activeTab]);

  useEffect(() => {
    if (MASTER_TAB_IDS.includes(activeTab)) {
      setMasterOpen(true);
    }
  }, [activeTab]);

  const refreshState = useCallback(async () => {
    setSyncing(true);
    try {
      const next = await fetchWorkspaceState();
      setWorkspace(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isAuthInvalid =
        msg.includes('berakhir') ||
        msg.includes('tidak ditemukan') ||
        msg.includes('tidak aktif') ||
        msg.includes('sesi login');
      if (isAuthInvalid) {
        setSessionToken(null);
        setWorkspace(null);
      }
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    if (!workspace) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchWorkspaceState()
          .then((next) => setWorkspace(next))
          .catch(() => {
            // Retain view on transient poll error
          });
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [workspace]);

  const handleSeedDemo = useCallback(async () => {
    const next = await seedDemoStore();
    setWorkspace(next);
  }, []);

  const handleLogout = () => {
    getSupabaseClient()
      .then((sb) => sb?.auth.signOut())
      .catch(() => {});
    setSessionTokenProvider(null);
    setSessionToken(null);
    setWorkspace(null);
    setSelectedBranchId('');
    setMobileNavOpen(false);
  };

  if (authRestoring && !workspace) {
    const cachedName = getCachedStoreName();
    return (
      <div className="min-h-screen bg-[#F5F6F8] dark:bg-[#0B0E14] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-zinc-600 dark:text-zinc-300">
          <BookOpen className="w-8 h-8 text-brand-700 dark:text-brand-500 animate-pulse" />
          <p className="text-sm font-medium">
            {cachedName ? `Memuat ${cachedName}...` : 'Memuat ruang kerja...'}
          </p>
        </div>
      </div>
    );
  }

  if (!workspace) {
    return (
      <LoginScreen
        mode={mode}
        onToggleMode={toggleMode}
        onAuthenticated={(payload) => {
          setWorkspace(payload);
        }}
      />
    );
  }

  const allBranches = workspace.branches || [];
  const activeBranches = allBranches.filter((b) => b.active);
  const isBranchLocked =
    workspace.user.role !== 'owner' && Boolean(workspace.user.branchId);
  const fallbackBranch: BranchRecord =
    activeBranches.find((b) => b.isMain) ||
    activeBranches[0] ||
    allBranches[0] || {
      id: 'br_pusat',
      code: 'PST',
      name: 'Toko Pusat',
      address: workspace.store.address,
      phone: workspace.store.phone,
      notes: '',
      isMain: true,
      active: true,
      createdAt: workspace.store.updatedAt,
      updatedAt: workspace.store.updatedAt,
    };

  const activeBranch: BranchRecord = isBranchLocked
    ? allBranches.find((b) => b.id === workspace.user.branchId) || fallbackBranch
    : activeBranches.find((b) => b.id === selectedBranchId) || fallbackBranch;

  const lowStockCount = workspace.products.filter(
    (p) => p.active && getProductBranchStock(p, activeBranch.id) <= p.minStock
  ).length;
  const unpaidPurchaseCount = workspace.purchases.filter(
    (po) => po.paymentStatus === 'unpaid'
  ).length;

  const openConsignmentCount = (workspace.consignments || []).filter(
    (c) => c.status === 'active' || c.status === 'partial'
  ).length;

  const activeNavMeta = allVisibleNav.find((item) => item.id === activeTab);
  const isMasterActive = MASTER_TAB_IDS.includes(activeTab);

  const posItem = visibleOperationItems.find((i) => i.id === 'pos');
  const salesItem = visibleOperationItems.find((i) => i.id === 'sales_data');
  const siplahItem = visibleOperationItems.find((i) => i.id === 'siplah');
  const consignmentItem = visibleOperationItems.find((i) => i.id === 'consignments');
  const purchaseItem = visibleOperationItems.find((i) => i.id === 'purchases');
  const opnameItem = visibleOperationItems.find((i) => i.id === 'stock_opname');
  const labelItem = visibleOperationItems.find((i) => i.id === 'labels');
  const bottomItems = visibleOperationItems.filter(
    (i) =>
      i.id !== 'pos' &&
      i.id !== 'sales_data' &&
      i.id !== 'siplah' &&
      i.id !== 'consignments' &&
      i.id !== 'purchases' &&
      i.id !== 'stock_opname' &&
      i.id !== 'labels'
  );

  const selectTab = (id: NavTabId) => {
    setActiveTab(id);
    setMobileNavOpen(false);
  };

  const userInitials = workspace.user.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  const renderNavButton = (item: NavItem, badgeCount?: number) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => selectTab(item.id)}
        className={`group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13.5px] font-medium transition-all duration-150 ${
          isActive
            ? 'bg-brand-600 text-white shadow-sm'
            : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
        }`}
      >
        <span className="flex items-center gap-2.5 whitespace-nowrap">
          <Icon
            className={`h-4 w-4 transition-colors ${
              isActive ? 'text-white' : 'text-zinc-500 group-hover:text-zinc-300'
            }`}
          />
          {item.label}
        </span>
        {badgeCount !== undefined && badgeCount > 0 && (
          <span
            className={`font-mono text-xs font-semibold tabular-nums ${
              isActive ? 'text-white/90' : 'text-amber-400'
            }`}
          >
            {badgeCount}
          </span>
        )}
      </button>
    );
  };

  const renderSidebarNav = () => (
    <nav className="flex-1 space-y-1.5 overflow-y-auto px-3 py-4">
      {(posItem || salesItem || siplahItem || consignmentItem) && (
        <div className="space-y-1 pb-2">
          {posItem && renderNavButton(posItem)}
          {salesItem && renderNavButton(salesItem)}
          {siplahItem && renderNavButton(siplahItem)}
          {consignmentItem && renderNavButton(consignmentItem, openConsignmentCount)}
        </div>
      )}

      {(visibleMasterItems.length > 0 || purchaseItem || opnameItem || labelItem) && (
        <div className="space-y-1 border-t border-white/[0.07] pt-3">
          <div className="px-3 pb-1 text-[11px] font-medium text-zinc-500">
            Inventaris &amp; Alur Stok
          </div>

          {visibleMasterItems.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setMasterOpen((prev) => !prev)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13.5px] font-medium transition-colors duration-150 ${
                  isMasterActive
                    ? 'bg-white/[0.08] text-white'
                    : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Database
                    className={`h-4 w-4 ${
                      isMasterActive ? 'text-brand-500' : 'text-zinc-500'
                    }`}
                  />
                  Master Data
                </span>
                {masterOpen ? (
                  <ChevronDown className="h-4 w-4 text-zinc-500" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-zinc-500" />
                )}
              </button>

              {masterOpen && (
                <div className="mt-1 ml-5 space-y-0.5 border-l border-white/[0.08] pl-3">
                  {visibleMasterItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectTab(item.id)}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 ${
                          isActive
                            ? 'bg-brand-600 text-white'
                            : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                        }`}
                      >
                        <span className="flex items-center gap-2 whitespace-nowrap truncate">
                          <Icon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActive ? 'text-white' : 'text-zinc-500'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.id === 'master_products' && lowStockCount > 0 && (
                          <span
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              isActive ? 'text-white/90' : 'text-amber-400'
                            }`}
                          >
                            {lowStockCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {purchaseItem && renderNavButton(purchaseItem, unpaidPurchaseCount)}
          {opnameItem && renderNavButton(opnameItem)}
          {labelItem && renderNavButton(labelItem)}
        </div>
      )}

      {bottomItems.length > 0 && (
        <div className="space-y-1 border-t border-white/[0.07] pt-3">
          <div className="px-3 pb-1 text-[11px] font-medium text-zinc-500">
            Laporan &amp; Sistem
          </div>
          {bottomItems.map((item) => renderNavButton(item))}
        </div>
      )}
    </nav>
  );

  const renderSidebarFooter = () => (
    <div className="border-t border-white/[0.08] p-3.5 space-y-3">
      {/* Accent & Theme Selector */}
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[11px] font-medium text-zinc-500">Warna Tema</span>
        <div className="flex items-center gap-1.5">
          {ACCENT_OPTIONS.map((opt) => {
            const active = accent === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                title={`Tema ${opt.label}`}
                aria-label={`Pilih tema ${opt.label}`}
                onClick={() => setAccent(opt.id)}
                className={`h-4 w-4 rounded-full transition-transform duration-150 ${
                  active
                    ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#10141C]'
                    : 'opacity-70 hover:opacity-100 hover:scale-105'
                }`}
                style={{ backgroundColor: opt.swatch }}
              />
            );
          })}
        </div>
      </div>

      {/* Account Row */}
      <div className="flex items-center justify-between gap-2.5 rounded-xl bg-white/[0.04] px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600/20 font-mono text-xs font-semibold text-brand-500">
            {userInitials || 'KN'}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-zinc-100">
              {workspace.user.displayName}
            </div>
            <div className="truncate text-[11px] text-zinc-400">
              {ROLE_LABELS[workspace.user.role]}
              {isBranchLocked ? ` · ${activeBranch.code}` : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          title="Keluar Akun"
          aria-label="Keluar Akun"
          className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F6F8] text-zinc-900 dark:bg-[#0B0E14] dark:text-zinc-100">
      {/* Desktop Dark Graphite Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-800/80 bg-[#10141C] text-zinc-200 dark:bg-[#080B10] lg:flex">
        <div className="flex h-14 items-center gap-3 border-b border-white/[0.08] px-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white">
            <BookOpen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-white font-[var(--font-display)]">
              {workspace.store.name}
            </div>
            {(workspace.store.tagline ?? 'Toko Buku & ATK').trim() && (
              <div className="truncate text-[11px] text-zinc-400">
                {(workspace.store.tagline ?? 'Toko Buku & ATK').trim()}
              </div>
            )}
          </div>
        </div>

        {renderSidebarNav()}
        {renderSidebarFooter()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative flex w-72 max-w-[84vw] flex-col bg-[#10141C] text-zinc-200">
            <div className="flex h-14 items-center justify-between border-b border-white/[0.08] px-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white">
                  <BookOpen className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white font-[var(--font-display)]">
                    {workspace.store.name}
                  </div>
                  {(workspace.store.tagline ?? 'Toko Buku & ATK').trim() && (
                    <div className="truncate text-[11px] text-zinc-400">
                      {(workspace.store.tagline ?? 'Toko Buku & ATK').trim()}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {renderSidebarNav()}
            {renderSidebarFooter()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sleek Frosted Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-zinc-200/80 bg-white/85 px-4 backdrop-blur-md dark:border-zinc-800/80 dark:bg-[#0E121A]/85 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-zinc-200 p-1.5 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800 lg:hidden"
              aria-label="Buka menu navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              {activeNavMeta?.group && (
                <>
                  <span className="hidden text-zinc-500 dark:text-zinc-400 sm:inline whitespace-nowrap">
                    {activeNavMeta.group}
                  </span>
                  <span className="hidden text-zinc-300 dark:text-zinc-700 sm:inline">/</span>
                </>
              )}
              <span className="truncate font-semibold text-zinc-900 dark:text-zinc-100 font-[var(--font-display)]">
                {activeNavMeta?.label || workspace.store.name}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Active Branch Switcher */}
            {isBranchLocked ? (
              <div
                title={`Akun terkunci di ${activeBranch.name}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 whitespace-nowrap"
              >
                <Building2 className="h-3.5 w-3.5 text-brand-700 dark:text-brand-500" />
                <span className="max-w-[120px] sm:max-w-[170px] truncate">{activeBranch.name}</span>
                <Lock className="h-3 w-3 text-zinc-400" />
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-brand-700 dark:text-brand-500" />
                <select
                  aria-label="Pilih cabang aktif"
                  value={activeBranch.id}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="max-w-[120px] sm:max-w-[180px] truncate bg-transparent text-xs font-semibold text-zinc-800 dark:text-zinc-100 focus:outline-none cursor-pointer"
                >
                  {activeBranches.map((b) => (
                    <option
                      key={b.id}
                      value={b.id}
                      className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    >
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {btState.connected && (
              <button
                type="button"
                onClick={() => {
                  if (hasPerm('receipt_settings')) setActiveTab('receipt');
                }}
                className="hidden items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-brand-700 dark:text-brand-500 whitespace-nowrap sm:inline-flex"
              >
                <Bluetooth className="h-3.5 w-3.5" />
                <span>{btState.deviceName || 'Printer Terhubung'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleMode}
              title={mode === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
              aria-label={mode === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {mode === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={refreshState}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 whitespace-nowrap transition-colors hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sinkronkan</span>
            </button>
          </div>
        </header>

        {/* Page Container */}
        <main className="flex-1 p-4 lg:p-6">
          {allVisibleNav.length === 0 ? (
            <div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900">
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Belum Ada Modul yang Diaktifkan
              </h2>
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                Level akun Anda ({ROLE_LABELS[workspace.user.role]}) saat ini tidak memiliki izin modul aktif. Hubungi Pemilik Toko untuk membuka hak akses.
              </p>
            </div>
          ) : (
            <>
              {activeTab === 'pos' && hasPerm('pos_checkout') && (
                <PosTerminalView
                  store={workspace.store}
                  activeBranch={activeBranch}
                  products={workspace.products}
                  members={workspace.members}
                  bundles={workspace.bundles || []}
                  activeShift={
                    (workspace.shifts || []).find(
                      (s) =>
                        s.status === 'open' &&
                        s.cashierId === workspace.user.id &&
                        s.branchId === activeBranch.id
                    ) || null
                  }
                  canDiscount={hasPerm('pos_discount')}
                  canManageMembers={hasPerm('members_manage')}
                  canSeedDemo={hasPerm('users_manage') || hasPerm('inventory_manage')}
                  onNavigateShift={(action = 'none') => {
                    setShiftAction(action);
                    setActiveTab('shifts');
                  }}
                  onRefreshState={refreshState}
                  onSeedDemo={handleSeedDemo}
                />
              )}

              {activeTab === 'shifts' && hasPerm('pos_checkout') && (
                <CashierShiftView
                  store={workspace.store}
                  currentUser={workspace.user}
                  branches={allBranches}
                  activeBranch={activeBranch}
                  isBranchLocked={isBranchLocked}
                  shifts={workspace.shifts || []}
                  transactions={workspace.transactions}
                  cashMovements={workspace.cashMovements || []}
                  initialAction={shiftAction}
                  onClearInitialAction={() => setShiftAction('none')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'master_products' && hasPerm('inventory_view') && (
                <InventoryView
                  store={workspace.store}
                  branches={allBranches}
                  activeBranch={activeBranch}
                  isBranchLocked={isBranchLocked}
                  operatorName={workspace.user.displayName}
                  categories={workspace.categories}
                  units={workspace.units}
                  products={workspace.products}
                  distributors={workspace.distributors}
                  stockLogs={workspace.stockLogs}
                  canManage={hasPerm('inventory_manage')}
                  canSeeCost={hasPerm('inventory_cost')}
                  canAdjustStock={hasPerm('stock_adjust')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'master_categories' && hasPerm('inventory_view') && (
                <CategoriesView
                  categories={workspace.categories}
                  products={workspace.products}
                  canManage={hasPerm('inventory_manage')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'master_units' && hasPerm('inventory_view') && (
                <UnitsView
                  units={workspace.units}
                  products={workspace.products}
                  canManage={hasPerm('inventory_manage')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'master_distributors' &&
                (hasPerm('distributors_manage') || hasPerm('inventory_view')) && (
                  <DistributorsView
                    store={workspace.store}
                    operatorName={workspace.user.displayName}
                    distributors={workspace.distributors}
                    purchases={workspace.purchases}
                    products={workspace.products}
                    canManage={hasPerm('distributors_manage')}
                    canAdjustStock={hasPerm('stock_adjust')}
                    canSeeCost={hasPerm('inventory_cost')}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'master_members' && hasPerm('members_manage') && (
                <MembersView
                  store={workspace.store}
                  operatorName={workspace.user.displayName}
                  members={workspace.members}
                  canManage={hasPerm('members_manage')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'master_branches' &&
                (hasPerm('branches_manage') || hasPerm('inventory_view')) && (
                  <BranchesView
                    branches={allBranches}
                    products={workspace.products}
                    transactions={workspace.transactions}
                    users={workspace.users}
                    activeBranchId={activeBranch.id}
                    isBranchLocked={isBranchLocked}
                    canManage={hasPerm('branches_manage')}
                    canTransferStock={hasPerm('stock_adjust')}
                    onSelectBranch={(bid) => {
                      setSelectedBranchId(bid);
                      if (hasPerm('pos_checkout')) setActiveTab('pos');
                    }}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'purchases' &&
                (hasPerm('stock_adjust') || hasPerm('distributors_manage')) && (
                  <PurchasesView
                    store={workspace.store}
                    branches={allBranches}
                    activeBranch={activeBranch}
                    operatorName={workspace.user.displayName}
                    distributors={workspace.distributors}
                    products={workspace.products}
                    purchases={workspace.purchases}
                    canAdjustStock={hasPerm('stock_adjust')}
                    canSeeCost={hasPerm('inventory_cost')}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'stock_opname' &&
                (hasPerm('stock_adjust') || hasPerm('inventory_view')) && (
                  <StockOpnameView
                    store={workspace.store}
                    branches={allBranches}
                    activeBranch={activeBranch}
                    operatorName={workspace.user.displayName}
                    categories={workspace.categories}
                    distributors={workspace.distributors}
                    products={workspace.products}
                    stockOpnames={workspace.stockOpnames}
                    stockLogs={workspace.stockLogs}
                    canAdjustStock={hasPerm('stock_adjust')}
                    canSeeCost={hasPerm('inventory_cost')}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'sales_data' && (hasPerm('pos_checkout') || hasPerm('reports_view')) && (
                <SalesDataView
                  store={workspace.store}
                  branches={allBranches}
                  activeBranch={activeBranch}
                  isBranchLocked={isBranchLocked}
                  operatorName={workspace.user.displayName}
                  users={workspace.users}
                  products={workspace.products}
                  members={workspace.members}
                  transactions={workspace.transactions}
                  canViewProfit={hasPerm('reports_profit')}
                  canEdit={hasPerm('transactions_edit')}
                  canVoid={hasPerm('transactions_void')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'siplah' &&
                (hasPerm('pos_checkout') ||
                  hasPerm('receivables_manage') ||
                  hasPerm('reports_view')) && (
                  <SiplahView
                    store={workspace.store}
                    branches={allBranches}
                    activeBranch={activeBranch}
                    isBranchLocked={isBranchLocked}
                    operatorName={workspace.user.displayName}
                    products={workspace.products}
                    members={workspace.members}
                    siplahOrders={workspace.siplahOrders || []}
                    canManage={hasPerm('pos_checkout') || hasPerm('receivables_manage')}
                    canDelete={hasPerm('transactions_void') || hasPerm('receivables_manage')}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'consignments' &&
                (hasPerm('pos_checkout') ||
                  hasPerm('stock_adjust') ||
                  hasPerm('receivables_manage') ||
                  hasPerm('reports_view')) && (
                  <ConsignmentView
                    store={workspace.store}
                    branches={allBranches}
                    activeBranch={activeBranch}
                    isBranchLocked={isBranchLocked}
                    operatorName={workspace.user.displayName}
                    products={workspace.products}
                    members={workspace.members}
                    consignments={workspace.consignments || []}
                    canManage={
                      hasPerm('pos_checkout') ||
                      hasPerm('stock_adjust') ||
                      hasPerm('receivables_manage')
                    }
                    canDelete={hasPerm('transactions_void') || hasPerm('stock_adjust')}
                    onRefreshState={refreshState}
                    onOpenReport={() => setActiveTab('consignment_reports')}
                  />
                )}

              {activeTab === 'consignment_reports' &&
                (hasPerm('reports_view') ||
                  hasPerm('pos_checkout') ||
                  hasPerm('stock_adjust') ||
                  hasPerm('receivables_manage')) && (
                  <ConsignmentReportView
                    store={workspace.store}
                    branches={allBranches}
                    activeBranch={activeBranch}
                    isBranchLocked={isBranchLocked}
                    products={workspace.products}
                    consignments={workspace.consignments || []}
                    canViewProfit={hasPerm('reports_profit')}
                    onOpenConsignments={() => setActiveTab('consignments')}
                  />
                )}

              {activeTab === 'receivables' &&
                (hasPerm('receivables_manage') || hasPerm('reports_view')) && (
                  <ReceivablesView
                    store={workspace.store}
                    branches={allBranches}
                    activeBranch={activeBranch}
                    isBranchLocked={isBranchLocked}
                    operatorName={workspace.user.displayName}
                    transactions={workspace.transactions}
                    canManage={hasPerm('receivables_manage')}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'returns' &&
                (hasPerm('returns_manage') || hasPerm('stock_adjust')) && (
                  <ReturnsView
                    activeBranch={activeBranch}
                    products={workspace.products}
                    distributors={workspace.distributors}
                    transactions={workspace.transactions}
                    salesReturns={workspace.salesReturns || []}
                    distributorReturns={workspace.distributorReturns || []}
                    canManageReturns={hasPerm('returns_manage')}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'bundles' &&
                (hasPerm('bundles_manage') || hasPerm('inventory_view')) && (
                  <BundlesView
                    products={workspace.products}
                    bundles={workspace.bundles || []}
                    canManage={hasPerm('bundles_manage')}
                    onRefreshState={refreshState}
                  />
                )}

              {activeTab === 'labels' && hasPerm('inventory_view') && (
                <LabelPrintView
                  store={workspace.store}
                  activeBranch={activeBranch}
                  categories={workspace.categories}
                  products={workspace.products}
                  canEditTemplates={hasPerm('inventory_manage') || hasPerm('receipt_settings')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'profit_reports' && hasPerm('reports_profit') && (
                <ProfitReportView
                  store={workspace.store}
                  branches={allBranches}
                  activeBranch={activeBranch}
                  isBranchLocked={isBranchLocked}
                  operatorName={workspace.user.displayName}
                  categories={workspace.categories}
                  products={workspace.products}
                  transactions={workspace.transactions}
                  consignments={workspace.consignments || []}
                  siplahOrders={workspace.siplahOrders || []}
                  salesReturns={workspace.salesReturns || []}
                  cashMovements={workspace.cashMovements || []}
                />
              )}

              {activeTab === 'reports' && hasPerm('reports_view') && (
                <ReportsView
                  store={workspace.store}
                  branches={allBranches}
                  activeBranch={activeBranch}
                  isBranchLocked={isBranchLocked}
                  operatorName={workspace.user.displayName}
                  categories={workspace.categories}
                  transactions={workspace.transactions}
                  products={workspace.products}
                  stockLogs={workspace.stockLogs}
                  members={workspace.members}
                  distributors={workspace.distributors}
                  purchases={workspace.purchases}
                  canViewProfit={hasPerm('reports_profit')}
                  canSeeCost={hasPerm('inventory_cost')}
                  canVoid={hasPerm('transactions_void')}
                  onRefreshState={refreshState}
                />
              )}

              {activeTab === 'receipt' && hasPerm('receipt_settings') && (
                <ReceiptSettingsView
                  store={workspace.store}
                  canEdit={hasPerm('receipt_settings')}
                  onRefreshState={refreshState}
                />
              )}

              {(activeTab === 'settings' || activeTab === 'backup') &&
                (hasPerm('users_manage') || hasPerm('audit_backup')) && (
                <SettingsView
                  currentUser={workspace.user}
                  store={workspace.store}
                  users={workspace.users}
                  branches={allBranches}
                  auditLogs={workspace.auditLogs || []}
                  canManageUsers={hasPerm('users_manage')}
                  canAuditBackup={hasPerm('audit_backup')}
                  initialTab={
                    activeTab === 'backup'
                      ? 'backup'
                      : hasPerm('users_manage')
                        ? 'users'
                        : 'audit'
                  }
                  summaryCounts={{
                    products: workspace.products.length,
                    transactions: workspace.transactions.length,
                    members: workspace.members.length,
                    branches: allBranches.length,
                    bundles: (workspace.bundles || []).length,
                    siplahOrders: (workspace.siplahOrders || []).length,
                    consignments: (workspace.consignments || []).length,
                    purchases: (workspace.purchases || []).length,
                    distributors: workspace.distributors.length,
                    stockLogs: workspace.stockLogs.length,
                  }}
                  onRefreshState={refreshState}
                  onSeedDemo={handleSeedDemo}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Global Google Drive-style PDF Preview & Print Modal */}
      <PdfPreviewModal />
    </div>
  );
}
