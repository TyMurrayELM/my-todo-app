// todo-mcp: lets Claude manage tabs.day to-dos through a custom connector.
// A Supabase Edge Function speaking MCP over Streamable HTTP.
//
// Deploy with JWT checking at the gateway turned off (see supabase/config.toml):
// this function checks the sign-in token itself, and the gateway has to let the
// first, signed-out request through so Claude can find the sign-in page.

import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { readSettings } from './auth.ts';
import { createFetchHandler } from './http.ts';
import { isTimeZone } from './lib/dates.ts';

const env = (name: string) => Deno.env.get(name);

// The project's public (anon) key: safe to hold, it only opens what the
// database's row rules allow. The new-style publishable key is used when the
// project has one, so this keeps working after the old anon key is retired.
const publicKey = (): string => {
  try {
    const named = JSON.parse(env('SUPABASE_PUBLISHABLE_KEYS') || '{}');
    if (typeof named.default === 'string' && named.default) return named.default;
  } catch {
    // fall through
  }
  return env('SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_ANON_KEY') || '';
};

const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

Deno.serve(
  createFetchHandler({
    settings: () => {
      if (!publicKey()) return { problem: 'The project public key is not available.' };
      return readSettings(env, isTimeZone);
    },

    // Supabase checks the token: against the project's signing keys when it
    // has them, otherwise by asking the sign-in server.
    verifyToken: async (token) => {
      const supabase = createClient(env('SUPABASE_URL')!, publicKey(), { auth: noSession });
      const { data, error } = await supabase.auth.getClaims(token);
      const claims = data?.claims;
      if (error || !claims?.sub) return null;
      if (claims.role !== 'authenticated' || claims.is_anonymous) return null;
      return { userId: claims.sub, email: claims.email };
    },

    // Every read and write runs as the signed-in user, under the database's
    // row rules. No service role key is used.
    makeDb: (token) =>
      createClient(env('SUPABASE_URL')!, publicKey(), {
        auth: noSession,
        global: { headers: { Authorization: `Bearer ${token}` } },
      }),
  })
);
