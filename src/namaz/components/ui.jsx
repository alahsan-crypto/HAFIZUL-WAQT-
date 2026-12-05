/* eslint-disable react/prop-types */
import { useEffect, useState } from "react";

// eslint-disable-next-line react-refresh/only-export-components
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export const Card = ({ className = "", children, ...rest }) => (
  <div className={`rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-800 sm:p-6 ${className}`} {...rest}>
    {children}
  </div>
);

export const SectionTitle = ({ children, right }) => (
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
    <h2 className="text-lg font-semibold text-gray-800 dark:text-slate-100">{children}</h2>
    {right}
  </div>
);

export const Notice = ({ tone = "gold", children, action }) => {
  const tones = {
    gold: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200",
    blue: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200",
    red: "border-red-200 bg-red-50 text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200",
    green: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200",
  };
  return (
    <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${tones[tone]}`}>
      <div>{children}</div>
      {action}
    </div>
  );
};

export const Button = ({ variant = "primary", className = "", ...rest }) => {
  const v = {
    primary: "bg-primary text-white hover:opacity-90",
    gold: "bg-gold-500 text-white hover:bg-gold-600",
    outline: "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700",
    danger: "bg-red-600 text-white hover:bg-red-700",
    ghost: "text-primary hover:bg-emerald-50 dark:hover:bg-slate-700",
  }[variant];
  return (
    <button
      className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 ${v} ${className}`}
      {...rest}
    />
  );
};

export const Field = ({ label, hint, children }) => (
  <label className="block text-sm">
    <span className="mb-1 block font-medium text-gray-700 dark:text-slate-200">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-xs text-gray-500 dark:text-slate-400">{hint}</span>}
  </label>
);

export const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

export const Toggle = ({ checked, onChange, label, description, disabled }) => (
  <label className={`flex items-start justify-between gap-4 py-2 ${disabled ? "opacity-60" : ""}`}>
    <span>
      <span className="block font-medium text-gray-800 dark:text-slate-100">{label}</span>
      {description && <span className="block text-xs text-gray-500 dark:text-slate-400">{description}</span>}
    </span>
    <input type="checkbox" className="toggle toggle-primary mt-1" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
  </label>
);

export const Spinner = () => <span className="loading loading-dots loading-md text-primary" aria-label="loading" />;
