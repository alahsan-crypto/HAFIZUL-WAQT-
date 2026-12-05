/* eslint-disable react/prop-types */
// HAFIZUL WAQT — attendance for one activity: did you start, and the report after.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { FaArrowLeft, FaCheck, FaCheckCircle, FaClock, FaPlay, FaRegClock, FaTimes } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Badge, Button, Card, Field, Notice, Spinner, inputCls, useNow, usePageTitle } from "../components/kit";
import { RescheduleModal, StatusBadge, colorOf } from "../components/Occurrence";
import { CATEGORY, fmtClock, fmtDate, fmtDuration, localDate, localTime, numL, questionLabel, zonedDateTime } from "../lib/activities";
import { liveStatus } from "../lib/stats";

const ENCOURAGE = {
  yes: [["মাশাআল্লাহ! সময়ের সঠিক ব্যবহার করেছেন।", "Excellent! You used your time well."], ["দারুণ — এভাবেই প্রতিটি ঘণ্টা কাজে লাগান।", "Great — keep making every hour count."]],
  partial: [["কিছু হলেও করেছেন — পরের বার আরও ভালো হবে ইনশাআল্লাহ।", "Some progress is still progress — next time will be better."]],
  no: [["কোনো সমস্যা নেই — সময়টা নতুন করে সাজিয়ে নিন। সময় আল্লাহর আমানত।", "No problem — re-plan the time. Time is a trust."]],
};

function Scale({ value, onChange }) {
  return (
    <div className="flex gap-1.5" role="radiogroup">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={Number(value) === n} onClick={() => onChange(n)}
          className={`h-10 w-10 rounded-xl border text-sm font-semibold transition ${Number(value) === n ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 hover:border-blue-400 dark:border-slate-600"}`}>{n}</button>
      ))}
    </div>
  );
}

