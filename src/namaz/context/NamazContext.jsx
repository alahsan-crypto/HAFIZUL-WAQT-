/* eslint-disable react/prop-types, react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getSupabaseClient } from "../../supabaseClient";
import { DEFAULT_SETTINGS } from "../lib/prayer";
import { langMeta, translate } from "../i18n";

const NamazContext = createContext(null);
const GUEST_KEY = "namaz-guest-v1";
const UI_KEY = "namaz-ui-v1";

export const FALLBACK_LOCATION = {
  id: "default", label: "ঢাকা", city: "Dhaka", district: "Dhaka", division: "Dhaka", country: "Bangladesh",
  country_code: "BD", latitude: 23.8103, longitude: 90.4125, timezone: "Asia/Dhaka", source: "manual", isFallback: true,
};

const readJSON = (key, fallback) => {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
};
const writeJSON = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } };

export const locationKey = (loc) =>
  loc ? `${(loc.country_code || "XX").toUpperCase()}-${String(loc.district || loc.city || loc.label || "").toLowerCase().replace(/\s+/g, "-")}` : null;

export function NamazProvider({ children }) {
  const [supabase, setSupabase] = useState(null);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState(null);
  const [roles, setRoles] = useState([]);
  const [managedMosques, setManagedMosques] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const [profile, setProfile] = useState(null);
  const [ui, setUi] = useState(() => readJSON(UI_KEY, { lang: "bn", theme: "system" }));
  const [guest, setGuest] = useState(() => readJSON(GUEST_KEY, { settings: {}, locations: [] }));
  const [dbSettings, setDbSettings] = useState(null);
  const [dbLocations, setDbLocations] = useState([]);
  const [platform, setPlatform] = useState({});
  const [overrides, setOverrides] = useState([]);
  const [unread, setUnread] = useState(0);

  const user = session?.user || null;

  // ---- Supabase client + session ----
  useEffect(() => {
    let unsub = null;
    let alive = true;
    (async () => {
      const client = await getSupabaseClient();
      if (!alive) return;
      setSupabase(client);
      if (client) {
        const { data } = await client.auth.getSession();
        if (alive) setSession(data.session);
        const { data: sub } = client.auth.onAuthStateChange((_e, s) => setSession(s));
        unsub = () => sub?.subscription?.unsubscribe();
      }
      if (alive) setReady(true);
    })();
    return () => { alive = false; unsub?.(); };
  }, []);

  // ---- Public platform data ----
  useEffect(() => {
    if (!supabase) return;
    (async () => {
      const [{ data: ps }, { data: ov }] = await Promise.all([
        supabase.from("platform_settings").select("key,value"),
        supabase.from("prayer_time_overrides").select("*").eq("is_active", true),
      ]);
      if (ps) setPlatform(Object.fromEntries(ps.map((r) => [r.key, r.value])));
      if (ov) setOverrides(ov);
    })();
  }, [supabase]);

  // ---- Per-user data ----
  const loadUserData = useCallback(async () => {
    if (!supabase || !user) { setRoles([]); setManagedMosques([]); setProfile(null); setDbSettings(null); setDbLocations([]); return; }
    const [r, p, s, l, mm] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", user.id),
      supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      supabase.from("prayer_settings").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("user_locations").select("*").eq("user_id", user.id).order("created_at"),
      // Mosques this user may manage (adhan / jamaat times) without being an admin.
      supabase.from("mosque_managers").select("mosque_id").eq("user_id", user.id),
    ]);
    setRoles((r.data || []).map((x) => x.role));
    setManagedMosques((mm.data || []).map((x) => x.mosque_id));
    setLoadedFor(user.id);
    setProfile(p.data || null);
    setDbSettings(s.data || null);
    setDbLocations(l.data || []);
    if (p.data?.preferred_language && !readJSON(UI_KEY, null)?.langChosen) {
      setUi((u) => ({ ...u, lang: p.data.preferred_language }));
    }
    supabase.rpc("touch_last_seen").then(() => {}, () => {});
  }, [supabase, user]);

  useEffect(() => { loadUserData(); }, [loadUserData]);

  // ---- Unread notification count (+ realtime) ----
  const refreshUnread = useCallback(async () => {
    if (!supabase || !user) { setUnread(0); return; }
    const { count } = await supabase.from("in_app_notifications").select("id", { count: "exact", head: true })
      .eq("user_id", user.id).is("read_at", null).is("deleted_at", null);
    setUnread(count || 0);
  }, [supabase, user]);

  useEffect(() => {
    refreshUnread();
    if (!supabase || !user) return undefined;
    const ch = supabase.channel(`inapp-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "in_app_notifications", filter: `user_id=eq.${user.id}` }, refreshUnread)
      .subscribe();
    const iv = setInterval(refreshUnread, 60000);
    return () => { supabase.removeChannel(ch); clearInterval(iv); };
  }, [supabase, user, refreshUnread]);

  // ---- UI prefs ----
  useEffect(() => writeJSON(UI_KEY, ui), [ui]);
  const setLang = (lang) => {
    setUi((u) => ({ ...u, lang, langChosen: true }));
    if (supabase && user) supabase.from("profiles").update({ preferred_language: lang }).eq("id", user.id).then(() => {});
  };
  const setTheme = (theme) => {
    setUi((u) => ({ ...u, theme }));
    if (supabase && user) supabase.from("profiles").update({ theme }).eq("id", user.id).then(() => {});
  };
  const [systemDark, setSystemDark] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return undefined;
    const h = (e) => setSystemDark(e.matches);
    mq.addEventListener?.("change", h);
    return () => mq.removeEventListener?.("change", h);
  }, []);
  const isDark = ui.theme === "dark" || (ui.theme === "system" && systemDark);

  // ---- Settings & locations (DB when signed in, browser storage otherwise) ----
  useEffect(() => writeJSON(GUEST_KEY, guest), [guest]);
  const platformDefaults = useMemo(() => platform.default_calculation || {}, [platform.default_calculation]);
  const settings = useMemo(() => {
    const src = user ? dbSettings || {} : guest.settings || {};
    return { ...DEFAULT_SETTINGS, ...platformDefaults, ...Object.fromEntries(Object.entries(src).filter(([, v]) => v !== null && v !== undefined)) };
  }, [user, dbSettings, guest.settings, platformDefaults]);

  const saveSettings = async (patch) => {
    const clean = { ...patch };
    if (user && supabase) {
      const { data, error } = await supabase.from("prayer_settings")
        .upsert({ user_id: user.id, ...clean }, { onConflict: "user_id" }).select().single();
      if (error) throw error;
      setDbSettings(data);
    } else {
      setGuest((g) => ({ ...g, settings: { ...g.settings, ...clean } }));
    }
  };

  const locations = user ? dbLocations : guest.locations || [];
  const platformDefaultLocation = platform.default_location ? { ...FALLBACK_LOCATION, ...platform.default_location, id: "default", isFallback: true } : FALLBACK_LOCATION;
  const activeLocation = locations.find((l) => l.is_default) || locations[0] || platformDefaultLocation;
  const locationChosen = locations.length > 0;

  const addLocation = async (loc, makeDefault = true) => {
    const row = {
      label: loc.label, source: loc.source, latitude: Number(loc.latitude), longitude: Number(loc.longitude),
      city: loc.city || null, district: loc.district || null, division: loc.division || null,
      country: loc.country || null, country_code: loc.country_code || null, timezone: loc.timezone,
    };
    if (user && supabase) {
      const { data, error } = await supabase.from("user_locations").insert({ ...row, user_id: user.id, is_default: false }).select().single();
      if (error) throw error;
      if (makeDefault) await supabase.rpc("set_default_location", { _location: data.id });
      await loadUserData();
      return data;
    }
    const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
    setGuest((g) => ({
      ...g,
      locations: [...(g.locations || []).map((l) => (makeDefault ? { ...l, is_default: false } : l)), { ...row, id, is_default: makeDefault || !(g.locations || []).length }],
    }));
    return { ...row, id };
  };

  const setDefaultLocation = async (id) => {
    if (user && supabase) {
      const { error } = await supabase.rpc("set_default_location", { _location: id });
      if (error) throw error;
      await loadUserData();
    } else {
      setGuest((g) => ({ ...g, locations: g.locations.map((l) => ({ ...l, is_default: l.id === id })) }));
    }
  };

  const removeLocation = async (id) => {
    if (user && supabase) {
      const { error } = await supabase.from("user_locations").delete().eq("id", id);
      if (error) throw error;
      await loadUserData();
    } else {
      setGuest((g) => ({ ...g, locations: g.locations.filter((l) => l.id !== id) }));
    }
  };

  const signOut = async () => { if (supabase) await supabase.auth.signOut(); setSession(null); };

  const t = useCallback((key) => translate(ui.lang, key), [ui.lang]);
  const meta = langMeta(ui.lang);
  const timeZone = settings.timezone_override || activeLocation.timezone || "Asia/Dhaka";
  const prayerOpts = useMemo(() => ({
    latitude: activeLocation.latitude, longitude: activeLocation.longitude, timeZone, settings, overrides,
    locationKey: locationKey(activeLocation),
  }), [activeLocation, timeZone, settings, overrides]);

  const value = {
    supabase, ready, configured: Boolean(supabase), session, user, profile, roles, managedMosques, userLoaded: Boolean(user && loadedFor === user.id),
    emailVerified: Boolean(user?.email_confirmed_at || user?.confirmed_at),
    // Only the super admin is an admin (the database enforces the same via is_admin()).
    isAdmin: roles.includes("super_admin"), isSuperAdmin: roles.includes("super_admin"),
    lang: ui.lang, setLang, theme: ui.theme, setTheme, isDark, t, locale: meta.locale, dir: meta.dir,
    settings, saveSettings, locations, activeLocation, locationChosen, addLocation, setDefaultLocation, removeLocation,
    platform, overrides, prayerOpts, timeZone, unread, refreshUnread, reloadUser: loadUserData, signOut,
  };
  return <NamazContext.Provider value={value}>{children}</NamazContext.Provider>;
}

/** Same as useNamaz, but null outside the provider (e.g. the site error page). */
export const useNamazOptional = () => useContext(NamazContext);

export const useNamaz = () => {
  const ctx = useContext(NamazContext);
  if (!ctx) throw new Error("useNamaz must be used inside NamazProvider");
  return ctx;
};
