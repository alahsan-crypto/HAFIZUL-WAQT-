/* eslint-disable react/prop-types */
// HAFIZUL WAQT — admin view of the personal 24-hour routine engine: the
// on/off switch, how far ahead reminders are planned, today's numbers,
// upcoming and failed reminders, and the planner's own log.
// Users' activities stay private: the admin sees counts, never their content.
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FiPlay, FiRefreshCw } from "react-icons/fi";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Field, Notice, SectionTitle, Toggle, inputCls } from "../components/ui";
import { localNumber } from "../i18n";

const OCC_BN = { scheduled: "নির্ধারিত", started: "চলছে", delayed: "দেরিতে", completed: "সম্পন্ন", incomplete: "আংশিক", missed: "মিস", unreported: "রিপোর্ট নেই", skipped: "বাদ" };
const JOB_BN = { pending: "অপেক্ষমাণ", processing: "পাঠানো হচ্ছে", sent: "পাঠানো হয়েছে", failed: "ব্যর্থ", retry: "আবার চেষ্টা", cancelled: "বাতিল", skipped: "এড়ানো" };
const KIND_BN = { hw_before: "আগাম সতর্কতা", hw_start: "শুরুর সময়", hw_start_followup: "আবার মনে করানো", hw_snooze: "পরে মনে করানো", hw_end: "শেষের প্রশ্ন", hw_summary: "দিনের সারাংশ" };

const fmt = (d) => (d ? new Date(d).toLocaleString("bn-BD", { dateStyle: "medium", timeStyle: "short" }) : "—");