function QuestionInput({ q, value, onChange }) {
  const { L } = useL();
  if (q.type === "textarea") return <textarea className={`${inputCls} min-h-[90px]`} value={value ?? ""} onChange={(e) => onChange(e.target.value)} maxLength={2000} />;
  if (q.type === "number") return <input type="number" min="0" className={inputCls} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} />;
  if (q.type === "scale") return <Scale value={value} onChange={onChange} />;
  if (q.type === "yesno") {
    return (
      <div className="flex gap-2">
        {[[true, L("হ্যাঁ", "Yes")], [false, L("না", "No")]].map(([v, label]) => (
          <button key={String(v)} type="button" onClick={() => onChange(v)} className={`rounded-xl border px-4 py-2 text-sm font-medium ${value === v ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 dark:border-slate-600"}`}>{label}</button>
        ))}
      </div>
    );
  }
  if (q.type === "choice") {
    return (
      <select className={inputCls} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {(q.options || []).filter(Boolean).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  return <input className={inputCls} value={value ?? ""} onChange={(e) => onChange(e.target.value)} maxLength={500} />;
}

export default function CheckIn() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { supabase, user } = useNamaz();
  const { tz, activityById, respond, submitFeedback, version, todays } = useWaqt();
  const { L, lang } = useL();
  usePageTitle(L("হাজিরা ও রিপোর্ট", "Check-in & report"));
  const now = useNow(30000);
  const [occ, setOcc] = useState(null);
  const [act, setAct] = useState(null);
  const [fb, setFb] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [moving, setMoving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ completed: "", actual_minutes: "", start: "", end: "", answers: {} });
  const [done, setDone] = useState(null);
  const applied = useRef(false);

  // Load the occurrence, its activity and any earlier report.
  useEffect(() => {
    if (!supabase || !user || !id) return;
    let alive = true;
    (async () => {
      const { data: o, error } = await supabase.from("hw_occurrences").select("*").eq("id", id).maybeSingle();
      if (!alive) return;
      if (error || !o) { setErr(L("এই কাজটি পাওয়া যায়নি বা এটি আপনার নয়।", "This activity was not found or isn't yours.")); return; }
      setOcc(o);
      const a = activityById.get(o.activity_id) || (await supabase.from("hw_activities").select("*").eq("id", o.activity_id).maybeSingle()).data;
      const { data: f } = await supabase.from("hw_feedback").select("*").eq("occurrence_id", id).maybeSingle();
      if (!alive) return;
      setAct(a || null); setFb(f || null);
    })();
    return () => { alive = false; };
  }, [supabase, user, id, version, todays]); // eslint-disable-line react-hooks/exhaustive-deps

  // Prefill the report.
  useEffect(() => {
    if (!occ) return;
    const plannedMin = Math.round((new Date(occ.planned_end) - new Date(occ.planned_start)) / 60000);
    const st = occ.actual_start || occ.start_responded_at || occ.planned_start;
    setForm((f) => ({
      completed: fb?.completed || f.completed || "",
      actual_minutes: fb?.actual_minutes ?? occ.actual_minutes ?? (f.actual_minutes !== "" ? f.actual_minutes : plannedMin),
      start: f.start || localTime(new Date(st), tz),
      end: f.end || localTime(new Date(occ.actual_end || Math.min(Date.now(), new Date(occ.planned_end).getTime())), tz),
      answers: { ...(fb?.answers || {}), ...(fb?.understanding ? { understanding: fb.understanding } : {}), ...(fb?.learned ? { learned: fb.learned } : {}), ...f.answers },
    }));
  }, [occ, fb, tz]);

  const doRespond = async (action) => {
    setBusy(action);
    try {
      const r = await respond(id, action);
      setOcc((o) => ({ ...o, status: r.status, start_response: r.start_response, snooze_until: r.snooze_until }));
      if (action === "started") toast.success(L("শুরুর সময় সংরক্ষিত — বিসমিল্লাহ, মনোযোগ দিয়ে করুন!", "Start saved — focus and do your best!"));
      if (action === "not_started") toast(L("সংরক্ষিত। দেরি না করে এখনই শুরু করার চেষ্টা করুন।", "Saved. Try to begin as soon as you can."));
      if (action === "later") toast.success(L(`${numL(Math.max(1, Math.round((new Date(r.snooze_until) - Date.now()) / 60000)), lang)} মিনিট পর আবার মনে করাব`, `We'll remind you in ${Math.max(1, Math.round((new Date(r.snooze_until) - Date.now()) / 60000))} minutes`));
    } catch (e) { toast.error(e?.message || String(e)); } finally { setBusy(""); }
  };

  // Answers chosen from a notification or inbox link: ?a=started|not_started|later|done|not_done
  useEffect(() => {
    if (!occ || applied.current) return;
    const a = params.get("a");
    if (!a) return;
    applied.current = true;
    const closed = ["completed", "incomplete", "skipped"].includes(occ.status);
    if (["started", "not_started", "later"].includes(a) && !closed) doRespond(a);
    if (a === "done" || a === "not_done") { setForm((f) => ({ ...f, completed: a === "done" ? "yes" : "no" })); setEditing(true); }
    const next = new URLSearchParams(params); next.delete("a");
    if (a === "done" || a === "not_done") next.set("step", "report");
    setParams(next, { replace: true });
  }, [occ]); // eslint-disable-line react-hooks/exhaustive-deps

  const questions = useMemo(() => (act?.questions || []).filter((q) => q.label_bn || q.label_en), [act]);
  const setAns = (k, v) => setForm((f) => ({ ...f, answers: { ...f.answers, [k]: v } }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.completed) return toast.error(L("কাজটি সম্পন্ন হয়েছে কি না বেছে নিন", "Choose whether you completed it"));
    if (form.completed !== "no") {
      const missing = questions.find((q) => q.required && (form.answers[q.id] === undefined || form.answers[q.id] === ""));
      if (missing) return toast.error(L(`উত্তর দিন: ${questionLabel(missing, "bn")}`, `Please answer: ${questionLabel(missing, "en")}`));
    }
    setBusy("report");
    try {
      const day = localDate(new Date(occ.planned_start), tz);
      let s = form.start ? zonedDateTime(day, form.start, tz) : null;
      let en = form.end ? zonedDateTime(day, form.end, tz) : null;
      if (s && en && en <= s) en = new Date(en.getTime() + 86400000);
      if (en && en > new Date(Date.now() + 5 * 60000)) en = new Date();
      if (form.completed === "no") { s = null; en = null; }
      const { understanding, learned, ...rest } = form.answers;
      const r = await submitFeedback(id, {
        completed: form.completed, actual_minutes: form.completed === "no" ? 0 : form.actual_minutes,
        understanding: understanding || null, learned: learned || null, answers: rest,
        actual_start: s ? s.toISOString() : null, actual_end: en ? en.toISOString() : null,
      });
      const pick = ENCOURAGE[form.completed];
      setDone({ ...r, message: pick[Math.floor(Math.random() * pick.length)][lang === "bn" ? 0 : 1] });
      setEditing(false);
      const { data: f } = await supabase.from("hw_feedback").select("*").eq("occurrence_id", id).maybeSingle();
      setFb(f || null);
    } catch (e2) { toast.error(e2?.message || String(e2)); } finally { setBusy(""); }
  };

  if (err) return <Card className="mx-auto max-w-xl text-center"><p className="text-gray-700 dark:text-slate-200">{err}</p><Link to="/routine" className="btn btn-primary btn-sm mt-4 rounded-xl text-white">{L("ড্যাশবোর্ডে যান", "Go to dashboard")}</Link></Card>;
  if (!occ) return <div className="py-24 text-center"><Spinner /></div>;

  const st = liveStatus(occ, now);
  const closed = ["completed", "incomplete", "skipped"].includes(occ.status);
  const started = occ.status === "started";
  const beforeStart = new Date(occ.planned_start) > now;
  const showReport = editing || params.get("step") === "report" || (!fb && (started || new Date(occ.planned_end) <= now) && occ.status !== "skipped");
  const showStart = !closed && !started && !showReport;
  const color = colorOf(act);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/routine"))} className="inline-flex items-center gap-2 text-sm text-gray-600 hover:text-blue-700 dark:text-slate-300"><FaArrowLeft />{L("ফিরে যান", "Back")}</button>

      <section className="overflow-hidden rounded-3xl bg-white shadow-lg dark:bg-slate-800">
        <div className="h-2" style={{ background: color }} />
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={st} />
            {act && <Badge tone="slate">{CATEGORY[act.category]?.[lang]}</Badge>}
            {occ.rescheduled && <Badge tone="blue"><FaRegClock />{L("সরানো হয়েছে", "Moved")}</Badge>}
          </div>
          <h1 className="mt-2 text-2xl font-bold text-gray-900 dark:text-white">{act?.title || L("(মুছে ফেলা কাজ)", "(deleted activity)")}</h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-slate-300"><FaClock className="me-1 inline" />{fmtDate(localDate(new Date(occ.planned_start), tz), lang, { weekday: "long", day: "numeric", month: "long" })} · {fmtClock(occ.planned_start, tz, lang)} – {fmtClock(occ.planned_end, tz, lang)} · {fmtDuration((new Date(occ.planned_end) - new Date(occ.planned_start)) / 60000, lang)}</p>
          {act?.description && <p className="mt-3 whitespace-pre-line text-sm text-gray-700 dark:text-slate-200">{act.description}</p>}
        </div>
      </section>

      {done && (
        <Card className="border-blue-300 bg-blue-50 text-center dark:border-blue-700 dark:bg-blue-900/30">
          <FaCheckCircle className="mx-auto text-4xl text-blue-600" />
          <p className="mt-2 text-lg font-semibold text-gray-900 dark:text-white">{L("রিপোর্ট সংরক্ষিত হয়েছে", "Report saved")}</p>
          <p className="mt-1 text-sm text-gray-700 dark:text-slate-200">{done.message}</p>
          <div className="mt-4 flex justify-center gap-2"><Link to="/routine" className="btn btn-primary btn-sm rounded-xl text-white">{L("আজকের ড্যাশবোর্ড", "Today's dashboard")}</Link><Link to="/routine/history" className="btn btn-ghost btn-sm rounded-xl">{L("ইতিহাস", "History")}</Link></div>
        </Card>
      )}

      {showStart && (
        <Card>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
            {beforeStart ? L("কাজটি শীঘ্রই শুরু হবে", "This starts soon") : L(`${act?.title || "কাজ"} শুরু করেছেন?`, `Have you started ${act?.title || "it"}?`)}
          </h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-slate-300">
            {occ.start_response === "not_started" ? L("আপনি জানিয়েছেন এখনো শুরু করেননি। শুরু করলে নিচে জানান।", "You said you haven't started yet. Let us know once you begin.")
              : occ.start_response === "later" && occ.snooze_until ? L(`${fmtClock(occ.snooze_until, tz, lang)}-এ আবার মনে করানো হবে।`, `We'll remind you again at ${fmtClock(occ.snooze_until, tz, lang)}.`)
                : L("আপনার উত্তর আপনার দৈনিক হাজিরায় সংরক্ষিত হবে।", "Your answer is saved to your daily attendance.")}
          </p>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            <Button onClick={() => doRespond("started")} disabled={Boolean(busy)} className="!min-h-[48px]"><FaPlay />{L("হ্যাঁ, শুরু করেছি", "Yes, started")}</Button>
            <Button variant="outline" onClick={() => doRespond("not_started")} disabled={Boolean(busy) || beforeStart} className="!min-h-[48px]"><FaTimes />{L("শুরু করিনি", "Not started")}</Button>
            <Button variant="gold" onClick={() => doRespond("later")} disabled={Boolean(busy)} className="!min-h-[48px]"><FaClock />{L("পরে মনে করান", "Remind me later")}</Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <button type="button" className="text-blue-700 hover:underline dark:text-blue-200" onClick={() => setMoving(true)}>{L("অন্য সময়ে সরান", "Reschedule")}</button>
            <button type="button" className="text-gray-500 hover:underline" onClick={() => doRespond("skip")}>{L("আজ বাদ দিন", "Skip today")}</button>
            {!beforeStart && <button type="button" className="text-gray-500 hover:underline" onClick={() => setEditing(true)}>{L("সরাসরি রিপোর্ট দিন", "Report directly")}</button>}
          </div>
        </Card>
      )}

      {started && !showReport && (
        <Notice tone="green">{L(`${fmtClock(occ.actual_start || occ.start_responded_at, tz, lang)}-এ শুরু করেছেন। শেষ হলে রিপোর্ট দিন।`, `Started at ${fmtClock(occ.actual_start || occ.start_responded_at, tz, lang)}. Report when you finish.`)}{" "}
          <button type="button" className="font-semibold underline" onClick={() => setEditing(true)}>{L("এখনই শেষ করেছি", "I've finished")}</button>
        </Notice>
      )}

      {fb && !editing && !done && (
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-gray-900 dark:text-white">{L("আপনার রিপোর্ট", "Your report")}</h2>
            <Button variant="ghost" className="text-xs" onClick={() => setEditing(true)}>{L("সম্পাদনা", "Edit")}</Button>
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-gray-500">{L("সম্পন্ন?", "Completed?")}</dt><dd className="font-medium">{fb.completed === "yes" ? L("হ্যাঁ", "Yes") : fb.completed === "partial" ? L("আংশিক", "Partly") : L("না", "No")}</dd></div>
            <div><dt className="text-gray-500">{L("প্রকৃত সময়", "Actual time")}</dt><dd className="font-medium">{fmtDuration(fb.actual_minutes, lang)}{occ.actual_start && ` (${fmtClock(occ.actual_start, tz, lang)}–${fmtClock(occ.actual_end, tz, lang)})`}</dd></div>
            {fb.understanding && <div><dt className="text-gray-500">{L("বোঝা / মান", "Understanding")}</dt><dd className="font-medium">{numL(fb.understanding, lang)}/৫</dd></div>}
            {questions.filter((q) => !["understanding", "learned"].includes(q.id) && fb.answers?.[q.id] !== undefined && fb.answers?.[q.id] !== "").map((q) => (
              <div key={q.id}><dt className="text-gray-500">{questionLabel(q, lang)}</dt><dd className="whitespace-pre-line font-medium">{typeof fb.answers[q.id] === "boolean" ? (fb.answers[q.id] ? L("হ্যাঁ", "Yes") : L("না", "No")) : String(fb.answers[q.id])}</dd></div>
            ))}
            {fb.learned && <div className="sm:col-span-2"><dt className="text-gray-500">{L("কী শিখলেন", "What you learned")}</dt><dd className="whitespace-pre-line font-medium">{fb.learned}</dd></div>}
          </dl>
        </Card>
      )}

      {showReport && (!fb || editing) && !done && (
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{L(`${act?.title || "কাজটি"} সম্পন্ন করেছেন?`, `Did you complete ${act?.title || "it"}?`)}</h2>
            <div className="grid grid-cols-3 gap-2">
              {[["yes", L("হ্যাঁ, সম্পূর্ণ", "Yes, fully"), "border-green-500 bg-green-600"], ["partial", L("আংশিক", "Partly"), "border-amber-500 bg-amber-500"], ["no", L("না", "No"), "border-red-500 bg-red-600"]].map(([v, label, on]) => (
                <button key={v} type="button" onClick={() => setForm((f) => ({ ...f, completed: v }))}
                  className={`min-h-[48px] rounded-xl border-2 px-2 text-sm font-semibold transition ${form.completed === v ? `${on} text-white` : "border-gray-200 hover:border-gray-300 dark:border-slate-600"}`}>{label}</button>
              ))}
            </div>

            {form.completed && form.completed !== "no" && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label={L("আসলে কখন শুরু", "Actually started")}><input type="time" className={inputCls} value={form.start} onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))} /></Field>
                  <Field label={L("কখন শেষ", "Finished")}><input type="time" className={inputCls} value={form.end} onChange={(e) => setForm((f) => ({ ...f, end: e.target.value }))} /></Field>
                  <Field label={L("প্রকৃত মিনিট", "Actual minutes")}><input type="number" min="0" max="1440" className={inputCls} value={form.actual_minutes} onChange={(e) => setForm((f) => ({ ...f, actual_minutes: e.target.value }))} /></Field>
                </div>
                {questions.map((q) => (
                  <Field key={q.id} label={`${questionLabel(q, lang)}${q.required ? " *" : ""}`}>
                    <QuestionInput q={q} value={form.answers[q.id]} onChange={(v) => setAns(q.id, v)} />
                  </Field>
                ))}
              </>
            )}
            {form.completed === "no" && (
              <Field label={L("কেন হয়নি? (ঐচ্ছিক)", "Why not? (optional)")}>
                <textarea className={`${inputCls} min-h-[80px]`} value={form.answers.reason || ""} onChange={(e) => setAns("reason", e.target.value)} maxLength={1000} />
              </Field>
            )}
            <div className="flex justify-end gap-2">
              {(editing || fb) && <Button type="button" variant="outline" onClick={() => setEditing(false)}>{L("বাতিল", "Cancel")}</Button>}
              <Button type="submit" disabled={busy === "report"}><FaCheck />{busy === "report" ? L("সংরক্ষণ হচ্ছে…", "Saving…") : L("রিপোর্ট জমা দিন", "Submit report")}</Button>
            </div>
          </form>
        </Card>
      )}

      {moving && <RescheduleModal occ={occ} onClose={() => setMoving(false)} />}
    </div>
  );
}
