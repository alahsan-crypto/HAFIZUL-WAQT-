/* eslint-disable react/prop-types, react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import localforage from "localforage";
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
    const hex = /^#[0-9a-f]{6}$/i.test(settings.primaryColor || "") ? settings.primaryColor : "#4A90E2";
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");
    document.documentElement.style.setProperty("--site-primary", hex);
    document.documentElement.style.setProperty("--site-primary-rgb", rgb);
    document.documentElement.lang = "bn";
    document.title = settings.siteName || "আল-আহসান নামাজ পোর্টাল";
  }, [settings.primaryColor, settings.siteName]);

  // Saves to the server first; the page only shows the change once the database has it.
  const saveSettings = useCallback(async (next) => {
    const token = await getAccessToken();
    if (!token) {
      throw new Error("অ্যাডমিন হিসেবে লগইন করা নেই। /namaz/login থেকে লগইন করে আবার চেষ্টা করুন।");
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
      <div className="min-h-screen flex flex-col items-center justify-center bg-white text-gray-800">
        <div className="flex flex-col items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center shadow-lg text-white">
            <svg className="w-8 h-8 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
            </svg>
          </div>
          <div className="text-center">
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">আল-আহসান নামাজ পোর্টাল</h2>
            <p className="text-xs text-gray-500 mt-1">তথ্য লোড হচ্ছে...</p>
          </div>
        </div>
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
