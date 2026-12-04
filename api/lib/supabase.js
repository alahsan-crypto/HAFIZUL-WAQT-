import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

let _client = null;
let _logged = false;

export function isSupabaseConfigured() {
  return Boolean(supabaseUrl && supabaseKey);
}

export function getSupabase() {
  if (!isSupabaseConfigured()) {
    if (!_logged) {
      console.warn("[API] Supabase credentials (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) not found. Operating with fallback storage.");
      _logged = true;
    }
    return null;
  }
  if (!_client) {
    _client = createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    const keyType = process.env.SUPABASE_SERVICE_ROLE_KEY ? "service_role" : "anon";
    console.info(`[API] Supabase PostgreSQL connection initialized (${keyType} key).`);
  }
  return _client;
}

export async function dbGetSetting(key) {
  const client = getSupabase();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from("site_settings")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    if (error) {
      console.warn(`[Supabase] Read site_settings.${key} failed:`, error.message);
      return null;
    }
    return data?.value ?? null;
  } catch (err) {
    console.warn(`[Supabase] Read error for ${key}:`, err.message);
    return null;
  }
}

export function hasServiceRoleKey() {
  return Boolean(supabaseUrl && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

// Without the service-role key, writes run as the signed-in admin so the
// database's own row-level security (public.is_admin()) decides.
function clientForWrite(accessToken) {
  if (hasServiceRoleKey() || !accessToken || !supabaseUrl || !process.env.SUPABASE_ANON_KEY) return getSupabase();
  return createClient(supabaseUrl, process.env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export async function dbSetSetting(key, value, accessToken) {
  const client = clientForWrite(accessToken);
  if (!client) return false;
  try {
    const { error } = await client
      .from("site_settings")
      .upsert(
        {
          key,
          value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
    if (error) {
      console.error(`[Supabase] Upsert site_settings.${key} error:`, error.message);
      throw new Error(`Supabase সংরক্ষণ ব্যর্থ: ${error.message}`);
    }
    return true;
  } catch (err) {
    console.error(`[Supabase] Save error for ${key}:`, err.message);
    throw err;
  }
}