function Counts({ title, data, labels }) {
  const { lang } = useNamaz();
  const entries = Object.entries(data || {});
  return (
    <Card>
      <h3 className="mb-3 font-semibold">{title}</h3>
      {entries.length === 0 ? <p className="text-sm text-gray-500">—</p> : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {entries.map(([k, n]) => (
            <div key={k} className="rounded-xl bg-gray-50 p-3 dark:bg-slate-900">
              <p className="text-xs text-gray-500">{labels[k] || k}</p>
              <p className="text-xl font-bold">{localNumber(n, lang)}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function RoutineAdmin() {
  const { supabase, isSuperAdmin, lang } = useNamaz();
  const L = (bn, en) => (lang === "bn" ? bn : en);
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [cfg, setCfg] = useState({ enabled: true, lookahead_hours: 36 });
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setErr("");
    const { data: d, error } = await supabase.rpc("hw_admin_overview");
    if (error) { setErr(error.message); return; }
    setData(d);
    setCfg({ enabled: true, lookahead_hours: 36, ...(d?.settings || {}) });
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setBusy("save");
    const hours = Math.min(96, Math.max(6, Number(cfg.lookahead_hours) || 36));
    const value = { ...(data?.settings || {}), enabled: Boolean(cfg.enabled), lookahead_hours: hours, name: "HAFIZUL WAQT" };
    const { error } = await supabase.from("platform_settings").upsert({ key: "hafizul_waqt", value, is_public: true }, { onConflict: "key" });
    setBusy("");
    if (error) return toast.error(error.message);
    toast.success(L("সংরক্ষণ হয়েছে", "Saved"));
    load();
  };

  const runNow = async () => {
    setBusy("run");
    const { data: r, error } = await supabase.rpc("hw_admin_run_planner");
    setBusy("");
    if (error) return toast.error(error.message);
    if (r?.paused) toast(L("রুটিন রিমাইন্ডার এখন বন্ধ আছে।", "Routine reminders are switched off."));
    else if (r?.ok === false) toast.error(r.error || "error");
    else toast.success(L(`পরিকল্পনা হয়েছে: ${localNumber(r?.jobs || 0, lang)}টি নতুন রিমাইন্ডার`, `Planned: ${r?.jobs || 0} new reminders`));
    load();
  };

  if (!isSuperAdmin) return <Notice tone="amber">{L("শুধু সুপার অ্যাডমিন এই অংশ দেখতে পারেন।", "Super admin only.")}</Notice>;

  return (
    <div className="space-y-4">
      <SectionTitle>{L("আমার ২৪ ঘণ্টা — রুটিন ও স্মার্ট রিমাইন্ডার", "My 24 hours — routines and smart reminders")}</SectionTitle>
      {err && <Notice tone="red">{L("রুটিন ইঞ্জিনের তথ্য আনা যায়নি। ডাটাবেস migration চালানো হয়েছে কি না দেখুন।", "Couldn't read the routine engine. Check that the database migration has run.")} ({err})</Notice>}

      <Card className="space-y-4">
        <Toggle label={L("ব্যক্তিগত রুটিন রিমাইন্ডার চালু", "Personal routine reminders on")}
          description={L("বন্ধ করলে নতুন রুটিন রিমাইন্ডার তৈরি হবে না। নামাজের রিমাইন্ডার এতে বন্ধ হয় না।", "When off, no new routine reminders are planned. Prayer reminders keep running.")}
          checked={Boolean(cfg.enabled)} onChange={(v) => setCfg({ ...cfg, enabled: v })} />
        <Field label={L("কত ঘণ্টা আগে থেকে রিমাইন্ডার সাজানো হবে (৬–৯৬)", "Plan reminders this many hours ahead (6–96)")}>
          <input type="number" min={6} max={96} className={`${inputCls} max-w-[10rem]`} value={cfg.lookahead_hours} onChange={(e) => setCfg({ ...cfg, lookahead_hours: e.target.value })} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={busy === "save"}>{L("সংরক্ষণ করুন", "Save")}</Button>
          <Button variant="outline" onClick={runNow} disabled={busy === "run"}><FiPlay aria-hidden />{L("এখনই পরিকল্পনা চালান", "Run the planner now")}</Button>
          <Button variant="ghost" onClick={load}><FiRefreshCw aria-hidden />{L("রিফ্রেশ", "Refresh")}</Button>
        </div>
        <p className="text-xs text-gray-500">{L("সার্ভার প্রতি ৫ মিনিটে নিজে থেকেই পরিকল্পনা চালায়; অ্যাপ বন্ধ থাকলেও রিমাইন্ডার যায়।", "The server plans every 5 minutes on its own, so reminders go out even when the app is closed.")}</p>
      </Card>

      {data && (
        <>
          <div className="grid grid-cols-3 gap-3">
            {[[L("রুটিন ব্যবহারকারী", "Users with a routine"), data.users], [L("চালু কাজ", "Active activities"), data.activities], [L("বিরতিতে", "Paused"), data.paused_activities]].map(([label, v]) => (
              <Card key={label} className="!p-4"><p className="text-xs text-gray-500">{label}</p><p className="text-2xl font-bold">{localNumber(v ?? 0, lang)}</p></Card>
            ))}
          </div>
          <Counts title={L("কাজ: গত ও পরের ২৪ ঘণ্টা", "Activities: last and next 24 hours")} data={data.occ_24h} labels={OCC_BN} />
          <Counts title={L("রিমাইন্ডার: গত ও পরের ২৪ ঘণ্টা", "Reminders: last and next 24 hours")} data={data.jobs_24h} labels={JOB_BN} />

          <Card>
            <h3 className="mb-3 font-semibold">{L("পরের রিমাইন্ডার", "Next reminders")}</h3>
            {(data.next_jobs || []).length === 0 ? <p className="text-sm text-gray-500">{L("এখন কোনো রিমাইন্ডার অপেক্ষায় নেই।", "Nothing queued right now.")}</p> : (
              <ul className="divide-y divide-gray-100 text-sm dark:divide-slate-700">
                {data.next_jobs.map((j, i) => <li key={i} className="flex flex-wrap justify-between gap-2 py-2"><span>{KIND_BN[j.kind] || j.kind} · {j.channel}</span><span className="text-gray-500">{fmt(j.scheduled_at)}</span></li>)}
              </ul>
            )}
          </Card>

          <Card>
            <h3 className="mb-3 font-semibold">{L("ব্যর্থ বা আবার চেষ্টার অপেক্ষায় (৭ দিন)", "Failed or waiting to retry (7 days)")}</h3>
            {(data.failed || []).length === 0 ? <p className="text-sm text-gray-500">{L("কোনো ব্যর্থতা নেই।", "No failures.")}</p> : (
              <ul className="divide-y divide-gray-100 text-sm dark:divide-slate-700">
                {data.failed.map((j, i) => (
                  <li key={i} className="py-2">
                    <div className="flex flex-wrap justify-between gap-2"><span>{KIND_BN[j.kind] || j.kind} · {j.channel} · {L(`${localNumber(j.attempts, lang)} বার চেষ্টা`, `${j.attempts} attempts`)}</span><span className="text-gray-500">{fmt(j.scheduled_at)}</span></div>
                    {j.error && <p className="mt-1 break-words text-xs text-red-600">{j.error}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h3 className="mb-3 font-semibold">{L("পরিকল্পনাকারীর লগ", "Planner log")}</h3>
            {(data.planner || []).length === 0 ? <p className="text-sm text-gray-500">{L("এখনো কোনো লগ নেই।", "No log yet.")}</p> : (
              <ul className="space-y-1 text-sm">
                {data.planner.map((p, i) => <li key={i} className={p.status === "error" ? "text-red-600" : ""}><span className="text-gray-500">{fmt(p.at)}</span> · {p.message}</li>)}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
