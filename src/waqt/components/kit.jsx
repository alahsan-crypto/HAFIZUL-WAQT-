/* eslint-disable react/prop-types */
// HAFIZUL WAQT design pieces on top of the shared portal kit.
import { useEffect } from "react";
import { BRAND } from "../../../shared/brand.js";

export { Button, Card, Field, Notice, Spinner, Toggle, inputCls, useNow } from "../../namaz/components/ui";

export const Logo = ({ size = 40, withText = true, light = false, className = "" }) => (
  <span className={`inline-flex items-center gap-2.5 ${className}`}>
    <img src={BRAND.logo} alt="" width={size} height={size} className="shrink-0 rounded-xl shadow-sm" style={{ width: size, height: size }} />
    {withText && (
      <span className="leading-tight">
        <span className={`block text-[15px] font-bold tracking-[0.14em] ${light ? "text-white" : "text-brand-800 dark:text-white"}`}>{BRAND.name}</span>
        <span className={`font-arabic block text-sm ${light ? "text-gold-200" : "text-gold-600 dark:text-gold-300"}`} dir="rtl" lang="ar">{BRAND.arabic}</span>
      </span>
    )}
  </span>
);

/** Sets the browser tab title: "Page · HAFIZUL WAQT". */
export function usePageTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · ${BRAND.name}` : BRAND.full;
  }, [title]);
}

export const PageHeader = ({ title, subtitle, actions, icon }) => {
  usePageTitle(typeof title === "string" ? title : "");
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {icon && <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-xl text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">{icon}</span>}
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-gray-900 dark:text-white sm:text-2xl">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-gray-500 dark:text-slate-400">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};

const TONES = {
  slate: "bg-slate-100 text-slate-700 dark:bg-slate-700/60 dark:text-slate-200",
  emerald: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200",
  green: "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-200",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200",
  orange: "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-200",
  red: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-200",
  blue: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200",
  gold: "bg-gold-100 text-gold-600 dark:bg-gold-500/15 dark:text-gold-200",
};
export const Badge = ({ tone = "slate", children, className = "" }) => (
  <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone] || TONES.slate} ${className}`}>{children}</span>
);

export const Stat = ({ label, value, hint, icon, tone = "brand" }) => {
  const ring = { brand: "text-brand-700 bg-brand-50 dark:bg-brand-900/40 dark:text-brand-200", gold: "text-gold-600 bg-gold-100 dark:bg-gold-500/15 dark:text-gold-200", red: "text-red-600 bg-red-50 dark:bg-red-500/15 dark:text-red-200", sky: "text-sky-700 bg-sky-50 dark:bg-sky-500/15 dark:text-sky-200", slate: "text-slate-600 bg-slate-100 dark:bg-slate-700 dark:text-slate-200" }[tone];
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-gray-200/80 bg-white p-3.5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      {icon && <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-lg ${ring}`}>{icon}</span>}
      <div className="min-w-0">
        <p className="truncate text-xs text-gray-500 dark:text-slate-400">{label}</p>
        <p className="text-lg font-bold leading-tight text-gray-900 dark:text-white">{value}</p>
        {hint && <p className="truncate text-[11px] text-gray-500 dark:text-slate-400">{hint}</p>}
      </div>
    </div>
  );
};

/** Circular progress (0–100). */
export const Ring = ({ value = 0, size = 96, stroke = 10, label, sub }) => {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-white/20" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" className="stroke-gold-300 transition-all duration-700"
          strokeDasharray={c} strokeDashoffset={c - (v / 100) * c} />
      </svg>
      <div className="absolute text-center leading-tight">
        <div className="text-xl font-bold">{label}</div>
        {sub && <div className="text-[10px] opacity-80">{sub}</div>}
      </div>
    </div>
  );
};

export const Empty = ({ icon, title, children, action }) => (
  <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-300 px-6 py-10 text-center dark:border-slate-600">
    {icon && <span className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-2xl text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">{icon}</span>}
    <p className="font-semibold text-gray-800 dark:text-slate-100">{title}</p>
    {children && <div className="mt-1 max-w-md text-sm text-gray-500 dark:text-slate-400">{children}</div>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

/** Modal dialog (Escape closes). */
export const Modal = ({ open, onClose, title, children, wide = false }) => {
  useEffect(() => {
    if (!open) return undefined;
    const k = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-3xl ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-white/95 px-5 py-3.5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h2>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full text-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800" aria-label="Close">×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
};

/** Simple vertical bars: [{ label, value, max?, sub }] */
export const Bars = ({ data = [], height = 140, format = (v) => v, color = "bg-brand-600", second, secondColor = "bg-gold-400" }) => {
  const max = Math.max(1, ...data.map((d) => Math.max(d.value || 0, second ? d[second] || 0 : 0)));
  return (
    <div className="hw-scroll overflow-x-auto">
      <div className="flex min-w-full items-end gap-1.5" style={{ height: height + 34 }}>
        {data.map((d) => (
          <div key={d.key || d.label} className="flex min-w-[22px] flex-1 flex-col items-center justify-end gap-1" title={`${d.label}: ${format(d.value)}${second ? ` / ${format(d[second])}` : ""}`}>
            <div className="flex w-full items-end justify-center gap-0.5" style={{ height }}>
              {second && <div className={`w-1/2 rounded-t ${secondColor} opacity-70`} style={{ height: `${((d[second] || 0) / max) * 100}%` }} />}
              <div className={`${second ? "w-1/2" : "w-full max-w-[28px]"} rounded-t ${color}`} style={{ height: `${((d.value || 0) / max) * 100}%`, minHeight: d.value ? 3 : 0 }} />
            </div>
            <span className="truncate text-[10px] text-gray-500 dark:text-slate-400">{d.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const Progress = ({ value = 0, tone = "bg-brand-600" }) => (
  <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-slate-700">
    <div className={`h-full rounded-full ${tone} transition-all duration-500`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
  </div>
);
