import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  Database,
  Download,
  Edit3,
  History,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  Store,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AUDIT_MODULE_LABELS,
  AuditLogRecord,
  AuditModule,
  AuthUser,
  BranchRecord,
  PERMISSION_DEFINITIONS,
  PermissionKey,
  ROLE_LABELS,
  RolePermissionsMap,
  StoreConfig,
  UserRole,
} from '../types/pos';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import {
  CloudStorageFileItem,
  createLocalRecoveryPointApi,
  deleteUserAccountApi,
  downloadBackupApi,
  listStorageFilesApi,
  restoreBackupApi,
  restoreCloudBackupApi,
  saveUserAccountApi,
  updateRolePermissionsApi,
  updateStoreSettingsApi,
  uploadStorageFileApi,
} from '../lib/apiClient';
import {
  SafetySnapshotCounts,
  SafetySnapshotRecord,
  deleteSafetySnapshot,
  extractBackupCounts,
  listSafetySnapshots,
} from '../lib/autoBackupStore';

interface SettingsViewProps {
  currentUser: AuthUser;
  store: StoreConfig;
  users: AuthUser[];
  branches: BranchRecord[];
  auditLogs: AuditLogRecord[];
  canManageUsers: boolean;
  canAuditBackup: boolean;
  initialTab?: 'users' | 'permissions' | 'store' | 'audit' | 'backup';
  summaryCounts: SafetySnapshotCounts;
  onRefreshState: () => Promise<void>;
  onSeedDemo: () => Promise<void>;
}

function makeBackupFileName(storeName: string, suffix = ''): string {
  const slug =
    (storeName || 'toko')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'toko';
  const stamp = new Date().toISOString().slice(0, 10);
  return `backup-${slug}-${stamp}${suffix}.json`;
}

const ROLES: UserRole[] = ['owner', 'manager', 'cashier', 'warehouse'];

interface UserFormState {
  username: string;
  displayName: string;
  role: UserRole;
  branchId: string;
  active: boolean;
  password: string;
}

