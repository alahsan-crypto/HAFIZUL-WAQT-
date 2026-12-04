/* eslint-disable react/prop-types */
// Set the jamaat (or adhan) calendar for many days at once: one mosque, a
// date range (up to a year), the times for every prayer and Jumu'ah, optional
// weekdays. Shows a preview first, then saves in one go. Existing days keep
// the prayers you leave blank. Dates are Bangladesh (Asia/Dhaka) dates.
import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Field, Notice, SectionTitle, inputCls } from "../components/ui";
import { JAMAAT_KEYS, isValidJamaatSpec } from "../lib/jamaat";
import { FiEye } from "react-icons/fi";

const PRAYER_BN = { fajr: "ফজর", dhuhr: "যোহর", asr: "আসর", maghrib: "মাগরিব", isha: "এশা", jumuah: "জুমা" };
const WEEKDAYS = ["রবি", "সোম", "মঙ্গল", "বুধ", "বৃহঃ", "শুক্র", "শনি"];
const MAX_DAYS = 366;
const bn = (n) => new Intl.NumberFormat("bn-BD").format(n);

function datesInRange(from, to, weekdays = [0, 1, 2, 3, 4, 5, 6]) {
  if (!from || !to || from > to) return [];
  const out = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length <= MAX_DAYS) {
    if (weekdays.includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export default function BulkJamaatCalendar({ mosques, onSaved }) {
  const { supabase } = useNamaz();
  const def = mosques.find((m) => m.is_default) || mosques[0];
  const [mosqueId, setMosqueId] = useState(def?.id || "");
  const [field, setField] = useState("jamaat_times");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [weekdays, setWeekdays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [times, setTimes] = useState({});
  const [mode, setMode] = useState("overwrite");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const mosque = mosques.find((m) => m.id === mosqueId) || null;
  const filled = useMemo(() => Object.fromEntries(Object.entries(times).map(([k, v]) => [k, String(v || "").trim()]).filter(([, v]) => v)), [times]);
  const days = useMemo(() => datesInRange(from, to, weekdays), [from, to, weekdays]);

  const check = () => {
    if (!mosqueId) return "মসজিদ বাছাই করুন";
    if (!from || !to) return "শুরু ও শেষ তারিখ দিন";
    if (from > to) return "শেষ তারিখ শুরুর পরে হতে হবে";
    if (days.length > MAX_DAYS) return `একবারে সর্বোচ্চ ${bn(MAX_DAYS)} দিন`;
    if (!days.length) return "এই পরিসরে বাছাই করা বারের কোনো দিন নেই";
    if (!Object.keys(filled).length) return "অন্তত একটি ওয়াক্তের সময় দিন";
    const bad = Object.entries(filled).find(([, v]) => !isValidJamaatSpec(v));
    if (bad) return `${PRAYER_BN[bad[0]]}: "${bad[1]}" সঠিক নয়। 24 ঘণ্টার সময় (যেমন 13:30) অথবা ওয়াক্তের পরে মিনিট (যেমন +10) দিন`;
    return "";
  };

  const buildPreview = async () => {
    const err = check();
    if (err) return toast.error(err);
    setBusy(true);
    const { data, error } = await supabase.from("mosque_jamaat_calendar").select("*").eq("mosque_id", mosqueId).gte("jamaat_date", days[0]).lte("jamaat_date", days[days.length - 1]);
    setBusy(false);
    if (error) return toast.error(error.message);
    const existing = Object.fromEntries((data || []).map((r) => [String(r.jamaat_date).slice(0, 10), r]));
    const other = field === "jamaat_times" ? "adhan_times" : "jamaat_times";
    const rows = days.map((day) => {
      const cur = existing[day] || null;
      const curTimes = cur?.[field] || {};
      const next = { ...curTimes };
      for (const [k, v] of Object.entries(filled)) {
        if (k === "jumuah" && new Date(`${day}T00:00:00Z`).getUTCDay() !== 5) continue; // Jumu'ah only on Fridays
        if (mode === "empty" && curTimes[k]) continue;
        next[k] = v;
      }
      return { day, before: curTimes, after: next, changed: JSON.stringify(curTimes) !== JSON.stringify(next),
        row: { mosque_id: mosqueId, jamaat_date: day, [field]: next, [other]: cur?.[other] || {}, note: cur?.note || null } };
    });
    setPreview({ rows, changed: rows.filter((r) => r.changed).length, existing: Object.keys(existing).length });
  };

  const save = async () => {
    const rows = preview.rows.filter((r) => r.changed).map((r) => r.row);
    if (!rows.length) return toast("কিছু বদলায়নি", { icon: "ℹ️" });
    setBusy(true);
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabase.from("mosque_jamaat_calendar").upsert(rows.slice(i, i + 200), { onConflict: "mosque_id,jamaat_date" });
      if (error) { setBusy(false); return toast.error(`সংরক্ষণ হয়নি (${bn(i)}টি দিন হয়েছে): ${error.message}`); }
    }
    setBusy(false);
    toast.success(`${bn(rows.length)} দিনের ${field === "jamaat_times" ? "জামাতের" : "আজানের"} সময় সংরক্ষণ হয়েছে। পরের রিমাইন্ডার থেকেই নতুন সময় ধরা হবে।`);
    setPreview(null);
    onSaved?.();
  };

  const toggleDay = (d) => { setPreview(null); setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort())); };
  const fmtTimes = (o) => JAMAAT_KEYS.filter((k) => o[k]).map((k) => `${PRAYER_BN[k]} ${o[k]}`).join(" · ") || "—";

  return (
    <Card>
      <SectionTitle>একসাথে অনেক দিনের ক্যালেন্ডার</SectionTitle>
      <p className="mb-3 text-xs text-gray-500">মসজিদ ও তারিখের পরিসর বাছুন, পাঁচ ওয়াক্ত ও জুমার সময় দিন, তারপর প্রিভিউ দেখে সংরক্ষণ করুন। নির্দিষ্ট সময় (24 ঘণ্টা, যেমন 13:30) অথবা “ওয়াক্তের X মিনিট পরে” (যেমন +10) দিতে পারেন, +10 দিলে প্রতিদিনের ওয়াক্ত বদলালে জামাতও নিজে থেকে বদলাবে। খালি রাখা ওয়াক্ত আগের মতোই থাকবে।</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="মসজিদ">
          <select className={inputCls} value={mosqueId} onChange={(e) => { setMosqueId(e.target.value); setPreview(null); }}>
            {mosques.map((m) => <option key={m.id} value={m.id}>{m.name}{m.is_default ? " (ডিফল্ট)" : ""}</option>)}
          </select>
        </Field>
        <Field label="কোন সময়">
          <select className={inputCls} value={field} onChange={(e) => { setField(e.target.value); setPreview(null); }}>
            <option value="jamaat_times">জামাতের সময়</option><option value="adhan_times">আজানের সময়</option>
          </select>
        </Field>
        <Field label="শুরুর তারিখ"><input type="date" className={inputCls} value={from} onChange={(e) => { setFrom(e.target.value); setPreview(null); }} /></Field>
        <Field label="শেষ তারিখ"><input type="date" className={inputCls} value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPreview(null); }} /></Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-xs text-gray-500">কোন বারে:</span>
        {WEEKDAYS.map((w, i) => <label key={w} className="flex items-center gap-1"><input type="checkbox" className="checkbox checkbox-xs" checked={weekdays.includes(i)} onChange={() => toggleDay(i)} />{w}</label>)}
        {days.length > 0 && <span className="text-xs text-gray-500">মোট {bn(days.length)} দিন</span>}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-6">
        {JAMAAT_KEYS.map((k) => (
          <Field key={k} label={PRAYER_BN[k]}>
            <input className={inputCls} placeholder={mosque?.[field]?.[k] || (k === "jumuah" ? "13:30" : "+10")} value={times[k] || ""} onChange={(e) => { setTimes({ ...times, [k]: e.target.value }); setPreview(null); }} />
          </Field>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="radio" name="bulk-mode" className="radio radio-sm" checked={mode === "overwrite"} onChange={() => { setMode("overwrite"); setPreview(null); }} />আগের সময় থাকলেও বদলে দাও</label>
        <label className="flex items-center gap-2"><input type="radio" name="bulk-mode" className="radio radio-sm" checked={mode === "empty"} onChange={() => { setMode("empty"); setPreview(null); }} />শুধু খালি ঘরে বসাও</label>
      </div>
      <div className="mt-3 flex gap-2">
        <Button variant="outline" onClick={buildPreview} disabled={busy}><FiEye aria-hidden /> প্রিভিউ দেখুন</Button>
        {preview && <Button onClick={save} disabled={busy || !preview.changed}>{busy ? "…" : `${bn(preview.changed)} দিন সংরক্ষণ`}</Button>}
      </div>
      {preview && (
        <div className="mt-3">
          <Notice tone={preview.changed ? "gold" : "blue"}>{`${bn(preview.rows.length)} দিনের মধ্যে ${bn(preview.changed)} দিন বদলাবে (আগে থেকে তথ্য ছিল ${bn(preview.existing)} দিনে)। জুমার সময় শুধু শুক্রবারে বসবে।`}</Notice>
          <div className="mt-2 max-h-72 overflow-auto rounded-xl border border-gray-100 dark:border-slate-700">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr className="text-gray-500"><th className="p-2 text-start">তারিখ</th><th className="p-2 text-start">আগে</th><th className="p-2 text-start">পরে</th></tr></thead>
              <tbody>{preview.rows.map((r) => (
                <tr key={r.day} className={`border-t border-gray-100 dark:border-slate-800 ${r.changed ? "" : "opacity-50"}`}>
                  <td className="p-2 whitespace-nowrap">{r.day} ({WEEKDAYS[new Date(`${r.day}T00:00:00Z`).getUTCDay()]})</td>
                  <td className="p-2">{fmtTimes(r.before)}</td><td className="p-2 font-medium">{fmtTimes(r.after)}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
