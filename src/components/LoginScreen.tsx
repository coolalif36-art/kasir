import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
  Lock,
  Moon,
  Sun,
  Upload,
  User,
  X,
} from 'lucide-react';
import { BootstrapPayload } from '../types/pos';
import {
  fetchAuthStatus,
  getCachedStoreName,
  loginWithCredentials,
  setupOwnerAccount,
  syncBrowserStoreTitle,
} from '../lib/apiClient';
import { ThemeMode } from '../lib/theme';

interface LoginScreenProps {
  mode: ThemeMode;
  onToggleMode: () => void;
  onAuthenticated: (payload: BootstrapPayload) => void;
}

type AuthTab = 'login' | 'register_owner';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  mode,
  onToggleMode,
  onAuthenticated,
}) => {
  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authTab, setAuthTab] = useState<AuthTab>('login');
  const [storeTitle, setStoreTitle] = useState(() => getCachedStoreName() || 'Sistem Kasir Toko');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [backupFileInfo, setBackupFileInfo] = useState<{
    fileName: string;
    productsCount: number;
    transactionsCount: number;
    rawPayload: Record<string, unknown>;
  } | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchAuthStatus()
      .then((status) => {
        if (!active) return;
        setNeedsSetup(status.needsSetup);
        if (status.storeName && status.storeName.trim()) {
          const resolvedName = status.storeName.trim();
          setStoreTitle(resolvedName);
          syncBrowserStoreTitle(resolvedName);
        }
        setAuthTab(status.needsSetup ? 'register_owner' : 'login');
      })
      .catch(() => {
        if (!active) return;
        setNeedsSetup(false);
        setAuthTab('login');
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const switchTab = (next: AuthTab) => {
    setAuthTab(next);
    setErrorMsg(null);
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const dataObj = (
        parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed
      ) as Record<string, unknown>;
      if (
        !dataObj?.store ||
        typeof dataObj.store !== 'object' ||
        !Array.isArray(dataObj.products) ||
        !Array.isArray(dataObj.transactions)
      ) {
        throw new Error(
          'File backup tidak lengkap (wajib memuat data toko, produk, dan transaksi).'
        );
      }
      const backupStoreName =
        typeof (dataObj.store as { name?: unknown }).name === 'string'
          ? (dataObj.store as { name: string }).name.trim()
          : '';
      if (backupStoreName) {
        setStoreName(backupStoreName);
      }
      setBackupFileInfo({
        fileName: file.name,
        productsCount: dataObj.products.length,
        transactionsCount: dataObj.transactions.length,
        rawPayload: parsed,
      });
    } catch (err) {
      setBackupFileInfo(null);
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file backup JSON.');
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await loginWithCredentials({ username, password });
      syncBrowserStoreTitle(res.data.store.name, res.data.store.tagline);
      onAuthenticated(res.data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Username atau kata sandi tidak valid.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setErrorMsg('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await setupOwnerAccount({
        username,
        displayName,
        storeName,
        password,
        restoreBackup: backupFileInfo?.rawPayload,
      });
      syncBrowserStoreTitle(res.data.store.name, res.data.store.tagline);
      onAuthenticated(res.data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mendaftarkan akun pemilik.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderBackupRestorePicker = () => (
    <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2">
      <input
        ref={backupInputRef}
        type="file"
        accept="application/json,.json"
        onChange={handleSelectBackupFile}
        className="hidden"
      />
      {backupFileInfo ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-brand-200 dark:border-brand-900 bg-brand-50/70 dark:bg-brand-950/30 px-3 py-2 text-xs text-brand-800 dark:text-brand-200">
          <div className="min-w-0">
            <p className="font-semibold truncate">{backupFileInfo.fileName}</p>
            <p className="text-[11px] opacity-85">
              Pulihkan {backupFileInfo.productsCount} barang · {backupFileInfo.transactionsCount}{' '}
              transaksi
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBackupFileInfo(null)}
            aria-label="Batalkan file backup"
            className="p-1 rounded-lg hover:bg-brand-100 dark:hover:bg-brand-900/50 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => backupInputRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-300 bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl transition-colors cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Pulihkan dari file backup (.json)</span>
        </button>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F6F8] text-zinc-900 dark:bg-[#0B0E14] dark:text-zinc-100 flex flex-col">
      {/* Minimal Top Action */}
      <div className="w-full max-w-5xl mx-auto px-5 pt-5 flex justify-end">
        <button
          type="button"
          onClick={onToggleMode}
          aria-label={mode === 'dark' ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
          className="inline-flex items-center gap-2 rounded-xl border border-zinc-200/90 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 whitespace-nowrap transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:bg-[#121620] dark:text-zinc-200 dark:hover:bg-zinc-800/80 cursor-pointer"
        >
          {mode === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          <span>{mode === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span>
        </button>
      </div>

      {/* Centered Modern Login Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-[420px] bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6">
          {/* Store Header */}
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-700 text-white">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-zinc-950 dark:text-white font-[var(--font-display)] [text-wrap:balance]">
                {needsSetup ? 'Pengaturan Awal Toko' : storeTitle}
              </h1>
              <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
                {authTab === 'login'
                  ? 'Masuk dengan username dan kata sandi Anda'
                  : 'Daftarkan akun pemilik toko untuk memulai'}
              </p>
            </div>
          </div>

          {checking ? (
            <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Menyiapkan halaman masuk...
            </div>
          ) : (
            <div className="space-y-5">
              {/* Segmented Auth Mode Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => switchTab('login')}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    authTab === 'login'
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-xs'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  Masuk
                </button>
                <button
                  type="button"
                  onClick={() => switchTab('register_owner')}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    authTab === 'register_owner'
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-xs'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  Daftar Pemilik
                </button>
              </div>

              {/* TAB 1: LOGIN */}
              {authTab === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="login-username"
                      className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                    >
                      Username
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-username"
                        required
                        autoFocus
                        autoComplete="username"
                        value={username}
                        onChange={(e) =>
                          setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))
                        }
                        placeholder="Username pemilik atau kasir"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                    >
                      Kata Sandi
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Masukkan kata sandi"
                        className="w-full pl-10 pr-10 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {errorMsg && (
                    <div
                      role="alert"
                      className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5"
                    >
                      {errorMsg}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl transition-all duration-150 disabled:opacity-60 cursor-pointer"
                  >
                    <span>{submitting ? 'Memverifikasi...' : 'Masuk'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              {/* TAB 2: REGISTER OWNER */}
              {authTab === 'register_owner' && (
                <form onSubmit={handleRegisterOwner} className="space-y-4">
                  {!needsSetup && (
                    <div className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl px-3.5 py-2.5">
                      Toko sudah memiliki akun Pemilik. Untuk menambah kasir/staf baru, masuk
                      sebagai Pemilik lalu buka <strong>Pengguna &amp; Akses</strong>.
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Nama Toko *
                    </label>
                    <input
                      required
                      maxLength={100}
                      value={storeName}
                      onChange={(e) => setStoreName(e.target.value)}
                      placeholder="Contoh: Toko Buku & ATK Pelita"
                      className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Nama Lengkap Pemilik *
                    </label>
                    <input
                      required
                      maxLength={100}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Contoh: Ahmad Fauzi"
                      className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Username Pemilik *
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        required
                        minLength={3}
                        maxLength={40}
                        autoComplete="username"
                        value={username}
                        onChange={(e) =>
                          setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))
                        }
                        placeholder="Contoh: admin atau pemilik"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Kata Sandi *
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min. 6 karakter"
                        className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Ulangi Sandi *
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Konfirmasi"
                        className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                      />
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showPassword}
                      onChange={(e) => setShowPassword(e.target.checked)}
                      className="rounded border-zinc-300 dark:border-zinc-700 text-brand-700 focus:ring-brand-600"
                    />
                    Tampilkan kata sandi
                  </label>

                  {renderBackupRestorePicker()}

                  {errorMsg && (
                    <div
                      role="alert"
                      className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5"
                    >
                      {errorMsg}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl transition-all duration-150 disabled:opacity-60 cursor-pointer"
                  >
                    <span>
                      {submitting
                        ? 'Mendaftarkan Pemilik...'
                        : backupFileInfo
                          ? 'Daftar & Pulihkan Data'
                          : 'Daftar Pemilik & Masuk'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