const EMPTY_USER_FORM: UserFormState = {
  username: '',
  displayName: '',
  role: 'cashier',
  branchId: '',
  active: true,
  password: '',
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  store,
  users,
  branches,
  auditLogs,
  canManageUsers,
  canAuditBackup,
  initialTab,
  summaryCounts,
  onRefreshState,
  onSeedDemo,
}) => {
  const [activeTab, setActiveTab] = useState<'users' | 'permissions' | 'store' | 'audit' | 'backup'>(
    initialTab || (canManageUsers ? 'users' : 'audit')
  );

  // Audit Log filter state
  const [auditModuleFilter, setAuditModuleFilter] = useState<'all' | AuditModule>('all');
  const [auditSearch, setAuditSearch] = useState('');

  // Backup & Restore state
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [restorePreview, setRestorePreview] = useState<{
    fileName: string;
    exportedAt: string;
    storeName: string;
    counts: SafetySnapshotCounts;
    rawPayload: Record<string, unknown>;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);
  const [cloudStorageEnabled, setCloudStorageEnabled] = useState(false);
  const [cloudBackups, setCloudBackups] = useState<CloudStorageFileItem[]>([]);
  const [loadingCloudBackups, setLoadingCloudBackups] = useState(false);
  const [uploadingCloudBackup, setUploadingCloudBackup] = useState(false);
  const [restoringCloudPath, setRestoringCloudPath] = useState<string | null>(null);
  const [safetySnapshots, setSafetySnapshots] = useState<SafetySnapshotRecord[]>([]);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [confirmRestoreSnapId, setConfirmRestoreSnapId] = useState<string | null>(null);
  const [restoringSnapId, setRestoringSnapId] = useState<string | null>(null);

  // Users CRUD state
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [userForm, setUserForm] = useState<UserFormState>(EMPTY_USER_FORM);
  const [savingUser, setSavingUser] = useState(false);
  const [userError, setUserError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Permissions matrix state
  const [permDraft, setPermDraft] = useState<RolePermissionsMap>(store.permissions);
  const [savingPerms, setSavingPerms] = useState(false);
  const [permNotice, setPermNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Store settings state
  const [storeForm, setStoreForm] = useState({
    name: store.name,
    tagline: store.tagline ?? 'Toko Buku & ATK',
    address: store.address,
    phone: store.phone,
    taxRate: store.taxRate,
    silverThreshold: store.silverThreshold,
    goldThreshold: store.goldThreshold,
    platinumThreshold: store.platinumThreshold,
    pointsPerAmount: store.pointsPerAmount,
  });
  const [savingStore, setSavingStore] = useState(false);
  const [storeNotice, setStoreNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!canManageUsers && (activeTab === 'users' || activeTab === 'permissions' || activeTab === 'store')) {
      setActiveTab(canAuditBackup ? 'backup' : 'audit');
    } else if (!canAuditBackup && (activeTab === 'audit' || activeTab === 'backup')) {
      setActiveTab('users');
    }
  }, [canManageUsers, canAuditBackup, activeTab]);

  const loadSafetySnapshots = async () => {
    setLoadingSnapshots(true);
    try {
      const list = await listSafetySnapshots();
      setSafetySnapshots(list);
    } catch {
      setSafetySnapshots([]);
    } finally {
      setLoadingSnapshots(false);
    }
  };

  const loadCloudBackups = async () => {
    setLoadingCloudBackups(true);
    try {
      const res = await listStorageFilesApi('backups');
      setCloudStorageEnabled(res.enabled);
      setCloudBackups(res.files || []);
    } catch {
      setCloudStorageEnabled(false);
    } finally {
      setLoadingCloudBackups(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'backup' && canAuditBackup) {
      loadCloudBackups();
      loadSafetySnapshots();
    }
  }, [activeTab, canAuditBackup]);

  useEffect(() => {
    setPermDraft(store.permissions);
  }, [store.permissions]);

  useEffect(() => {
    setStoreForm({
      name: store.name,
      tagline: store.tagline ?? 'Toko Buku & ATK',
      address: store.address,
      phone: store.phone,
      taxRate: store.taxRate,
      silverThreshold: store.silverThreshold,
      goldThreshold: store.goldThreshold,
      platinumThreshold: store.platinumThreshold,
      pointsPerAmount: store.pointsPerAmount,
    });
  }, [store]);

  const openAddUser = () => {
    setEditingUser(null);
    setUserForm(EMPTY_USER_FORM);
    setUserError(null);
    setUserModalOpen(true);
  };

  const openEditUser = (u: AuthUser) => {
    setEditingUser(u);
    setUserForm({
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      branchId: u.role === 'owner' ? '' : u.branchId || '',
      active: u.active,
      password: '',
    });
    setUserError(null);
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    setUserError(null);
    try {
      const payload: {
        username: string;
        displayName: string;
        role: UserRole;
        branchId: string;
        active: boolean;
        password?: string;
      } = {
        username: userForm.username.trim(),
        displayName: userForm.displayName.trim(),
        role: userForm.role,
        branchId: userForm.role === 'owner' ? '' : userForm.branchId,
        active: userForm.active,
      };
      if (userForm.password.trim()) {
        payload.password = userForm.password;
      }
      await saveUserAccountApi(payload, editingUser?.id);
      await onRefreshState();
      setUserModalOpen(false);
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Gagal menyimpan akun pengguna.');
    } finally {
      setSavingUser(false);
    }
  };

  const handleDeleteUser = async (id: string) => {
    setUserError(null);
    try {
      await deleteUserAccountApi(id);
      setConfirmDeleteId(null);
      await onRefreshState();
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Gagal menghapus akun pengguna.');
    }
  };

  const togglePermission = (role: UserRole, key: PermissionKey) => {
    if (role === 'owner') return;
    setPermNotice(null);
    setPermDraft((prev) => ({
      ...prev,
      [role]: {
        ...prev[role],
        [key]: !prev[role]?.[key],
      },
    }));
  };

  const handleSavePermissions = async () => {
    setSavingPerms(true);
    setPermNotice(null);
    try {
      await updateRolePermissionsApi(permDraft);
      await onRefreshState();
      setPermNotice({
        type: 'ok',
        text: 'Matriks hak akses peran berhasil disimpan dan langsung berlaku.',
      });
    } catch (err) {
      setPermNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan hak akses.',
      });
    } finally {
      setSavingPerms(false);
    }
  };

  const handleSaveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingStore(true);
    setStoreNotice(null);
    try {
      await updateStoreSettingsApi({
        name: storeForm.name.trim(),
        tagline: storeForm.tagline.trim(),
        address: storeForm.address.trim(),
        phone: storeForm.phone.trim(),
        taxRate: Number(storeForm.taxRate) || 0,
        silverThreshold: Number(storeForm.silverThreshold) || 0,
        goldThreshold: Number(storeForm.goldThreshold) || 0,
        platinumThreshold: Number(storeForm.platinumThreshold) || 0,
        pointsPerAmount: Number(storeForm.pointsPerAmount) || 10000,
      });
      await onRefreshState();
      setStoreNotice({ type: 'ok', text: 'Profil toko dan ambang level member berhasil disimpan.' });
    } catch (err) {
      setStoreNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan profil toko.',
      });
    } finally {
      setSavingStore(false);
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    setStoreNotice(null);
    try {
      await onSeedDemo();
      setStoreNotice({
        type: 'ok',
        text: 'Data contoh (produk multi-harga, distributor, dan member) berhasil dimuat.',
      });
    } catch (err) {
      setStoreNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memuat data contoh.',
      });
    } finally {
      setSeeding(false);
    }
  };

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditModuleFilter !== 'all' && log.module !== auditModuleFilter) return false;
      if (!q) return true;
      return (
        log.summary.toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        (log.branchName || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditModuleFilter, auditSearch]);

  const canRestoreBackup = currentUser.role === 'owner' || canManageUsers;

  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    setBackupNotice(null);
    try {
      const payload = await downloadBackupApi();
      const jsonStr = JSON.stringify(payload, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const fileName = makeBackupFileName(store.name);
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      await onRefreshState();
      setBackupNotice({
        type: 'ok',
        text: `File backup penuh ${fileName} berhasil diunduh. Simpan di folder aman / Google Drive / flashdisk.`,
      });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengunduh file backup.',
      });
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleSaveManualSnapshot = async () => {
    setSavingSnapshot(true);
    setBackupNotice(null);
    try {
      await createLocalRecoveryPointApi('Titik Pemulihan Manual');
      await loadSafetySnapshots();
      setBackupNotice({
        type: 'ok',
        text: 'Titik pemulihan cepat berhasil disimpan di perangkat ini.',
      });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan titik pemulihan.',
      });
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleDownloadSnapshotJson = (snap: SafetySnapshotRecord) => {
    const jsonStr = JSON.stringify(snap.payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const fileName = makeBackupFileName(snap.storeName || store.name, `-recovery`);
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleRestoreSafetySnapshot = async (snap: SafetySnapshotRecord) => {
    setRestoringSnapId(snap.id);
    setBackupNotice(null);
    try {
      const res = await restoreBackupApi(snap.payload);
      setConfirmRestoreSnapId(null);
      await onRefreshState();
      await loadSafetySnapshots();
      setBackupNotice({
        type: 'ok',
        text: `Pemulihan otomatis berhasil! Dikembalikan ${formatNumber(res.restoredCounts.products)} barang, ${formatNumber(res.restoredCounts.transactions)} transaksi, ${formatNumber(res.restoredCounts.siplahOrders)} SIPLah, ${formatNumber(res.restoredCounts.consignments)} konsinyasi, dan ${formatNumber(res.restoredCounts.members)} pelanggan.`,
      });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memulihkan titik pemulihan.',
      });
    } finally {
      setRestoringSnapId(null);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setBackupNotice(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const dataObj =
        parsed && typeof parsed.data === 'object' && parsed.data !== null
          ? (parsed.data as Record<string, unknown>)
          : parsed;
      if (
        !dataObj ||
        typeof dataObj.store !== 'object' ||
        !Array.isArray(dataObj.products) ||
        !Array.isArray(dataObj.transactions)
      ) {
        throw new Error(
          'Format file JSON tidak valid. Pastikan file berasal dari fitur Unduh Backup (.json) aplikasi ini.'
        );
      }
      const { storeName, counts } = extractBackupCounts(parsed);
      setRestorePreview({
        fileName: file.name,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '',
        storeName: storeName || store.name || 'Toko',
        counts,
        rawPayload: parsed,
      });
    } catch (err) {
      setRestorePreview(null);
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membaca file backup JSON.',
      });
    } finally {
      if (restoreFileInputRef.current) {
        restoreFileInputRef.current.value = '';
      }
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview) return;
    setRestoring(true);
    setBackupNotice(null);
    try {
      const res = await restoreBackupApi(restorePreview.rawPayload);
      setRestorePreview(null);
      await onRefreshState();
      await loadSafetySnapshots();
      setBackupNotice({
        type: 'ok',
        text: `Restore berhasil! Dimuat ${formatNumber(res.restoredCounts.products)} barang, ${formatNumber(res.restoredCounts.transactions)} transaksi, ${formatNumber(res.restoredCounts.siplahOrders)} SIPLah, ${formatNumber(res.restoredCounts.consignments)} konsinyasi, ${formatNumber(res.restoredCounts.members)} pelanggan, dan ${formatNumber(res.restoredCounts.branches)} cabang. Akun pengguna tetap aman.`,
      });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memulihkan data dari file backup.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const handleUploadBackupToCloud = async () => {
    setUploadingCloudBackup(true);
    setBackupNotice(null);
    try {
      const payload = await downloadBackupApi();
      const jsonStr = JSON.stringify(payload, null, 2);
      const bytes = new TextEncoder().encode(jsonStr);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const contentBase64 = btoa(binary);
      const fileName = makeBackupFileName(store.name);
      const res = await uploadStorageFileApi({
        folder: 'backups',
        fileName,
        contentBase64,
        contentType: 'application/json',
      });
      await loadCloudBackups();
      await onRefreshState();
      setBackupNotice({
        type: 'ok',
        text: `Backup berhasil diunggah ke Cloud Storage (${res.file.name}).`,
      });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengunggah backup ke Cloud Storage.',
      });
    } finally {
      setUploadingCloudBackup(false);
    }
  };

  const handleRestoreCloudBackup = async (file: CloudStorageFileItem) => {
    setRestoringCloudPath(file.path);
    setBackupNotice(null);
    try {
      const res = await restoreCloudBackupApi(file.path);
      await onRefreshState();
      await loadSafetySnapshots();
      setBackupNotice({
        type: 'ok',
        text: `Restore dari Cloud Storage berhasil! Dimuat ${formatNumber(res.restoredCounts.products)} barang, ${formatNumber(res.restoredCounts.transactions)} transaksi, ${formatNumber(res.restoredCounts.siplahOrders)} SIPLah, dan ${formatNumber(res.restoredCounts.consignments)} konsinyasi.`,
      });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memulihkan backup dari Cloud Storage.',
      });
    } finally {
      setRestoringCloudPath(null);
    }
  };

  const activeUserCount = users.filter((u) => u.active).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Pengguna, Hak Akses &amp; Sistem Toko
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Kelola akun staf, matriks hak akses per level, kebijakan toko, jejak audit aktivitas, serta backup &amp; restore data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageUsers && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('users')}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                  activeTab === 'users'
                    ? 'border-brand-700 bg-brand-700 text-white'
                    : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <Users className="h-4 w-4" />
                Akun ({users.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('permissions')}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                  activeTab === 'permissions'
                    ? 'border-brand-700 bg-brand-700 text-white'
                    : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <Shield className="h-4 w-4" />
                Hak Akses
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('store')}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                  activeTab === 'store'
                    ? 'border-brand-700 bg-brand-700 text-white'
                    : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <Store className="h-4 w-4" />
                Toko &amp; Member
              </button>
            </>
          )}
          {canAuditBackup && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('audit')}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                  activeTab === 'audit'
                    ? 'border-brand-700 bg-brand-700 text-white'
                    : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <History className="h-4 w-4" />
                Log Audit ({auditLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('backup')}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                  activeTab === 'backup'
                    ? 'border-brand-700 bg-brand-700 text-white'
                    : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <Database className="h-4 w-4" />
                Backup &amp; Restore
              </button>
            </>
          )}
        </div>
      </div>

      {/* TAB 1: USERS & LEVELS */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Akun Terdaftar</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {users.length}
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {activeUserCount} aktif · {users.length - activeUserCount} nonaktif
              </p>
            </div>
            {(['owner', 'manager', 'cashier'] as UserRole[]).map((role) => {
              const count = users.filter((u) => u.role === role).length;
              return (
                <div key={role} className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4">
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{ROLE_LABELS[role]}</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {count}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                    {role === 'owner'
                      ? 'Akses penuh sistem'
                      : role === 'manager'
                        ? 'Operasional & laporan'
                        : 'Transaksi penjualan'}
                  </p>
                </div>
              );
            })}
          </div>

          {userError && !userModalOpen && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-600 dark:text-rose-400">
              {userError}
            </div>
          )}

          <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex flex-col gap-3 border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Daftar Pengguna &amp; Level Akses
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Setiap pengguna masuk dengan username dan kata sandi sendiri. Level dapat diubah kapan saja.
                </p>
              </div>
              <button
                type="button"
                onClick={openAddUser}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white whitespace-nowrap hover:bg-brand-800"
              >
                <UserPlus className="h-4 w-4" />
                Daftarkan Pengguna
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    <th className="px-5 py-3">Nama Lengkap</th>
                    <th className="px-4 py-3">Username</th>
                    <th className="px-4 py-3">Level / Peran</th>
                    <th className="px-4 py-3">Cabang</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Diperbarui</th>
                    <th className="px-5 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {users.map((u) => {
                    const isSelf = u.id === currentUser.id;
                    const assignedBranchLabel =
                      u.role === 'owner' || !u.branchId
                        ? 'Semua Cabang'
                        : u.branchName ||
                          branches.find((b) => b.id === u.branchId)?.name ||
                          'Cabang Khusus';
                    return (
                      <tr key={u.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {u.displayName}
                            {isSelf && (
                              <span className="ml-2 text-xs font-medium text-brand-700 dark:text-brand-500">
                                (Anda)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-zinc-700 dark:text-zinc-300">
                          @{u.username}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`text-sm font-medium ${
                              u.role === 'owner'
                                ? 'text-brand-800 dark:text-brand-200'
                                : u.role === 'manager'
                                  ? 'text-zinc-900 dark:text-zinc-100'
                                  : u.role === 'warehouse'
                                    ? 'text-amber-800'
                                    : 'text-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            {ROLE_LABELS[u.role]}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          {assignedBranchLabel}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`text-xs font-semibold ${
                              u.active ? 'text-brand-700 dark:text-brand-500' : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {u.active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(u.updatedAt)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit / Level
                            </button>
                            {!isSelf && (
                              confirmDeleteId === u.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUser(u.id)}
                                    className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-rose-700"
                                  >
                                    Ya, Hapus
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                                  >
                                    Batal
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(u.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                  title="Hapus akun"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ROLE PERMISSIONS MATRIX */}
      {activeTab === 'permissions' && (
        <div className="space-y-4">
          {permNotice && (
            <div
              className={`rounded-lg border px-4 py-3 text-sm ${
                permNotice.type === 'ok'
                  ? 'border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 text-brand-800 dark:text-brand-200'
                  : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
              }`}
            >
              {permNotice.text}
            </div>
          )}

          <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex flex-col gap-3 border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Matriks Pengaturan Hak Akses Per Level
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Centang fitur yang diizinkan untuk tiap level. Pemilik (Owner) selalu memiliki akses penuh.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPermDraft(store.permissions);
                    setPermNotice(null);
                  }}
                  className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  Reset Perubahan
                </button>
                <button
                  type="button"
                  disabled={savingPerms}
                  onClick={handleSavePermissions}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white whitespace-nowrap hover:bg-brand-800 disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  {savingPerms ? 'Menyimpan...' : 'Simpan Hak Akses'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    <th className="px-5 py-3">Modul &amp; Izin Akses</th>
                    {ROLES.map((role) => (
                      <th key={role} className="px-4 py-3 text-center">
                        <div className="text-zinc-800 dark:text-zinc-200">{ROLE_LABELS[role]}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {PERMISSION_DEFINITIONS.map((perm) => (
                    <tr key={perm.key} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100">{perm.label}</div>
                        <div className="text-xs text-zinc-500 dark:text-zinc-400">{perm.description}</div>
                      </td>
                      {ROLES.map((role) => {
                        const isOwner = role === 'owner';
                        const enabled = isOwner ? true : Boolean(permDraft[role]?.[perm.key]);
                        return (
                          <td key={role} className="px-4 py-3.5 text-center">
                            <button
                              type="button"
                              disabled={isOwner}
                              onClick={() => togglePermission(role, perm.key)}
                              aria-label={`${perm.label} untuk ${ROLE_LABELS[role]}`}
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                                isOwner
                                  ? 'cursor-not-allowed border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-500'
                                  : enabled
                                    ? 'border-brand-700 bg-brand-700 text-white hover:bg-brand-800'
                                    : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] text-transparent hover:border-zinc-400 dark:hover:border-zinc-500'
                              }`}
                            >
                              {isOwner ? (
                                <Lock className="h-3.5 w-3.5" />
                              ) : (
                                <Check className="h-4 w-4" />
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: STORE PROFILE & MEMBER TIER RULES */}
      {activeTab === 'store' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleSaveStore}
            className="space-y-5 rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-6 lg:col-span-2"
          >
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Identitas Toko, Pajak &amp; Ambang Level Member
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Informasi ini otomatis muncul pada kop laporan PDF dan digunakan untuk kenaikan level member otomatis.
              </p>
            </div>

            {storeNotice && (
              <div
                className={`rounded-lg border px-4 py-3 text-sm ${
                  storeNotice.type === 'ok'
                    ? 'border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 text-brand-800 dark:text-brand-200'
                    : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
                }`}
              >
                {storeNotice.text}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Nama Toko / Usaha
                </label>
                <input
                  type="text"
                  required
                  value={storeForm.name}
                  onChange={(e) => setStoreForm({ ...storeForm, name: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Subjudul Header Sidebar / Tagline Toko
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={storeForm.tagline}
                  onChange={(e) => setStoreForm({ ...storeForm, tagline: e.target.value })}
                  placeholder="Contoh: Toko Buku & ATK (kosongkan jika tidak ingin ditampilkan)"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Alamat Toko
                </label>
                <input
                  type="text"
                  value={storeForm.address}
                  onChange={(e) => setStoreForm({ ...storeForm, address: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Nomor Telepon / WhatsApp
                </label>
                <input
                  type="text"
                  value={storeForm.phone}
                  onChange={(e) => setStoreForm({ ...storeForm, phone: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  PPN / Pajak Penjualan (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step="0.5"
                  value={storeForm.taxRate}
                  onChange={(e) =>
                    setStoreForm({ ...storeForm, taxRate: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-zinc-200/90 dark:border-zinc-800 pt-5">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Ambang Kenaikan Level Member &amp; Poin Loyalitas
              </h3>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Total belanja akumulatif member menentukan kenaikan level otomatis saat checkout.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Ambang Member Pelajar &amp; Guru (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={50000}
                    value={storeForm.silverThreshold}
                    onChange={(e) =>
                      setStoreForm({ ...storeForm, silverThreshold: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    {formatRupiah(storeForm.silverThreshold)}
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Ambang Instansi / Sekolah (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={50000}
                    value={storeForm.goldThreshold}
                    onChange={(e) =>
                      setStoreForm({ ...storeForm, goldThreshold: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    {formatRupiah(storeForm.goldThreshold)}
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Ambang Reseller / Grosir ATK (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100000}
                    value={storeForm.platinumThreshold}
                    onChange={(e) =>
                      setStoreForm({ ...storeForm, platinumThreshold: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    {formatRupiah(storeForm.platinumThreshold)}
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Nominal Belanja per 1 Poin (Rp)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    value={storeForm.pointsPerAmount}
                    onChange={(e) =>
                      setStoreForm({ ...storeForm, pointsPerAmount: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    1 poin setiap {formatRupiah(storeForm.pointsPerAmount)}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-zinc-200/90 dark:border-zinc-800 pt-4">
              <button
                type="submit"
                disabled={savingStore}
                className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap hover:bg-brand-800 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {savingStore ? 'Menyimpan...' : 'Simpan Profil Toko'}
              </button>
            </div>
          </form>

          <div className="space-y-4">
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-5">
              <div className="flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100">
                <Database className="h-5 w-5 text-brand-700 dark:text-brand-500" />
                <h3 className="text-sm font-semibold">Data Contoh Toko</h3>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                Muat katalog contoh berisi produk multi-harga, data distributor, dan member contoh untuk langsung menguji kasir, cetak nota Bluetooth, dan laporan PDF.
              </p>
              <button
                type="button"
                disabled={seeding || store.seededDemo}
                onClick={handleSeedDemo}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-4 py-2.5 text-sm font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {store.seededDemo
                  ? 'Data Contoh Sudah Dimuat'
                  : seeding
                    ? 'Memuat Data Contoh...'
                    : 'Muat Data Contoh Toko'}
              </button>
            </div>

            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-5">
              <div className="flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100">
                <KeyRound className="h-5 w-5 text-brand-700 dark:text-brand-500" />
                <h3 className="text-sm font-semibold">Keamanan Akun &amp; Sesi</h3>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                Kata sandi setiap pengguna dienkripsi satu arah di server. Hak akses diverifikasi langsung oleh server di setiap permintaan agar kasir atau staf tidak dapat melampaui izin levelnya.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: LOG AUDIT AKTIVITAS */}
      {activeTab === 'audit' && canAuditBackup && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Cari operator, aktivitas, nomor nota, atau cabang..."
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 py-2 pl-9 pr-3 text-xs text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter modul audit"
                value={auditModuleFilter}
                onChange={(e) => setAuditModuleFilter(e.target.value as 'all' | AuditModule)}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 focus:border-brand-600 focus:outline-none"
              >
                <option value="all">Semua Modul ({auditLogs.length})</option>
                {(Object.keys(AUDIT_MODULE_LABELS) as AuditModule[]).map((mod) => (
                  <option key={mod} value={mod}>
                    {AUDIT_MODULE_LABELS[mod]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Waktu</th>
                    <th className="px-4 py-3 whitespace-nowrap">Operator</th>
                    <th className="px-4 py-3 whitespace-nowrap">Modul</th>
                    <th className="px-4 py-3">Ringkasan Aktivitas</th>
                    <th className="px-4 py-3 whitespace-nowrap">Cabang</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                        Belum ada catatan log audit yang cocok dengan filter saat ini.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.slice(0, 200).map((log) => (
                      <tr
                        key={log.id}
                        className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/30 transition-colors"
                      >
                        <td className="px-4 py-3 font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {log.actorName}
                          </div>
                          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            {ROLE_LABELS[log.actorRole]}
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="font-semibold text-brand-700 dark:text-brand-400">
                            {AUDIT_MODULE_LABELS[log.module] || log.module}
                          </span>
                          <div className="font-mono text-[10px] text-zinc-400">{log.action}</div>
                        </td>
                        <td className="px-4 py-3 text-zinc-700 dark:text-zinc-200 max-w-md">
                          {log.summary}
                        </td>
                        <td className="px-4 py-3 text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                          {log.branchName || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filteredAuditLogs.length > 200 && (
              <div className="border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 px-4 py-2.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                Menampilkan 200 log terbaru dari {formatNumber(filteredAuditLogs.length)} entri. Gunakan pencarian untuk menyaring aktivitas tertentu.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: BACKUP & RESTORE DATA */}
      {activeTab === 'backup' && canAuditBackup && (
        <div className="space-y-4">
          {backupNotice && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs font-medium ${
                backupNotice.type === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
              }`}
            >
              {backupNotice.text}
            </div>
          )}

          {/* Current Database Snapshot */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {(
              [
                ['Data Barang', summaryCounts.products],
                ['Transaksi Kasir', summaryCounts.transactions],
                ['Invoice SIPLah', summaryCounts.siplahOrders],
                ['Konsinyasi', summaryCounts.consignments],
                ['Pelanggan', summaryCounts.members],
                ['Pembelian', summaryCounts.purchases],
                ['Distributor', summaryCounts.distributors],
                ['Mutasi Stok', summaryCounts.stockLogs],
                ['Cabang', summaryCounts.branches],
                ['Paket Bundling', summaryCounts.bundles],
              ] as Array<[string, number]>
            ).map(([label, val]) => (
              <div
                key={label}
                className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-3.5"
              >
                <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{label}</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatNumber(val)}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Download Backup */}
            <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-5">
              <div>
                <div className="flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100">
                  <Download className="h-5 w-5 text-brand-700 dark:text-brand-500" />
                  <h3 className="text-base font-semibold">Unduh Backup Penuh (.JSON)</h3>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  Format <strong>JSON</strong> adalah format terbaik untuk backup penuh karena menyimpan <strong>100% seluruh data utuh tanpa hilang relasi</strong>: Master Data Barang &amp; multi-harga, stok per cabang, kategori, satuan, distributor, pelanggan, transaksi kasir, piutang B2B, invoice SIPLah, nota konsinyasi, pembelian, mutasi stok, shift kasir, retur, paket bundling, hingga pengaturan struk dalam 1 file.
                </p>
                <div className="mt-3 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-3 text-[11px] text-zinc-600 dark:text-zinc-400">
                  <span className="font-semibold text-zinc-800 dark:text-zinc-200">Perlindungan Kredensial:</span>{' '}
                  Demi keamanan, daftar akun login dan kata sandi tidak disertakan di file backup, dan saat restore akun Anda tetap aman.
                </div>
              </div>

              <button
                type="button"
                onClick={handleDownloadBackup}
                disabled={downloadingBackup}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                {downloadingBackup ? 'Menyiapkan File Backup...' : 'Unduh File Backup Penuh (.JSON)'}
              </button>
            </div>

            {/* Restore Backup */}
            <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-5">
              <div>
                <div className="flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100">
                  <Upload className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                  <h3 className="text-base font-semibold">Pulihkan (Restore) dari File .JSON</h3>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  Unggah file cadangan <strong>.json</strong> untuk mengembalikan seluruh data toko sekaligus jika terhapus tidak sengaja. Sebelum menimpa, sistem otomatis menyimpan titik pemulihan kondisi sekarang.
                </p>

                {!canRestoreBackup ? (
                  <div className="mt-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-3.5 text-xs text-zinc-600 dark:text-zinc-400">
                    Hanya Pemilik Toko (Owner) atau pengelola pengguna yang diizinkan menjalankan pemulihan database.
                  </div>
                ) : (
                  <div className="mt-4 space-y-3">
                    <input
                      ref={restoreFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleSelectRestoreFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => restoreFileInputRef.current?.click()}
                      disabled={restoring}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/50 px-4 py-3 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 disabled:opacity-60 cursor-pointer"
                    >
                      <Upload className="h-4 w-4" />
                      Pilih File Backup (.json)
                    </button>

                    {restorePreview && (
                      <div className="rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-2.5">
                        <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                          <div>
                            <div className="font-semibold">Pratinjau File Siap Dipulihkan</div>
                            <div className="mt-0.5 text-[11px] opacity-90">
                              File: <span className="font-mono">{restorePreview.fileName}</span> · Toko:{' '}
                              <span className="font-semibold">{restorePreview.storeName}</span>
                              {restorePreview.exportedAt ? ` · ${formatDateTime(restorePreview.exportedAt)}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums text-amber-900 dark:text-amber-200">
                          <div>Barang: {formatNumber(restorePreview.counts.products)}</div>
                          <div>Transaksi: {formatNumber(restorePreview.counts.transactions)}</div>
                          <div>SIPLah: {formatNumber(restorePreview.counts.siplahOrders)}</div>
                          <div>Konsinyasi: {formatNumber(restorePreview.counts.consignments)}</div>
                          <div>Pelanggan: {formatNumber(restorePreview.counts.members)}</div>
                          <div>Pembelian: {formatNumber(restorePreview.counts.purchases)}</div>
                          <div>Distributor: {formatNumber(restorePreview.counts.distributors)}</div>
                          <div>Mutasi Stok: {formatNumber(restorePreview.counts.stockLogs)}</div>
                          <div>Cabang: {formatNumber(restorePreview.counts.branches)}</div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setRestorePreview(null)}
                            disabled={restoring}
                            className="rounded-lg border border-amber-300 dark:border-amber-800 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            onClick={handleConfirmRestore}
                            disabled={restoring}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {restoring ? 'Memulihkan Data...' : 'Konfirmasi & Pulihkan'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Automatic Safety Recovery Points (Anti Salah Hapus) */}
          <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                  <History className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
                  <h3 className="text-base font-semibold">
                    Titik Pemulihan Otomatis (Anti Salah Hapus Semua)
                  </h3>
                </div>
                <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                  Setiap kali tombol <strong>Hapus Terpilih / Hapus Semua</strong> atau <strong>Restore</strong> dijalankan, aplikasi otomatis mencadangkan seluruh database ke perangkat ini sebelum data berubah (maksimal 6 titik terakhir).
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={loadSafetySnapshots}
                  disabled={loadingSnapshots}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingSnapshots ? 'animate-spin' : ''}`} />
                  Muat Ulang
                </button>
                <button
                  type="button"
                  onClick={handleSaveManualSnapshot}
                  disabled={savingSnapshot}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  <Database className="h-3.5 w-3.5" />
                  {savingSnapshot ? 'Menyimpan...' : 'Simpan Titik Pemulihan'}
                </button>
              </div>
            </div>

            {loadingSnapshots ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4 text-center">
                Memuat daftar titik pemulihan...
              </p>
            ) : safetySnapshots.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 px-4 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                Belum ada titik pemulihan lokal. Klik <strong>Simpan Titik Pemulihan</strong> sekarang, atau sistem akan otomatis membuatnya setiap sebelum Anda melakukan penghapusan massal.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 rounded-xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden">
                {safetySnapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between px-4 py-3 text-xs bg-zinc-50/40 dark:bg-zinc-900/30"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {snap.label}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(snap.createdAt)} · {(snap.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                      </div>
                      <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatNumber(snap.counts.products)} barang ·{' '}
                        {formatNumber(snap.counts.transactions)} transaksi ·{' '}
                        {formatNumber(snap.counts.siplahOrders)} SIPLah ·{' '}
                        {formatNumber(snap.counts.consignments)} konsinyasi ·{' '}
                        {formatNumber(snap.counts.members)} pelanggan
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadSnapshotJson(snap)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        .JSON
                      </button>

                      {canRestoreBackup &&
                        (confirmRestoreSnapId === snap.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleRestoreSafetySnapshot(snap)}
                              disabled={restoringSnapId !== null}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                            >
                              <Check className="h-3.5 w-3.5" />
                              {restoringSnapId === snap.id ? 'Memulihkan...' : 'Ya, Pulihkan'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRestoreSnapId(null)}
                              className="rounded-lg border border-zinc-200 dark:border-zinc-700 px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRestoreSnapId(snap.id)}
                            disabled={restoringSnapId !== null}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer disabled:opacity-60"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            Pulihkan
                          </button>
                        ))}

                      <button
                        type="button"
                        onClick={async () => {
                          await deleteSafetySnapshot(snap.id);
                          await loadSafetySnapshots();
                        }}
                        title="Hapus titik pemulihan ini"
                        className="p-1.5 text-zinc-400 hover:text-rose-600 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {cloudStorageEnabled && (
            <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                    <Cloud className="h-5 w-5 text-brand-700 dark:text-brand-500" />
                    <h3 className="text-base font-semibold">Arsip Backup Cloud Storage</h3>
                  </div>
                  <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                    Simpan salinan cadangan langsung ke bucket Cloud Storage terenkripsi dan pulihkan kapan saja dari perangkat mana pun.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={loadCloudBackups}
                    disabled={loadingCloudBackups}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingCloudBackups ? 'animate-spin' : ''}`} />
                    Muat Ulang
                  </button>
                  <button
                    type="button"
                    onClick={handleUploadBackupToCloud}
                    disabled={uploadingCloudBackup}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    {uploadingCloudBackup ? 'Mengunggah...' : 'Simpan Backup ke Cloud'}
                  </button>
                </div>
              </div>

              {loadingCloudBackups ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4 text-center">
                  Memuat daftar cadangan cloud...
                </p>
              ) : cloudBackups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 px-4 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  Belum ada arsip backup di Cloud Storage. Klik tombol &ldquo;Simpan Backup ke Cloud&rdquo; untuk membuat cadangan pertama.
                </div>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 rounded-xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden">
                  {cloudBackups.map((file) => (
                    <div
                      key={file.path}
                      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between px-4 py-3 text-xs bg-zinc-50/40 dark:bg-zinc-900/30"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                          {file.name}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(file.createdAt)} · {(file.size / 1024).toFixed(1)} KB
                        </p>
                      </div>
                      {canRestoreBackup && (
                        <button
                          type="button"
                          onClick={() => handleRestoreCloudBackup(file)}
                          disabled={restoringCloudPath !== null}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-60 shrink-0"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          {restoringCloudPath === file.path ? 'Memulihkan...' : 'Pulihkan'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ADD / EDIT USER MODAL */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620]">
            <div className="flex items-center justify-between border-b border-zinc-200/90 dark:border-zinc-800 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {editingUser ? 'Edit Pengguna & Level' : 'Daftarkan Pengguna Baru'}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {editingUser
                    ? 'Ubah nama, username, level akses, status aktif, atau reset kata sandi.'
                    : 'Buat akun login kasir, manajer, atau admin gudang.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 dark:text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-4 p-5">
              {userError && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-400">
                  {userError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Nama Lengkap
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Rina Wijaya"
                  value={userForm.displayName}
                  onChange={(e) => setUserForm({ ...userForm, displayName: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Username Login
                </label>
                <input
                  type="text"
                  required
                  placeholder="contoh: kasir_rina"
                  value={userForm.username}
                  onChange={(e) =>
                    setUserForm({
                      ...userForm,
                      username: e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''),
                    })
                  }
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Huruf kecil, angka, titik, atau garis bawah (minimal 3 karakter).
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Level / Peran Pengguna
                </label>
                <select
                  value={userForm.role}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setUserForm({
                      ...userForm,
                      role: nextRole,
                      branchId: nextRole === 'owner' ? '' : userForm.branchId,
                    });
                  }}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                >
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Penempatan Cabang
                </label>
                <select
                  value={userForm.role === 'owner' ? '' : userForm.branchId}
                  disabled={userForm.role === 'owner'}
                  onChange={(e) => setUserForm({ ...userForm, branchId: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none disabled:opacity-60"
                >
                  <option value="">Semua Cabang (Akses Pusat / Bebas Pindah)</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code}){!b.active ? ' — Nonaktif' : ''}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  {userForm.role === 'owner'
                    ? 'Pemilik (Owner) selalu memiliki akses ke semua cabang.'
                    : 'Pilih cabang tertentu untuk mengunci kasir/staf agar hanya transaksi di cabangnya.'}
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  {editingUser ? 'Kata Sandi Baru (Opsional)' : 'Kata Sandi Login'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  minLength={6}
                  placeholder={
                    editingUser
                      ? 'Kosongkan jika tidak ingin mengubah sandi'
                      : 'Minimal 6 karakter'
                  }
                  value={userForm.password}
                  onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-brand-600 focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Status Akun Aktif</div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Akun nonaktif tidak dapat masuk ke aplikasi kasir.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={userForm.active}
                  onChange={(e) => setUserForm({ ...userForm, active: e.target.checked })}
                  className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500 focus:ring-emerald-600"
                />
              </label>

              <div className="flex items-center justify-end gap-2 border-t border-zinc-200/90 dark:border-zinc-800 pt-4">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  {savingUser
                    ? 'Menyimpan...'
                    : editingUser
                      ? 'Simpan Perubahan'
                      : 'Daftarkan Akun'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
