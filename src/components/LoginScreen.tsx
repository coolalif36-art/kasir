import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Moon,
  Sun,
  Upload,
  User,
  X,
} from 'lucide-react';
import { BootstrapPayload } from '../types/pos';
import {
  fetchAuthStatus,
  loginWithCredentials,
  loginWithSupabaseToken,
  setSessionTokenProvider,
  setupOwnerAccount,
} from '../lib/apiClient';
import { getSupabaseClient } from '../lib/supabase';
import { ThemeMode } from '../lib/theme';
import heroCounterImage from '../assets/images/toko_buku_atk_counter_1796522486247.jpg';

interface LoginScreenProps {
  mode: ThemeMode;
  onToggleMode: () => void;
  onAuthenticated: (payload: BootstrapPayload) => void;
}

type AuthTab = 'cloud_login' | 'cloud_register' | 'staff_login';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  mode,
  onToggleMode,
  onAuthenticated,
}) => {
  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [supabaseReady, setSupabaseReady] = useState(false);
  const [authTab, setAuthTab] = useState<AuthTab>('cloud_login');
  const [storeTitle, setStoreTitle] = useState('Toko Buku & ATK KasirNusa');
  const [imgFailed, setImgFailed] = useState(false);

  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [storeName, setStoreName] = useState('Toko Buku & ATK KasirNusa');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [backupFileInfo, setBackupFileInfo] = useState<{
    fileName: string;
    productsCount: number;
    transactionsCount: number;
    rawPayload: Record<string, unknown>;
  } | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchAuthStatus(), getSupabaseClient()])
      .then(([status, sbClient]) => {
        if (!active) return;
        const sbEnabled = Boolean(status.supabaseEnabled && sbClient);
        setNeedsSetup(status.needsSetup);
        setSupabaseReady(sbEnabled);
        if (status.storeName) setStoreTitle(status.storeName);
        setAuthTab(status.needsSetup ? 'cloud_register' : 'cloud_login');
      })
      .catch(() => {
        if (!active) return;
        setNeedsSetup(false);
        setAuthTab('cloud_login');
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
    setInfoMsg(null);
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const dataObj = (parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed) as Record<
        string,
        unknown
      >;
      if (
        !dataObj?.store ||
        typeof dataObj.store !== 'object' ||
        !Array.isArray(dataObj.products) ||
        !Array.isArray(dataObj.transactions)
      ) {
        throw new Error('File backup tidak lengkap (wajib memuat data toko, produk, dan transaksi).');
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

  const handleSupabaseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const supabase = await getSupabaseClient();
      if (!supabase) {
        throw new Error(
          'Supabase belum terhubung. Tambahkan environment variable VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY (atau SUPABASE_URL & SUPABASE_ANON_KEY) di Vercel lalu lakukan Redeploy.'
        );
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error || !data.session?.access_token) {
        throw new Error(error?.message || 'Email atau kata sandi tidak valid.');
      }

      setSessionTokenProvider(async () => {
        const { data: refreshed } = await supabase.auth.getSession();
        return refreshed.session?.access_token ?? null;
      });

      const res = await loginWithSupabaseToken(data.session.access_token, {
        storeName: needsSetup ? storeName : undefined,
        restoreBackup: needsSetup ? backupFileInfo?.rawPayload : undefined,
      });
      onAuthenticated(res.data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal masuk dengan akun email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSupabaseRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setErrorMsg('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const supabase = await getSupabaseClient();
      if (!supabase) {
        throw new Error(
          'Supabase belum terhubung. Tambahkan environment variable VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY (atau SUPABASE_URL & SUPABASE_ANON_KEY) di Vercel lalu lakukan Redeploy.'
        );
      }

      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            display_name: displayName.trim() || email.trim().split('@')[0],
          },
        },
      });

      if (error) {
        throw new Error(error.message);
      }

      if (data.session?.access_token) {
        setSessionTokenProvider(async () => {
          const { data: refreshed } = await supabase.auth.getSession();
          return refreshed.session?.access_token ?? null;
        });

        const res = await loginWithSupabaseToken(data.session.access_token, {
          storeName: needsSetup ? storeName : undefined,
          displayName: displayName.trim() || undefined,
          restoreBackup: needsSetup ? backupFileInfo?.rawPayload : undefined,
        });
        onAuthenticated(res.data);
        return;
      }

      setInfoMsg(
        'Pendaftaran pemilik berhasil. Silakan cek kotak masuk email Anda untuk konfirmasi akun, lalu masuk melalui tab Login Pemilik.'
      );
      setAuthTab('cloud_login');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mendaftarkan akun baru.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await loginWithCredentials({ username, password });
      onAuthenticated(res.data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLocalSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setErrorMsg('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await setupOwnerAccount({
        username,
        displayName,
        storeName,
        password,
        restoreBackup: backupFileInfo?.rawPayload,
      });
      onAuthenticated(res.data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat akun pemilik.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderBackupRestorePicker = () => (
    <div className="pt-1 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2">
      <input
        ref={backupInputRef}
        type="file"
        accept="application/json,.json"
        onChange={handleSelectBackupFile}
        className="hidden"
      />
      {backupFileInfo ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/70 dark:bg-teal-950/30 px-3 py-2 text-xs text-teal-800 dark:text-teal-200">
          <div className="min-w-0">
            <p className="font-semibold truncate">{backupFileInfo.fileName}</p>
            <p className="text-[11px] opacity-85">
              Siap pulihkan {backupFileInfo.productsCount} barang &amp;{' '}
              {backupFileInfo.transactionsCount} transaksi
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBackupFileInfo(null)}
            aria-label="Batalkan file backup"
            className="p-1 rounded-lg hover:bg-teal-100 dark:hover:bg-teal-900/50"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => backupInputRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-300 bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Punya file backup (.json)? Pulihkan sekaligus</span>
        </button>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F6F8] text-zinc-900 dark:bg-[#0B0E14] dark:text-zinc-100 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="w-full border-b border-zinc-200/80 bg-white/85 backdrop-blur-md dark:border-zinc-800/80 dark:bg-[#0E121A]/85">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="text-xl font-extrabold tracking-tight text-zinc-900 dark:text-white font-[var(--font-display)] whitespace-nowrap shrink-0">
            KasirNusa
          </span>
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-500 dark:text-zinc-400">
            <span className="whitespace-nowrap shrink-0">ISBN &amp; Lokasi Rak</span>
            <span className="whitespace-nowrap shrink-0">Multi-Satuan Grosir</span>
            <span className="whitespace-nowrap shrink-0">Harga Pelajar &amp; Instansi</span>
            <span className="whitespace-nowrap shrink-0">Bluetooth &amp; PDF</span>
          </nav>
          <button
            type="button"
            onClick={onToggleMode}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 whitespace-nowrap shrink-0 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {mode === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {mode === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
        {/* Left Auth Form Panel */}
        <div className="lg:col-span-6 flex flex-col justify-center space-y-7">
          <div className="space-y-3">
            <p className="text-sm font-semibold text-brand-700 dark:text-brand-500">
              {needsSetup ? 'Setup Awal Toko Buku & ATK' : storeTitle}
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-zinc-950 dark:text-white leading-[1.12] [text-wrap:balance]">
              {needsSetup
                ? 'Mulai operasional toko buku & ATK lebih cepat.'
                : 'Masuk ke ruang kerja kasir modern Anda.'}
            </h1>
            <p className="text-sm sm:text-base text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
              {needsSetup
                ? 'Daftarkan akun Pemilik Toko menggunakan Email & Kata Sandi untuk mengelola katalog ISBN, penjualan eceran maupun pak/lusin/rim, pembelian distributor, dan stok opname per rak.'
                : 'Pemilik Toko dapat masuk atau mendaftar dengan Email & Kata Sandi. Staf kasir dan gudang dapat masuk lewat tab Staf / Kasir.'}
            </p>
          </div>

          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-6 sm:p-7 max-w-md w-full space-y-5">
            {checking ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400 py-8 text-center">
                Menyiapkan halaman masuk...
              </p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => switchTab('cloud_login')}
                    className={`px-2 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      authTab === 'cloud_login'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-xs'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    Login Pemilik
                  </button>
                  <button
                    type="button"
                    onClick={() => switchTab('cloud_register')}
                    className={`px-2 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      authTab === 'cloud_register'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-xs'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    Daftar Pemilik
                  </button>
                  <button
                    type="button"
                    onClick={() => switchTab('staff_login')}
                    className={`px-2 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      authTab === 'staff_login'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-xs'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    Staf / Kasir
                  </button>
                </div>

                {infoMsg && (
                  <div className="flex items-start gap-2 text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-xl px-3.5 py-2.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                    <span>{infoMsg}</span>
                  </div>
                )}

                {/* TAB 1: LOGIN PEMILIK (SUPABASE AUTH EMAIL & PASSWORD) */}
                {authTab === 'cloud_login' && (
                  <form onSubmit={handleSupabaseLogin} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Email Pemilik Toko
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="pemilik@tokoanda.com"
                          className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Kata Sandi
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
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
                          aria-label="Tampilkan sandi"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {needsSetup && renderBackupRestorePicker()}

                    {errorMsg && (
                      <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5">
                        {errorMsg}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl transition-all duration-150 disabled:opacity-60"
                    >
                      <span>{submitting ? 'Memverifikasi...' : 'Masuk Sebagai Pemilik'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-zinc-100 dark:border-zinc-800/80 text-xs text-zinc-500 dark:text-zinc-400">
                      <span>Belum punya akun pemilik?</span>
                      <button
                        type="button"
                        onClick={() => switchTab('cloud_register')}
                        className="font-semibold text-brand-700 dark:text-brand-400 hover:underline whitespace-nowrap"
                      >
                        Daftar Pemilik Baru
                      </button>
                    </div>
                  </form>
                )}

                {/* TAB 2: DAFTAR PEMILIK BARU (SUPABASE AUTH EMAIL & PASSWORD) */}
                {authTab === 'cloud_register' && (
                  <form onSubmit={handleSupabaseRegister} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Nama Toko Buku &amp; ATK *
                      </label>
                      <input
                        required
                        maxLength={100}
                        value={storeName}
                        onChange={(e) => setStoreName(e.target.value)}
                        placeholder="Contoh: Toko Buku & ATK Pelita Ilmu"
                        className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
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
                      <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                        Alamat Email *
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="pemilik@tokoanda.com"
                          className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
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
                        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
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

                    <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showPassword}
                        onChange={(e) => setShowPassword(e.target.checked)}
                        className="rounded border-zinc-300 dark:border-zinc-700 text-brand-700 focus:ring-brand-600"
                      />
                      Tampilkan kata sandi
                    </label>

                    {needsSetup && renderBackupRestorePicker()}

                    {errorMsg && (
                      <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5">
                        {errorMsg}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl transition-all duration-150 disabled:opacity-60"
                    >
                      <span>
                        {submitting
                          ? 'Mendaftarkan Akun...'
                          : backupFileInfo
                            ? 'Daftar & Pulihkan Data Toko'
                            : 'Daftar Pemilik & Masuk'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-zinc-100 dark:border-zinc-800/80 text-xs text-zinc-500 dark:text-zinc-400">
                      <span>Sudah punya akun pemilik?</span>
                      <button
                        type="button"
                        onClick={() => switchTab('cloud_login')}
                        className="font-semibold text-brand-700 dark:text-brand-400 hover:underline whitespace-nowrap"
                      >
                        Login Pemilik
                      </button>
                    </div>
                  </form>
                )}

                {/* TAB 3: STAF / KASIR LOGIN (USERNAME & PASSWORD VIA SUPABASE RPC) */}
                {authTab === 'staff_login' &&
                  (needsSetup && !supabaseReady ? (
                    <form onSubmit={handleLocalSetup} className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          Nama Toko Buku &amp; ATK *
                        </label>
                        <input
                          required
                          maxLength={100}
                          value={storeName}
                          onChange={(e) => setStoreName(e.target.value)}
                          placeholder="Contoh: Toko Buku & ATK Pelita Ilmu"
                          className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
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
                        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          Username Login *
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            required
                            minLength={3}
                            maxLength={40}
                            autoComplete="username"
                            value={username}
                            onChange={(e) =>
                              setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))
                            }
                            placeholder="admin"
                            className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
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
                          <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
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

                      <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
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
                        <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5">
                          {errorMsg}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl transition-all duration-150 disabled:opacity-60"
                      >
                        <span>
                          {submitting
                            ? 'Menyiapkan Toko...'
                            : backupFileInfo
                              ? 'Buat Akun Lokal & Pulihkan Data'
                              : 'Buat Akun Lokal (Mode Offline)'}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleStaffLogin} className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          Username Staf / Kasir
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            required
                            autoComplete="username"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            placeholder="Masukkan username staf / kasir"
                            className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:bg-white dark:focus:bg-zinc-950 focus:outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-600/10 transition-all"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          Kata Sandi
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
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
                            aria-label="Tampilkan sandi"
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {errorMsg && (
                        <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5">
                          {errorMsg}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl transition-all duration-150 disabled:opacity-60"
                      >
                        <span>{submitting ? 'Memverifikasi...' : 'Masuk Sebagai Staf / Kasir'}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>

                      <p className="text-xs text-zinc-500 dark:text-zinc-400 pt-2.5 border-t border-zinc-100 dark:border-zinc-800/80">
                        Belum memiliki akun staf? Hubungi Pemilik Toko untuk pendaftaran username dan
                        level hak akses Anda di menu Pengaturan &gt; Staf.
                      </p>
                    </form>
                  ))}
              </>
            )}
          </div>
        </div>

        {/* Right Editorial Studio Image */}
        <div className="lg:col-span-6 flex">
          <div className="relative w-full rounded-2xl overflow-hidden border border-zinc-200/80 dark:border-zinc-800 bg-zinc-900 min-h-[340px] lg:h-full">
            {!imgFailed ? (
              <img
                src={heroCounterImage}
                alt="Meja kasir Toko Buku dan ATK KasirNusa"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-10 bg-zinc-900 text-zinc-200 gap-3">
                <BookOpen className="w-10 h-10 text-brand-500" />
                <p className="text-base font-semibold">Terminal Kasir Toko Buku &amp; ATK</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent flex flex-col justify-end p-7 sm:p-9">
              <p className="text-xs font-semibold text-teal-300">
                Toko Buku · Fotokopi · Grosir ATK
              </p>
              <p className="text-xl sm:text-2xl font-bold text-white mt-1.5 max-w-md leading-snug font-[var(--font-display)]">
                Scan ISBN, jual satuan maupun pak/lusin/rim dalam satu sentuhan, cetak Bluetooth,
                dan audit stok per rak.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
