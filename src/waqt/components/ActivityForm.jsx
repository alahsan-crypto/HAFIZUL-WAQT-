/* eslint-disable react/prop-types */
// Create / edit one activity: what, when, how often, how to remind, what to ask.
import { useMemo, useState } from "react";
import CallTimesEditor, { DEFAULT_CALL_OFFSETS } from "../../aicall/CallTimesEditor";
import toast from "react-hot-toast";
import { nativeCallSync } from "../../aicall/api";
import { FaArrowDown, FaArrowUp, FaBell, FaClock, FaPhone, FaPlus, FaQuestionCircle, FaRedo, FaTrash } from "react-icons/fa";
import {
  CATEGORIES, PRIORITIES, QUESTION_PRESETS, QUESTION_TYPES, REPEATS, WEEKDAYS, beforeOffsets, durationBetween, endTime,
  fmtClock, fmtDuration, normalizeQuestions, numL, reminderPlan, repeatsOn, addDays, validateActivity, localDate, endsNextDay,
} from "../lib/activities";
import { Button, Field, Toggle, inputCls } from "./kit";
import { useL } from "../lib/useL";

const ADVANCE_CHOICES = [120, 60, 30, 15, 10, 5, 1];
const TIMEZONES = (() => {
  try { return Intl.supportedValuesOf("timeZone"); } catch { return ["Asia/Dhaka", "Asia/Kolkata", "Asia/Karachi", "Asia/Riyadh", "Asia/Dubai", "Europe/London", "America/New_York", "UTC"]; }
})();

function Section({ icon, title, children }) {
  return (
    <fieldset className="rounded-2xl border border-gray-200 p-4 dark:border-slate-700">
      <legend className="flex items-center gap-2 px-1.5 text-sm font-semibold text-blue-800 dark:text-blue-200">{icon}{title}</legend>
      <div className="space-y-3">{children}</div>
    </fieldset>
  );
}

const Err = ({ e }) => (e ? <span className="mt-1 block text-xs text-red-600">{e}</span> : null);

function QuestionsEditor({ questions, onChange, category }) {
  const { L, lang } = useL();
  const set = (i, patch) => onChange(questions.map((q, k) => (k === i ? { ...q, ...patch } : q)));
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= questions.length) return;
    const next = [...questions];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const typeLabel = { text: L("ছোট লেখা", "Short text"), textarea: L("বড় লেখা", "Long text"), number: L("সংখ্যা", "Number"), scale: L("১–৫ রেটিং", "1–5 rating"), yesno: L("হ্যাঁ / না", "Yes / No"), choice: L("একটি বেছে নিন", "Choice") };
  return (
    <div className="space-y-2">
      {questions.length === 0 && <p className="text-xs text-gray-500 dark:text-slate-400">{L("কোনো প্রশ্ন নেই — শেষে শুধু ‘সম্পন্ন হয়েছে কি?’ ও সময় জিজ্ঞেস করা হবে।", "No questions — at the end you'll only be asked whether it was completed and for how long.")}</p>}
      {questions.map((q, i) => (
        <div key={i} className="rounded-xl border border-gray-200 bg-gray-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40">
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input className={inputCls} value={q.label_bn} placeholder={L("প্রশ্ন (বাংলা)", "Question (Bangla)")} onChange={(e) => set(i, { label_bn: e.target.value })} aria-label="Question (Bangla)" />
            <input className={inputCls} value={q.label_en} placeholder={L("প্রশ্ন (English)", "Question (English)")} onChange={(e) => set(i, { label_en: e.target.value })} aria-label="Question (English)" />
            <select className={inputCls} value={q.type} onChange={(e) => set(i, { type: e.target.value })} aria-label="Answer type">
              {QUESTION_TYPES.map((t) => <option key={t} value={t}>{typeLabel[t]}</option>)}
            </select>
          </div>
          {q.type === "choice" && (
            <input className={`${inputCls} mt-2`} value={Array.isArray(q.options) ? q.options.join(", ") : q.options || ""} placeholder={L("বিকল্পগুলো কমা দিয়ে লিখুন", "Options, separated by commas")} onChange={(e) => set(i, { options: e.target.value.split(",").map((x) => x.trimStart()) })} />
          )}
          <div className="mt-2 flex items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5"><input type="checkbox" className="checkbox checkbox-xs" checked={!!q.required} onChange={(e) => set(i, { required: e.target.checked })} />{L("আবশ্যক", "Required")}</label>
            <span className="ms-auto flex gap-1">
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => move(i, -1)} aria-label="Move up"><FaArrowUp /></button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => move(i, 1)} aria-label="Move down"><FaArrowDown /></button>
              <button type="button" className="btn btn-ghost btn-xs text-red-600" onClick={() => onChange(questions.filter((_, k) => k !== i))} aria-label="Remove"><FaTrash /></button>
            </span>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="!min-h-[34px] !py-1 text-xs" disabled={questions.length >= 20}
          onClick={() => onChange([...questions, { id: `q${Date.now().toString(36)}`, type: "text", label_bn: "", label_en: "" }])}><FaPlus />{L("প্রশ্ন যোগ করুন", "Add question")}</Button>
        <Button type="button" variant="ghost" className="!min-h-[34px] !py-1 text-xs"
          onClick={() => onChange(normalizeQuestions(QUESTION_PRESETS[category] || []))}><FaRedo />{L("এই ধরনের প্রস্তাবিত প্রশ্ন", "Suggested questions for this type")}</Button>
      </div>
      {lang === "bn" && <p className="text-[11px] text-gray-500">ইংরেজি ঘর খালি রাখলে ইংরেজি ভাষাতেও বাংলা প্রশ্নটিই দেখাবে।</p>}
    </div>
  );
}

