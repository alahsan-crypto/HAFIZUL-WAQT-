import crypto from "crypto";
import { isSupabaseConfigured, getSupabase, dbGetSetting, dbSetSetting } from "./supabase.js";
import { sanitizeSiteSettings, DEFAULT_BRANDING } from "../../shared/siteContent.js";

/**
 * API for the public website of the HAFIZUL WAQT.
 *
 *   GET  /api?action=public-settings     site content (home, about, contact, footer, menu labels)
 *   GET  /api?action=public-auth-config  Supabase URL + anon key for the browser
 *   POST /api?action=save-content        save site content (super admin only)
 *
 * Everything else (prayer times, tracker, jamaat, reminders, contact messages)
 * talks to Supabase directly from the browser, protected by RLS.
 * The old donation, campaign, expense and password-login endpoints were removed.
 */

// The single Super Admin identity comes from server env (SUPER_ADMIN_EMAIL), not from code.
const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();

export function isAdminEmail(email) {
  if (!email || !SUPER_ADMIN_EMAIL) return false;
  return String(email).trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

// Kept for backward compatibility with older imports.
export const DEFAULT_NAMAZ_SETTINGS = DEFAULT_BRANDING;
export const sanitizeSettings = sanitizeSiteSettings;

// Verifies an HS256 token signed with ADMIN_SECRET_KEY (used by scripts / CI only).
export function verifyInternalToken(token) {
  const secret = process.env.ADMIN_SECRET_KEY || "";
  if (!secret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = crypto.createHmac("sha256", secret).update(`${parts[0]}.${parts[1]}`).digest();
  let given;
  try { given = Buffer.from(parts[2], "base64url"); } catch { return null; }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    if (header?.alg !== "HS256") return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    if (!payload?.exp || payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

// Identity comes only from the Authorization header. Client-sent emails or headers are never trusted.
// A caller is admin when the verified Supabase user is the super admin, either by
// SUPER_ADMIN_EMAIL or by the database's is_super_admin() (same rule as the portal admin panel).
async function verifyAdmin(authHeader) {
  if (!authHeader || typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "লগইন সেশন পাওয়া যায়নি। আবার লগইন করে চেষ্টা করুন।" };
  }
  const token = authHeader.slice(7).trim();

  const envSecret = process.env.ADMIN_SECRET_KEY;
  if (envSecret && token === envSecret) return { ok: true, email: SUPER_ADMIN_EMAIL || "admin-key" };

  const payload = verifyInternalToken(token);
  if (payload && payload.role === "admin" && isAdminEmail(payload.email)) return { ok: true, email: payload.email };

  const client = getSupabase();
  if (!client) {
    return { ok: false, status: 503, error: "সার্ভারে Supabase কনফিগার করা নেই (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)।" };
  }
  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user) {
      return { ok: false, status: 401, error: "লগইন সেশনের মেয়াদ শেষ। আবার লগইন করে চেষ্টা করুন।" };
    }
    const user = data.user;
    if (isAdminEmail(user.email)) return { ok: true, email: user.email };
    const { data: isSuper, error: rpcError } = await client.rpc("is_super_admin", { _user_id: user.id });
    if (!rpcError && isSuper === true) return { ok: true, email: user.email };
    return { ok: false, status: 403, error: "এই অ্যাকাউন্টের অ্যাডমিন অনুমতি নেই।" };
  } catch (err) {
    console.error("[API] verifyAdmin failed:", err?.message);
    return { ok: false, status: 401, error: "অ্যাডমিন যাচাই করা যায়নি। আবার লগইন করে চেষ্টা করুন।" };
  }
}

const NO_CACHE = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export async function handleApiRequest(req, res) {
  const isNode = Boolean(res && typeof res.status === "function");

  const send = (body, status = 200, customHeaders = {}) => {
    const defaultHeaders = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      ...customHeaders,
    };
    if (isNode) {
      for (const [key, val] of Object.entries(defaultHeaders)) {
        res.setHeader(key, val);
      }
      return res.status(status).json(body);
    }
    return new Response(JSON.stringify(body), {
      status,
      headers: defaultHeaders,
    });
  };

  const getMethod = () => req.method?.toUpperCase() || "GET";

  const getUrl = () => {
    if (isNode) {
      const host = req.headers?.host || "localhost";
      return new URL(req.url, `https://${host}`);
    }
    return new URL(req.url);
  };

  const getHeader = (name) => {
    if (isNode) {
      const val = req.headers?.[name.toLowerCase()];
      return Array.isArray(val) ? val[0] : val;
    }
    return req.headers?.get(name);
  };

  const parseBody = async () => {
    if (isNode) {
      if (req.body) {
        return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
      }
      return {};
    }
    try {
      return await req.json();
    } catch {
      return {};
    }
  };

  const method = getMethod();
  if (method === "OPTIONS") {
    if (isNode) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      return res.status(204).end();
    }
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    });
  }

  const url = getUrl();
  let action = url.searchParams.get("action");
  if (!action && isNode && req.query?.action) {
    action = req.query.action;
  }

  const useSupabase = isSupabaseConfigured();


  try {
    if (action === "public-auth-config" && method === "GET") {
      const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
      const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
      return send({ configured: Boolean(supabaseUrl && supabaseAnonKey), supabaseUrl, supabaseAnonKey });
    }

    // Android app (Trusted Web Activity) ownership proof, served at /.well-known/assetlinks.json.
    // ANDROID_CERT_SHA256 (optional, comma separated) overrides the APK signing fingerprint below;
    // a mismatch does not break the app, Android then shows a small address bar at the top.
    if (action === "assetlinks" && method === "GET") {
      const pkg = (process.env.ANDROID_PACKAGE || "org.alahsan.hafizulwaqt").trim();
      // Default: fingerprint of the release key used by the "Android APK" workflow (public, not a secret).
      const prints = (process.env.ANDROID_CERT_SHA256 || "F5:A9:78:D9:87:C2:CC:D3:CE:E6:C8:02:9A:09:76:83:FC:40:AC:C8:A9:E7:3C:E8:F0:AE:CD:BC:88:73:53:24").split(",").map((x) => x.trim().toUpperCase()).filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
      const fp = (v) => String(v || "").split(",").map((x) => x.trim().toUpperCase()).filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
      const entry = (name, sha) => ({ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: name, sha256_cert_fingerprints: sha } });
      const body = prints.length ? [entry(pkg, prints)] : [];
      // AL AHSAN MESSAGE (independent Messenger app): listed once its signing fingerprint is set on Vercel
      // (ANDROID_MESSAGE_CERT_SHA256, printed by the "AL AHSAN MESSAGE APK" workflow).
      const msgPrints = fp(process.env.ANDROID_MESSAGE_CERT_SHA256);
      if (msgPrints.length) body.push(entry((process.env.ANDROID_MESSAGE_PACKAGE || "bd.org.alahsan.message").trim(), msgPrints));
      return send(body, 200, { "Cache-Control": "public, max-age=300" });
    }

    if (action === "public-settings" && method === "GET") {
      const data = useSupabase ? await dbGetSetting("settings") : null;
      return send(sanitizeSiteSettings(data), 200, NO_CACHE);
    }

    if ((action === "save-content" || action === "save-settings") && method === "POST") {
      const auth = await verifyAdmin(getHeader("authorization"));
      if (!auth.ok) return send({ error: auth.error }, auth.status || 401);

      if (!useSupabase) {
        return send({ error: "সার্ভারে ডাটাবেস কনফিগার করা নেই, তাই পরিবর্তন সংরক্ষণ করা যাচ্ছে না। Vercel-এ SUPABASE_URL ও SUPABASE_SERVICE_ROLE_KEY যুক্ত করুন।" }, 503);
      }

      let input;
      try { input = await parseBody(); } catch { return send({ error: "অনুরোধের ডাটা সঠিক নয়।" }, 400); }
      const raw = input?.content || input?.settings || input?.value?.settings || input?.value || input || {};
      const settings = sanitizeSiteSettings(raw);

      try {
        await dbSetSetting("settings", settings, (getHeader("authorization") || "").slice(7).trim());
      } catch (dbErr) {
        return send({ error: dbErr?.message || "ডাটাবেসে সংরক্ষণ ব্যর্থ হয়েছে।" }, 500);
      }
      // Read back so the admin sees exactly what visitors will see.
      const saved = sanitizeSiteSettings(await dbGetSetting("settings"));
      return send({ success: true, settings: saved, value: saved }, 200, NO_CACHE);
    }

    return send({ error: "ঠিকানাটি পাওয়া যায়নি।" }, 404);
  } catch (error) {
    console.error("[API Error]", error);
    return send({ error: "সার্ভারে সাময়িক সমস্যা হয়েছে। আবার চেষ্টা করুন; প্রয়োজনে প্রশাসকের সঙ্গে যোগাযোগ করুন।" }, 500);
  }
}
