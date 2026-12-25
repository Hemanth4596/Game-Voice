import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured } from '../utils/constants';

let cachedClient: SupabaseClient | null = null;

/**
 * Returns the singleton Supabase client using ONLY frontend-safe env variables
 * (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY).
 * Never pass service-role keys or database secrets here.
 */
export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local.',
    );
  }

  if (!cachedClient) {
    cachedClient = createClient(
      import.meta.env.VITE_SUPABASE_URL.trim(),
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY.trim(),
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
        realtime: {
          params: {
            eventsPerSecond: 10,
          },
        },
      },
    );

    // Keep Realtime WebSocket JWT synchronized whenever anonymous auth signs in or refreshes.
    cachedClient.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) {
        void cachedClient?.realtime.setAuth(session.access_token);
      }
    });
  }

  return cachedClient;
}