export default function ActivityForm({ initial, onSave, onCancel, onDelete, saving }) {
  const { L, lang } = useL();
  const [f, setF] = useState(initial);
  const [touchedQuestions, setTouchedQuestions] = useState(Boolean(initial.id));
  const [customAdvance, setCustomAdvance] = useState("");
  const [showErr, setShowErr] = useState(false);
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const errors = validateActivity(f, lang);

  const changeCategory = (category) => {
    const patch = { category };
    if (!touchedQuestions) patch.questions = normalizeQuestions(QUESTION_PRESETS[category] || []);
    set(patch);
  };

  const toggleAdvance = (m) => set({ advance_minutes: f.advance_minutes.includes(m) ? f.advance_minutes.filter((x) => x !== m) : [...f.advance_minutes, m].sort((a, b) => b - a) });
  const addCustom = () => {
    const m = Math.round(Number(customAdvance));
    if (!(m >= 1 && m <= 1440)) return toast.error(L("১ থেকে ১৪৪০ মিনিটের মধ্যে লিখুন", "Enter 1 to 1440 minutes"));
    if (!f.advance_minutes.includes(m)) set({ advance_minutes: [...f.advance_minutes, m].sort((a, b) => b - a) });
    setCustomAdvance("");
  };

  // Preview: the next day this activity happens.
  const previewDate = useMemo(() => {
    const today = localDate(new Date(), f.timezone);
    let d = f.start_date > today ? f.start_date : today;
    for (let i = 0; i < 400; i++, d = addDays(d, 1)) if (repeatsOn(f, d)) return d;
    return null;
  }, [f]);
  const plan = useMemo(() => (previewDate && !errors.start_time && !errors.duration_minutes ? reminderPlan(f, previewDate) : []), [f, previewDate, errors.start_time, errors.duration_minutes]);
  const before = beforeOffsets(f.advance_minutes, f.repeat_every_minutes, f.max_reminders);

  const submit = (e) => {
    e.preventDefault();
    if (Object.keys(errors).length) { setShowErr(true); toast.error(Object.values(errors)[0]); return; }
    onSave({ ...f, questions: normalizeQuestions(f.questions) });
    // Android app with native calls: pick up the (changed) AI call right away.
    if (f.voice_call || initial?.voice_call) setTimeout(nativeCallSync, 2500);
  };
  const E = (k) => (showErr ? errors[k] : null);
  const kindLabel = { hw_before: L("আগাম রিমাইন্ডার", "Advance reminder"), hw_start: L("শুরু — হাজিরা", "Start — check-in"), hw_progress: L("মাঝপথে অগ্রগতি", "Progress check"), hw_start_followup: L("শুরু না হলে আবার", "Follow-up if not started"), hw_end: L("শেষ — রিপোর্ট চাওয়া", "End — report request"), hw_end_followup: L("রিপোর্ট না দিলে আবার", "Report follow-up") };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Section icon={<FaClock />} title={L("কাজ", "Activity")}>
        <Field label={L("কাজের নাম *", "Title *")}>
          <input autoFocus className={inputCls} value={f.title} maxLength={200} placeholder={L("যেমন: পদার্থবিজ্ঞান পড়া", "e.g. Study Physics")} onChange={(e) => set({ title: e.target.value })} />
          <Err e={E("title")} />
        </Field>
        <div>
          <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-slate-200">{L("ধরন", "Type")}</span>
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => (
              <button type="button" key={c.key} onClick={() => changeCategory(c.key)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${f.category === c.key ? "border-transparent text-white" : "border-gray-300 text-gray-700 hover:border-gray-400 dark:border-slate-600 dark:text-slate-200"}`}
                style={f.category === c.key ? { background: c.color } : undefined}>{c[lang]}</button>
            ))}
          </div>
        </div>
        <Field label={L("বিস্তারিত", "Description")}>
          <textarea rows={2} className={inputCls} value={f.description || ""} maxLength={4000} onChange={(e) => set({ description: e.target.value })} placeholder={L("কী করবেন, লক্ষ্য কী…", "What you'll do, the goal…")} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={L("গুরুত্ব", "Priority")}>
            <select className={inputCls} value={f.priority} onChange={(e) => set({ priority: e.target.value })}>
              {PRIORITIES.map((p) => <option key={p.key} value={p.key}>{p[lang]}</option>)}
            </select>
          </Field>
          <Field label={L("রং (ঐচ্ছিক)", "Colour (optional)")}>
            <div className="flex items-center gap-2">
              <input type="color" className="h-10 w-14 cursor-pointer rounded-lg border border-gray-300 bg-white dark:border-slate-600" value={f.color || CATEGORIES.find((c) => c.key === f.category)?.color || "#0B6B57"} onChange={(e) => set({ color: e.target.value })} aria-label="Colour" />
              {f.color && <button type="button" className="text-xs text-gray-500 underline" onClick={() => set({ color: null })}>{L("ধরনের রং", "Use type colour")}</button>}
            </div>
          </Field>
        </div>
      </Section>

      <Section icon={<FaClock />} title={L("সময়", "Time")}>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={L("তারিখ (শুরু)", "Start date")}>
            <input type="date" className={inputCls} value={f.start_date} onChange={(e) => set({ start_date: e.target.value })} /><Err e={E("start_date")} />
          </Field>
          <Field label={L("শুরু", "Start")}>
            <input type="time" className={inputCls} value={f.start_time} onChange={(e) => set({ start_time: e.target.value })} /><Err e={E("start_time")} />
          </Field>
          <Field label={L("শেষ", "End")}>
            <input type="time" className={inputCls} value={endTime(f.start_time, f.duration_minutes)} onChange={(e) => set({ duration_minutes: durationBetween(f.start_time, e.target.value) })} />
          </Field>
          <Field label={L("সময়কাল (মিনিট)", "Duration (min)")}>
            <input type="number" min={1} max={1440} className={inputCls} value={f.duration_minutes} onChange={(e) => set({ duration_minutes: e.target.value })} /><Err e={E("duration_minutes")} />
          </Field>
        </div>
        <p className="text-xs text-gray-500 dark:text-slate-400">{fmtDuration(f.duration_minutes, lang)}{endsNextDay(f.start_time, f.duration_minutes) ? L(" · পরের দিন শেষ হবে", " · ends the next day") : ""}</p>
        <Field label={L("সময় অঞ্চল", "Timezone")}>
          <input className={inputCls} list="hw-tz" value={f.timezone} onChange={(e) => set({ timezone: e.target.value })} />
          <datalist id="hw-tz">{TIMEZONES.map((z) => <option key={z} value={z} />)}</datalist>
        </Field>
      </Section>

      <Section icon={<FaRedo />} title={L("পুনরাবৃত্তি", "Repeat")}>
        <div className="flex flex-wrap gap-1.5">
          {REPEATS.map((r) => (
            <button type="button" key={r.key} onClick={() => set({ repeat_type: r.key })}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${f.repeat_type === r.key ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 text-gray-700 dark:border-slate-600 dark:text-slate-200"}`}>{r[lang]}</button>
          ))}
        </div>
        {(f.repeat_type === "days" || f.repeat_type === "weekly") && (
          <div>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS[lang].map((d, i) => (
                <button type="button" key={d} onClick={() => set({ repeat_days: f.repeat_days.includes(i) ? f.repeat_days.filter((x) => x !== i) : [...f.repeat_days, i].sort() })}
                  className={`h-9 min-w-[44px] rounded-lg border px-2 text-xs font-medium ${f.repeat_days.includes(i) ? "border-sky-500 bg-sky-500 text-white" : "border-gray-300 text-gray-700 dark:border-slate-600 dark:text-slate-200"}`}>{d}</button>
              ))}
            </div>
            {f.repeat_type === "weekly" && !f.repeat_days.length && <p className="mt-1 text-xs text-gray-500">{L("কোনো দিন না বাছলে শুরুর তারিখের বারে প্রতি সপ্তাহে।", "No day picked: every week on the start date's weekday.")}</p>}
            <Err e={E("repeat_days")} />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {f.repeat_type === "interval" && (
            <Field label={L("প্রতি কত দিন পরপর", "Every how many days")}>
              <input type="number" min={1} max={365} className={inputCls} value={f.repeat_interval} onChange={(e) => set({ repeat_interval: e.target.value })} />
            </Field>
          )}
          {f.repeat_type !== "none" && (
            <Field label={L("শেষ তারিখ (ঐচ্ছিক)", "Until (optional)")}>
              <input type="date" className={inputCls} value={f.repeat_until || ""} min={f.start_date} onChange={(e) => set({ repeat_until: e.target.value || null })} /><Err e={E("repeat_until")} />
            </Field>
          )}
        </div>
      </Section>

      <Section icon={<FaBell />} title={L("রিমাইন্ডার", "Reminders")}>
        <div>
          <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-slate-200">{L("শুরুর কত মিনিট আগে জানাবে", "Remind me before the start (minutes)")}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {[...new Set([...ADVANCE_CHOICES, ...f.advance_minutes])].sort((a, b) => b - a).map((m) => (
              <button type="button" key={m} onClick={() => toggleAdvance(m)}
                className={`h-9 min-w-[48px] rounded-lg border px-2 text-xs font-semibold ${f.advance_minutes.includes(m) ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 text-gray-700 dark:border-slate-600 dark:text-slate-200"}`}>{numL(m, lang)}</button>
            ))}
            <span className="flex items-center gap-1">
              <input type="number" min={1} max={1440} className={`${inputCls} !w-24`} placeholder={L("অন্য", "Other")} value={customAdvance} onChange={(e) => setCustomAdvance(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } }} aria-label="Custom minutes" />
              <Button type="button" variant="outline" className="!min-h-[36px] !px-2.5" onClick={addCustom} aria-label="Add"><FaPlus /></Button>
            </span>
          </div>
          <Err e={E("advance_minutes")} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={L("শুরু না হওয়া পর্যন্ত প্রতি কত মিনিটে আবার (০ = বন্ধ)", "Repeat every N minutes until it starts (0 = off)")}>
            <input type="number" min={0} max={240} className={inputCls} value={f.repeat_every_minutes} onChange={(e) => set({ repeat_every_minutes: e.target.value })} /><Err e={E("repeat_every_minutes")} />
          </Field>
          <Field label={L("শুরুর আগে সর্বোচ্চ কতবার", "Maximum reminders before the start")} hint={L("আপনার বাছাই করা অগ্রিম সময়গুলো সবসময় থাকবে", "Your picked advance times are always kept")}>
            <input type="number" min={1} max={50} className={inputCls} value={f.max_reminders} onChange={(e) => set({ max_reminders: e.target.value })} /><Err e={E("max_reminders")} />
          </Field>
        </div>
        <div>
          <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-slate-200">{L("কোথায় পাঠাবে", "Send to")}</span>
          <div className="flex flex-wrap gap-3 text-sm">
            {[["push", L("ডিভাইস নোটিফিকেশন", "Device notification")], ["in_app", L("ইনবক্স", "Inbox")], ["email", L("ইমেইল", "Email")]].map(([k, label]) => (
              <label key={k} className="flex items-center gap-2"><input type="checkbox" className="checkbox checkbox-sm checkbox-primary" checked={f.channels.includes(k)} onChange={(e) => set({ channels: e.target.checked ? [...f.channels, k] : f.channels.filter((x) => x !== k) })} />{label}</label>
            ))}
          </div>
          <Err e={E("channels")} />
        </div>
        <div className="grid gap-x-6 sm:grid-cols-2">
          <Toggle checked={f.sound} onChange={(v) => set({ sound: v })} label={L("শব্দ", "Sound")} description={L("ডিভাইস অনুমতি দিলে", "Where the device allows")} />
          <Toggle checked={f.vibrate} onChange={(v) => set({ vibrate: v })} label={L("ভাইব্রেশন", "Vibration")} description={L("অ্যান্ড্রয়েডে", "On Android")} />
        </div>
        <div className="grid gap-x-6 rounded-xl border border-brand-100 bg-brand-50/40 p-3 sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-800/40">
          <Toggle checked={f.messenger_enabled !== false} onChange={(v) => set({ messenger_enabled: v })}
            label={L("মেসেঞ্জার নোটিফিকেশন", "Messenger notifications")}
            description={L("প্রতিটি রিমাইন্ডার HAFIZUL WAQT (09000000000) চ্যাটে মেসেজ হিসেবে আসবে", "Every reminder arrives as a message from HAFIZUL WAQT (09000000000)")} />
          <Toggle checked={f.voice_call === true} onChange={(v) => set({ voice_call: v })}
            label={<span className="inline-flex items-center gap-1"><FaPhone className="text-primary" />{L("ভয়েস কল", "Voice call")}</span>}
            description={L("হাফিজুল ওয়াক্তের এআই আপনার বেছে নেওয়া সময়ে কল করবে (২৪ ঘণ্টা); কথা বলে উত্তর দিন", "The HAFIZUL WAQT AI calls at the times you choose (24 hours); answer by voice")} />
        </div>
        {f.voice_call === true && (
          <div className="rounded-xl border border-gray-200 p-3 dark:border-slate-700">
            <Toggle checked={Array.isArray(f.call_offsets) && f.call_offsets.length > 0}
              onChange={(v) => set({ call_offsets: v ? DEFAULT_CALL_OFFSETS : null })}
              label={L("এই কাজের জন্য আলাদা কলের সময়", "Custom call times for this task")}
              description={L("বন্ধ থাকলে রুটিন সেটিংসের কলের সময় ব্যবহার হবে", "When off, the call times from Routine settings are used")} />
            {Array.isArray(f.call_offsets) && f.call_offsets.length > 0 && (
              <div className="mt-2"><CallTimesEditor value={f.call_offsets} onChange={(v) => set({ call_offsets: v })} L={L} /></div>
            )}
          </div>
        )}
      </Section>

      <Section icon={<FaQuestionCircle />} title={L("হাজিরা ও প্রশ্ন", "Check-in & questions")}>
        <Toggle checked={f.ask_on_start} onChange={(v) => set({ ask_on_start: v })} label={L("শুরুর সময় জিজ্ঞেস করবে — শুরু করেছেন?", "At the start ask — have you started?")} description={L("হ্যাঁ, শুরু করেছি · শুরু করিনি · পরে মনে করান", "Yes, started · Not started · Remind me later")} />
        {f.ask_on_start && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={L("উত্তর না দিলে প্রতি কত মিনিটে আবার", "If no answer, ask again every (min)")}>
              <input type="number" min={0} max={240} className={inputCls} value={f.followup_every_minutes} onChange={(e) => set({ followup_every_minutes: e.target.value })} />
            </Field>
            <Field label={L("সর্বোচ্চ কতবার", "At most")}>
              <input type="number" min={0} max={10} className={inputCls} value={f.followup_max} onChange={(e) => set({ followup_max: e.target.value })} />
            </Field>
          </div>
        )}
        <Toggle checked={f.ask_on_end} onChange={(v) => set({ ask_on_end: v })} label={L("শেষে রিপোর্ট চাইবে", "At the end ask for a report")} description={L("সম্পন্ন হয়েছে কি, কত মিনিট, ও নিচের প্রশ্নগুলো", "Completed?, minutes spent, and the questions below")} />
        <QuestionsEditor questions={f.questions} category={f.category} onChange={(questions) => { setTouchedQuestions(true); set({ questions }); }} />
      </Section>

      {plan.length > 0 && (
        <div className="rounded-2xl bg-blue-50 p-4 dark:bg-blue-900/30">
          <p className="mb-2 text-sm font-semibold text-blue-800 dark:text-blue-100">
            {L("নোটিফিকেশন পরিকল্পনা", "Notification plan")} · {previewDate}
            <span className="ms-2 text-xs font-normal text-blue-700/80 dark:text-blue-200/80">{L(`শুরুর আগে ${numL(before.length, lang)}টি`, `${before.length} before the start`)}</span>
          </p>
          <ol className="grid gap-1 text-xs sm:grid-cols-2">
            {plan.map((p, i) => (
              <li key={i} className="flex items-center gap-2 text-blue-900 dark:text-blue-100">
                <span className="w-20 shrink-0 font-mono font-semibold">{fmtClock(p.at, f.timezone, lang)}</span>
                <span>{kindLabel[p.kind]}{p.kind === "hw_before" ? ` · ${numL(p.minutes, lang)} ${L("মি. আগে", "min before")}` : ""}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="sticky bottom-0 -mx-5 flex flex-wrap items-center gap-2 border-t border-gray-100 bg-white/95 px-5 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        {onDelete && <Button type="button" variant="danger" onClick={onDelete} disabled={saving}><FaTrash />{L("মুছুন", "Delete")}</Button>}
        <span className="ms-auto" />
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>{L("বাতিল", "Cancel")}</Button>
        <Button type="submit" disabled={saving}>{saving ? L("সংরক্ষণ হচ্ছে…", "Saving…") : L("সংরক্ষণ করুন", "Save")}</Button>
      </div>
    </form>
  );
}
