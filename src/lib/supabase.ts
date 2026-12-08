import { createClient, type SupabaseClient } from '@supabase/supabase-js';

declare const __KASIRNUSA_SUPABASE_URL__: string;
declare const __KASIRNUSA_SUPABASE_ANON_KEY__: string;

export const SUPABASE_STORE_ID = 'kasirnusa_main';
export const SUPABASE_STORAGE_BUCKET = 'kasirnusa-files';

let cachedClient: SupabaseClient | null = null;

function readPublicSupabaseEnv(): { url: string; anonKey: string } {
  const url = (
    import.meta.env.VITE_SUPABASE_URL ||
    (typeof __KASIRNUSA_SUPABASE_URL__ !== 'undefined' ? __KASIRNUSA_SUPABASE_URL__ : '') ||
    ''
  ).trim();

  const anonKey = (
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
    (typeof __KASIRNUSA_SUPABASE_ANON_KEY__ !== 'undefined' ? __KASIRNUSA_SUPABASE_ANON_KEY__ : '') ||
    ''
  ).trim();

  return { url, anonKey };
}

export function isSupabaseClientConfigured(): boolean {
  const { url, anonKey } = readPublicSupabaseEnv();
  return Boolean(url && anonKey);
}

export function getSupabaseClientSync(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  const { url, anonKey } = readPublicSupabaseEnv();
  if (!url || !anonKey) return null;

  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  return getSupabaseClientSync();
}
