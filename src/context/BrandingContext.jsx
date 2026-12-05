/* eslint-disable react/prop-types, react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import localforage from "localforage";
import { BRAND } from "../../shared/brand.js";
import { getApiUrl } from "../utils/apiConfig";
import { getSupabaseClient } from "../supabaseClient";
import {
  DEFAULT_ABOUT,
  DEFAULT_BRANDING,
  DEFAULT_CONTACT,
  DEFAULT_FAQS,
  DEFAULT_HOW_IT_WORKS,
  DEFAULT_SLIDES,
  DEFAULT_TEAM,
  DEFAULT_TESTIMONIALS,
  hasDonationContent,
  sanitizeSiteSettings,
} from "../../shared/siteContent.js";

export {
  DEFAULT_ABOUT,
  DEFAULT_BRANDING,
  DEFAULT_CONTACT,
  DEFAULT_FAQS,
  DEFAULT_HOW_IT_WORKS,
  DEFAULT_SLIDES,
  DEFAULT_TEAM,
  DEFAULT_TESTIMONIALS,
  hasDonationContent,
};

export const STORAGE_KEYS = {
  SETTINGS: "alahsan-branding-settings",
};

const cache = (value) => {
  try { localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(value)); } catch { /* quota */ }
  localforage.setItem(STORAGE_KEYS.SETTINGS, value).catch(() => {});
};

const hasCachedSettings = () => {
  if (typeof window === "undefined") return true;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    return Boolean(raw && raw.length > 10);
  } catch {
    return true;
  }
};

const loadInitialSettings = () => {
  if (typeof window === "undefined") return DEFAULT_BRANDING;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (raw) return sanitizeSiteSettings(JSON.parse(raw));
  } catch { /* ignore broken cache */ }
  return DEFAULT_BRANDING;
};

// The signed-in user's Supabase access token; the API verifies it server-side.
async function getAccessToken() {
  const client = await getSupabaseClient();
  if (!client) return "";
  const { data } = await client.auth.getSession();
  let session = data?.session;
  if (session?.expires_at && session.expires_at * 1000 < Date.now() + 60_000) {
    const refreshed = await client.auth.refreshSession();
    session = refreshed.data?.session || session;
  }
  return session?.access_token || "";
}

const BrandingContext = createContext(null);

export function BrandingProvider({ children }) {
  const [settings, setSettings] = useState(loadInitialSettings);
  const [isInitialLoading, setIsInitialLoading] = useState(() => !hasCachedSettings());

  const fetchServerSettings = useCallback(async () => {
    const response = await fetch(getApiUrl("public-settings"), { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const value = await response.json();
    const next = sanitizeSiteSettings(value);
    setSettings(next);
    cache(next);
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    const safetyTimer = setTimeout(() => active && setIsInitialLoading(false), 2500);
    fetchServerSettings()
      .catch(() => { /* keep cached or default content */ })
      .finally(() => active && setIsInitialLoading(false));
    return () => {
      active = false;
      clearTimeout(safetyTimer);
    };
  }, [fetchServerSettings]);

  useEffect(() => {
    const hex = /^#[0-9a-f]{6}$/i.test(settings.primaryColor || "") ? settings.primaryColor : BRAND.primary;
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");
    document.documentElement.style.setProperty("--site-primary", hex);
    document.documentElement.style.setProperty("--site-primary-rgb", rgb);
        if (!document.title || document.title === "HAFIZUL WAQT") document.title = BRAND.full;
  }, [settings.primaryColor, settings.siteName]);

  // Saves to the server first; the page only shows the change once the database has it.
  const saveSettings = useCallback(async (next) => {
    const token = await getAccessToken();
    if (!token) {
      throw new Error("অ্যাডমিন হিসেবে লগইন করা নেই। /login থেকে লগইন করে আবার চেষ্টা করুন।");
    }
    const res = await fetch(getApiUrl("save-content"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ content: sanitizeSiteSettings(next) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      throw new Error(data?.error || `সংরক্ষণ ব্যর্থ হয়েছে (HTTP ${res.status})।`);
    }
    const saved = sanitizeSiteSettings(data.settings);
    setSettings(saved);
    cache(saved);
    return saved;
  }, []);

  const value = useMemo(
    () => ({ settings, saveSettings, reloadSettings: fetchServerSettings, isInitialLoading }),
    [settings, saveSettings, fetchServerSettings, isInitialLoading]
  );

  if (isInitialLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-[#0B5D4B] to-[#053B33] text-white">
        <img src={BRAND.logoLarge} alt="" className="h-20 w-20 animate-pulse rounded-3xl shadow-2xl ring-1 ring-white/20" />
        <h2 className="mt-5 text-xl font-bold tracking-[0.2em]">{BRAND.name}</h2>
        <p className="font-arabic mt-1 text-lg text-amber-200" dir="rtl" lang="ar">{BRAND.arabic}</p>
        <p className="mt-3 text-xs text-emerald-100/80">লোড হচ্ছে… · Loading…</p>
      </div>
    );
  }

  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding() {
  const ctx = useContext(BrandingContext);
  if (!ctx) throw new Error("useBranding must be used within BrandingProvider");
  return ctx;
}
