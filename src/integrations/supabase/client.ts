import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

// Project configured at build time (Railway variables VITE_SUPABASE_URL /
// VITE_SUPABASE_PUBLISHABLE_KEY). No hard-coded fallback: the previous project
// was deleted and silently pointing at it made Watch Party fail without error.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);

if (!isSupabaseConfigured) {
  console.error('[Netfly] Supabase non configuré : Watch Party indisponible.');
}

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = createClient<Database>(
  SUPABASE_URL || 'https://invalid.supabase.co',
  SUPABASE_PUBLISHABLE_KEY || 'missing',
  {
    auth: {
      storage: localStorage,
      persistSession: true,
      autoRefreshToken: true,
    },
  },
);
