import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export const SUPABASE_STORE_ID = 'kasirnusa_main';
export const SUPABASE_STORAGE_BUCKET = 'kasirnusa-files';

export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
}

export function getSupabaseEnvConfig(): SupabaseEnvConfig {
  return {
    url: (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim(),
    anonKey: (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim(),
    serviceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  };
}

export function isSupabaseConfigured(): boolean {
  const cfg = getSupabaseEnvConfig();
  return Boolean(cfg.url && cfg.anonKey);
}

export function createSupabaseServerClient(userAccessToken?: string): SupabaseClient {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('SUPABASE_URL dan SUPABASE_ANON_KEY belum dikonfigurasi di environment variables.');
  }

  // Prefer service role key on server when configured; otherwise use anon key + caller's Supabase JWT
  const key = cfg.serviceRoleKey || cfg.anonKey;
  const headers: Record<string, string> = {};
  if (!cfg.serviceRoleKey && userAccessToken) {
    headers.Authorization = `Bearer ${userAccessToken}`;
  }

  return createClient(cfg.url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: Object.keys(headers).length > 0 ? { headers } : undefined,
  });
}

export async function verifySupabaseAccessToken(accessToken: string): Promise<User | null> {
  if (!isSupabaseConfigured() || !accessToken) return null;
  try {
    const client = createSupabaseServerClient();
    const { data, error } = await client.auth.getUser(accessToken);
    if (error || !data?.user) {
      return null;
    }
    return data.user;
  } catch (err) {
    console.error('Supabase token verification failed:', err);
    return null;
  }
}

export interface UploadedStorageFile {
  name: string;
  path: string;
  folder: string;
  size: number;
  contentType: string;
  createdAt: string;
}

const ALLOWED_EXTENSIONS = new Set(['.json', '.xlsx', '.csv', '.pdf', '.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_FOLDERS = new Set(['backups', 'imports', 'attachments']);

export function sanitizeStorageFileName(rawName: string): string {
  const base = rawName.replace(/^.*[\\/]/, '').trim() || 'file.json';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  const dotIdx = cleaned.lastIndexOf('.');
  const ext = dotIdx >= 0 ? cleaned.slice(dotIdx).toLowerCase() : '';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Format file tidak didukung. Gunakan JSON, XLSX, CSV, PDF, atau gambar (PNG/JPG/WEBP).');
  }
  return cleaned;
}

export async function uploadFileToSupabaseStorage(params: {
  folder: string;
  fileName: string;
  contentBase64: string;
  contentType: string;
  userAccessToken?: string;
}): Promise<UploadedStorageFile> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase Storage belum aktif (SUPABASE_URL & SUPABASE_ANON_KEY belum diisi).');
  }

  const safeFolder = ALLOWED_FOLDERS.has(params.folder) ? params.folder : 'attachments';
  const safeName = sanitizeStorageFileName(params.fileName);
  const buffer = Buffer.from(params.contentBase64, 'base64');

  if (buffer.length === 0) {
    throw new Error('File kosong tidak dapat diunggah.');
  }
  if (buffer.length > 10 * 1024 * 1024) {
    throw new Error('Ukuran file maksimal 10 MB.');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const objectPath = `stores/${SUPABASE_STORE_ID}/${safeFolder}/${stamp}-${safeName}`;
  const client = createSupabaseServerClient(params.userAccessToken);

  const { error } = await client.storage
    .from(SUPABASE_STORAGE_BUCKET)
    .upload(objectPath, buffer, {
      contentType: params.contentType || 'application/octet-stream',
      upsert: false,
    });

  if (error) {
    console.error('Supabase Storage upload error:', error);
    throw new Error('Gagal mengunggah file ke Supabase Storage.', { cause: error });
  }

  return {
    name: `${stamp}-${safeName}`,
    path: objectPath,
    folder: safeFolder,
    size: buffer.length,
    contentType: params.contentType || 'application/octet-stream',
    createdAt: new Date().toISOString(),
  };
}

export async function listSupabaseStorageFiles(params: {
  folder: string;
  userAccessToken?: string;
}): Promise<UploadedStorageFile[]> {
  if (!isSupabaseConfigured()) return [];
  const safeFolder = ALLOWED_FOLDERS.has(params.folder) ? params.folder : 'backups';
  const prefix = `stores/${SUPABASE_STORE_ID}/${safeFolder}`;
  const client = createSupabaseServerClient(params.userAccessToken);

  const { data, error } = await client.storage
    .from(SUPABASE_STORAGE_BUCKET)
    .list(prefix, { limit: 30, sortBy: { column: 'created_at', order: 'desc' } });

  if (error) {
    console.error('Supabase Storage list error:', error);
    return [];
  }

  return (data || [])
    .filter((f) => f.name && !f.name.startsWith('.'))
    .map((f) => ({
      name: f.name,
      path: `${prefix}/${f.name}`,
      folder: safeFolder,
      size: Number((f.metadata as { size?: number } | null)?.size) || 0,
      contentType: String((f.metadata as { mimetype?: string } | null)?.mimetype || 'application/octet-stream'),
      createdAt: f.created_at || new Date().toISOString(),
    }));
}

export async function downloadSupabaseStorageJson(params: {
  objectPath: string;
  userAccessToken?: string;
}): Promise<Record<string, unknown>> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase Storage belum aktif.');
  }
  const normalized = params.objectPath.replace(/^\/+/, '');
  const expectedPrefix = `stores/${SUPABASE_STORE_ID}/`;
  if (!normalized.startsWith(expectedPrefix) || normalized.includes('..')) {
    throw new Error('Lokasi file tidak valid.');
  }

  const client = createSupabaseServerClient(params.userAccessToken);
  const { data, error } = await client.storage
    .from(SUPABASE_STORAGE_BUCKET)
    .download(normalized);

  if (error || !data) {
    console.error('Supabase Storage download error:', error);
    throw new Error('Gagal mengunduh file dari Supabase Storage.', { cause: error });
  }

  const text = await data.text();
  return JSON.parse(text) as Record<string, unknown>;
}
