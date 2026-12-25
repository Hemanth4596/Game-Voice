import type { Session, User } from '@supabase/supabase-js';
import { getSupabaseClient } from '../lib/supabase';

/**
 * Returns the current persisted guest session if present.
 */
export async function getCurrentSession(): Promise<Session | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    throw new Error(`Authentication check failed: ${error.message}`);
  }
  return data.session;
}

/**
 * Ensures an authenticated anonymous guest session exists.
 * Reuses persisted sessions across page refreshes.
 */
export async function ensureAnonymousSession(): Promise<User> {
  const existing = await getCurrentSession();
  if (existing?.user) {
    return existing.user;
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user) {
    throw new Error(
      error?.message ??
        'Could not create a guest session. Verify Anonymous Sign-Ins are enabled in Supabase.',
    );
  }

  return data.user;
}
