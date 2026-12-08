import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let initPromise: Promise<SupabaseClient | null> | null = null;
let supabaseConfiguredFlag = false;

export interface PublicSupabaseConfig {
  enabled: boolean;
  url: string;
  anonKey: string;
}

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (cachedClient) return cachedClient;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const buildUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
    const buildAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

    let url = buildUrl;
    let anonKey = buildAnonKey;

    if (!url || !anonKey) {
      try {
        const res = await fetch('/api/auth/config');
        if (res.ok) {
          const cfg = (await res.json()) as Partial<PublicSupabaseConfig>;
          if (cfg.enabled && cfg.url && cfg.anonKey) {
            url = cfg.url.trim();
            anonKey = cfg.anonKey.trim();
          }
        }
      } catch {
        // Fallback silently when server config cannot be reached
      }
    }

    if (!url || !anonKey) {
      supabaseConfiguredFlag = false;
      return null;
    }

    supabaseConfiguredFlag = true;
    cachedClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    return cachedClient;
  })();

  const result = await initPromise;
  if (!result) {
    initPromise = null;
  }
  return result;
}

export function isSupabaseClientConfigured(): boolean {
  return supabaseConfiguredFlag;
}
