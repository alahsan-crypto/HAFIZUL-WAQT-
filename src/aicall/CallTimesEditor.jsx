/* eslint-disable react/prop-types */
// Custom AI call times: up to four calls around a reminder's start, each "N minutes before" or "N minutes after".
// Stored as minutes relative to the start (negative = before): hw_preferences.call_offsets (the user's default)
// and hw_activities.call_offsets (one reminder; null = use the default). The database plans exactly these calls.
import { FaPlus, FaTimes } from "react-icons/fa";

export const DEFAULT_CALL_OFFSETS = [-5, -2, 5, 20];
export const MAX_CALLS = 4;

export function cleanOffsets(list) {
  const out = [...new Set((list || []).map((v) => Math.round(Number(v))).filter((v) => Number.isFinite(v) && v >= -180 && v <= 180))];
  return out.sort((a, b) => a - b).slice(0, MAX_CALLS);
}

export function describeOffsets(list, L) {
  return cleanOffsets(list).map((v) => (v < 0 ? L(`${-v} মিনিট আগে`, `${-v} min before`) : v === 0 ? L("শুরুতে", "at the start") : L(`${v} মিনিট পরে`, `${v} min after`))).join(", ");
}

const sel = "rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800";

export default function CallTimesEditor({ value, onChange, L, disabled = false }) {
  const list = cleanOffsets(value?.length ? value : DEFAULT_CALL_OFFSETS);
  const setAt = (i, minutes, after) => {
    const next = [...list];
    next[i] = after ? Math.abs(minutes) : -Math.abs(minutes);
    onChange(cleanOffsets(next));
  };
  const add = () => {
    const last = list[list.length - 1] ?? -10;
    let v = last + 10;
    while (list.includes(v) && v < 180) v += 5;
    onChange(cleanOffsets([...list, Math.min(v, 180)]));
  };
  const remove = (i) => { if (list.length > 1) onChange(list.filter((_, k) => k !== i)); };
  return (
    <div className="space-y-2">
      <ol className="space-y-2">
        {list.map((v, i) => (
          <li key={`${i}-${v}`} className="flex flex-wrap items-center gap-2">
            <span className="w-14 text-xs font-medium text-gray-500">{L(`কল ${i + 1}`, `Call ${i + 1}`)}</span>
            <input type="number" min={0} max={180} disabled={disabled} className={`${sel} w-20`} value={Math.abs(v)}
              aria-label={L("মিনিট", "Minutes")} onChange={(e) => setAt(i, Number(e.target.value) || 0, v >= 0)} />
            <select disabled={disabled} className={sel} value={v >= 0 ? "after" : "before"} aria-label={L("আগে বা পরে", "Before or after")}
              onChange={(e) => setAt(i, Math.abs(v), e.target.value === "after")}>
              <option value="before">{L("মিনিট আগে", "minutes before")}</option>
              <option value="after">{L("মিনিট পরে (হাজিরা না দিলে)", "minutes after (if not checked in)")}</option>
            </select>
            <button type="button" disabled={disabled || list.length <= 1} onClick={() => remove(i)} className="p-1 text-gray-400 hover:text-red-600 disabled:opacity-30" aria-label={L("সরান", "Remove")}><FaTimes /></button>
          </li>
        ))}
      </ol>
      {list.length < MAX_CALLS && (
        <button type="button" disabled={disabled} onClick={add} className="inline-flex items-center gap-1 text-sm font-medium text-primary"><FaPlus />{L("আরেকটি কল", "Add a call")}</button>
      )}
    </div>
  );
}
