/* eslint-disable react/prop-types */
// HAFIZUL WAQT — every activity of the 24-hour plan: list, week view, editor.
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { FaBell, FaCalendarAlt, FaCopy, FaEdit, FaList, FaPause, FaPlay, FaPlus, FaQuestionCircle, FaSearch, FaTrash } from "react-icons/fa";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Badge, Button, Card, Empty, Modal, PageHeader, Spinner, inputCls, usePageTitle } from "../components/kit";
import ActivityForm from "../components/ActivityForm";
import { colorOf } from "../components/Occurrence";
import {
  CATEGORIES, CATEGORY, PRIORITIES, addDays, beforeOffsets, describeRepeat, endTime, fmtDate, fmtDuration, newActivity, numL, repeatsOn,
} from "../lib/activities";

const PART = [
  { key: "night", from: 0, to: 5, bn: "রাত", en: "Night" },
  { key: "morning", from: 5, to: 12, bn: "সকাল", en: "Morning" },
  { key: "afternoon", from: 12, to: 17, bn: "দুপুর ও বিকাল", en: "Afternoon" },
  { key: "evening", from: 17, to: 21, bn: "সন্ধ্যা", en: "Evening" },
  { key: "late", from: 21, to: 24, bn: "রাত", en: "Late evening" },
];
const hourOf = (t) => Number(String(t || "0").slice(0, 2));
const clock12 = (t, lang) => {
  const [h, m] = String(t || "00:00").split(":").map(Number);
  const d = new Date(Date.UTC(2000, 0, 1, h, m));
  return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" }).format(d);
};

function ActivityCard({ a, onEdit, onToggle, onDuplicate, onDelete, busy }) {
  const { L, lang } = useL();
  const before = beforeOffsets(a.advance_minutes, a.repeat_every_minutes, a.max_reminders);
  const prio = PRIORITIES.find((p) => p.key === a.priority);
  const paused = a.status === "paused";
  return (
    <div className={`group flex gap-3 rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm transition hover:shadow-md dark:border-slate-700 dark:bg-slate-800 ${paused ? "opacity-70" : ""}`}>
      <div className="flex w-16 shrink-0 flex-col items-center">
        <span className="font-mono text-sm font-bold text-gray-900 dark:text-white">{clock12(a.start_time, lang)}</span>
        <span className="my-1 w-1 flex-1 rounded-full" style={{ background: colorOf(a) }} />
        <span className="font-mono text-[11px] text-gray-500">{clock12(endTime(a.start_time, a.duration_minutes), lang)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="me-1 truncate font-semibold text-gray-900 dark:text-white">{a.title}</h3>
          <Badge tone="slate">{CATEGORY[a.category]?.[lang]}</Badge>
          {a.priority !== "medium" && <Badge tone={prio?.tone}>{prio?.[lang]}</Badge>}
          {paused && <Badge tone="amber"><FaPause />{L("বিরতিতে", "Paused")}</Badge>}
        </div>
        {a.description && <p className="mt-0.5 line-clamp-2 text-sm text-gray-600 dark:text-slate-300">{a.description}</p>}
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-slate-400">
          <span className="flex items-center gap-1"><FaCalendarAlt />{describeRepeat(a, lang)} · {fmtDuration(a.duration_minutes, lang)}</span>
          <span className="flex items-center gap-1"><FaBell />{before.length ? L(`${numL(before.length, lang)}টি আগাম (${before.slice(0, 4).map((m) => numL(m, lang)).join(", ")}${before.length > 4 ? "…" : ""} মি.)`, `${before.length} before (${before.slice(0, 4).join(", ")}${before.length > 4 ? "…" : ""} min)`) : L("আগাম নেই", "No advance")}{a.ask_on_start ? L(" · শুরুতে হাজিরা", " · start check-in") : ""}</span>
          {a.ask_on_end && <span className="flex items-center gap-1"><FaQuestionCircle />{L(`শেষে ${numL((a.questions || []).length, lang)}টি প্রশ্ন`, `${(a.questions || []).length} questions at the end`)}</span>}
          <span>{(a.channels || []).map((c) => (c === "push" ? L("ডিভাইস", "Device") : c === "in_app" ? L("ইনবক্স", "Inbox") : L("ইমেইল", "Email"))).join(" · ")}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Button variant="outline" className="!min-h-[32px] !px-3 !py-1 text-xs" onClick={onEdit}><FaEdit />{L("সম্পাদনা", "Edit")}</Button>
          <Button variant="ghost" className="!min-h-[32px] !px-3 !py-1 text-xs" onClick={onToggle} disabled={busy}>{paused ? <><FaPlay />{L("চালু করুন", "Resume")}</> : <><FaPause />{L("বিরতি", "Pause")}</>}</Button>
          <Button variant="ghost" className="!min-h-[32px] !px-3 !py-1 text-xs" onClick={onDuplicate} disabled={busy}><FaCopy />{L("কপি", "Duplicate")}</Button>
          <Button variant="ghost" className="!min-h-[32px] !px-3 !py-1 text-xs text-red-600 hover:bg-red-50" onClick={onDelete} disabled={busy}><FaTrash />{L("মুছুন", "Delete")}</Button>
        </div>
      </div>
    </div>
  );
}

function WeekView({ list, today, onEdit, onNew }) {
  const { L, lang } = useL();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  return (
    <div className="hw-scroll overflow-x-auto">
      <div className="grid min-w-[900px] grid-cols-7 gap-2">
        {days.map((d) => {
          const items = list.filter((a) => a.status === "active" && repeatsOn(a, d)).sort((x, y) => x.start_time.localeCompare(y.start_time));
          return (
            <div key={d} className={`rounded-2xl border p-2 ${d === today ? "border-brand-400 bg-brand-50/50 dark:border-brand-600 dark:bg-brand-900/20" : "border-gray-200 bg-white dark:border-slate-700 dark:bg-slate-800"}`}>
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-gray-700 dark:text-slate-200">{fmtDate(d, lang)}</span>
                <button type="button" onClick={() => onNew(d)} className="grid h-6 w-6 place-items-center rounded-full text-xs text-brand-700 hover:bg-brand-100 dark:text-brand-200" aria-label={L("এই দিনে কাজ যোগ", "Add on this day")}><FaPlus /></button>
              </div>
              <div className="space-y-1.5">
                {items.map((a) => (
                  <button key={a.id} type="button" onClick={() => onEdit(a)} className="block w-full rounded-lg px-2 py-1.5 text-start text-[11px] text-white shadow-sm transition hover:brightness-110" style={{ background: colorOf(a) }}>
                    <span className="block font-mono opacity-90">{clock12(a.start_time, lang)}</span>
                    <span className="block truncate font-semibold">{a.title}</span>
                  </button>
                ))}
                {!items.length && <p className="px-1 py-3 text-center text-[11px] text-gray-400">{L("খালি", "Free")}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Schedule() {
  const { activities, prefs, today, loading, saveActivity, setActivityStatus, deleteActivity, duplicateActivity } = useWaqt();
  const { L, lang } = useL();
  usePageTitle(L("সময়সূচি", "Schedule"));
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState("list");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [show, setShow] = useState("all");
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [confirmDel, setConfirmDel] = useState(null);

  // Deep links: ?new=1[&date=&time=&category=]  ?edit=<id>
  useEffect(() => {
    if (params.get("new")) {
      setEditing(newActivity(prefs, { date: params.get("date") || today, time: params.get("time") || "07:00", category: params.get("category") || "study" }));
    } else if (params.get("edit")) {
      const a = activities.find((x) => x.id === params.get("edit"));
      if (a) setEditing({ ...a });
      else if (!loading) toast.error(L("কাজটি পাওয়া যায়নি", "Activity not found"));
    }
  }, [params, activities, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => { setEditing(null); if (params.get("new") || params.get("edit")) setParams({}, { replace: true }); };
  const save = async (form) => {
    setSaving(true);
    try {
      await saveActivity(form);
      toast.success(form.id ? L("পরিবর্তন সংরক্ষিত — রিমাইন্ডার নতুন করে সাজানো হলো", "Saved — reminders re-planned") : L("কাজ যোগ হয়েছে — রিমাইন্ডার সাজানো হলো", "Activity added — reminders planned"));
      close();
    } catch (e) { toast.error(e?.message || String(e)); } finally { setSaving(false); }
  };
  const run = async (id, fn, ok) => {
    setBusyId(id);
    try { await fn(); if (ok) toast.success(ok); } catch (e) { toast.error(e?.message || String(e)); } finally { setBusyId(""); }
  };
  const doDelete = async (a) => {
    await run(a.id, () => deleteActivity(a.id), L("মুছে ফেলা হয়েছে", "Deleted"));
    setConfirmDel(null); close();
  };

  const filtered = useMemo(() => activities
    .filter((a) => (show === "all" ? true : a.status === show))
    .filter((a) => (cat ? a.category === cat : true))
    .filter((a) => (q ? `${a.title} ${a.description || ""}`.toLowerCase().includes(q.toLowerCase()) : true))
    .sort((x, y) => x.start_time.localeCompare(y.start_time)), [activities, show, cat, q]);

  const totalDaily = activities.filter((a) => a.status === "active" && repeatsOn(a, today)).reduce((t, a) => t + Number(a.duration_minutes || 0), 0);

  return (
    <div className="space-y-5">
      <PageHeader icon={<FaCalendarAlt />} title={L("আমার ২৪ ঘণ্টার সময়সূচি", "My 24-hour schedule")}
        subtitle={L(`${numL(activities.length, lang)}টি কাজ · আজ পরিকল্পিত ${fmtDuration(totalDaily, lang)}`, `${activities.length} activities · ${fmtDuration(totalDaily, lang)} planned today`)}
        actions={<Button onClick={() => setEditing(newActivity(prefs, { date: today }))}><FaPlus />{L("নতুন কাজ", "New activity")}</Button>} />

      <Card className="!p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <FaSearch className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className={`${inputCls} ps-9`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("কাজ খুঁজুন", "Search activities")} aria-label={L("খুঁজুন", "Search")} />
          </div>
          <select className={`${inputCls} w-auto`} value={cat} onChange={(e) => setCat(e.target.value)} aria-label={L("ধরন", "Category")}>
            <option value="">{L("সব ধরন", "All categories")}</option>
            {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c[lang]}</option>)}
          </select>
          <select className={`${inputCls} w-auto`} value={show} onChange={(e) => setShow(e.target.value)} aria-label={L("অবস্থা", "Status")}>
            <option value="all">{L("সব", "All")}</option>
            <option value="active">{L("চালু", "Active")}</option>
            <option value="paused">{L("বিরতিতে", "Paused")}</option>
          </select>
          <div className="join">
            <button type="button" className={`btn join-item btn-sm ${view === "list" ? "btn-primary text-white" : ""}`} onClick={() => setView("list")}><FaList />{L("তালিকা", "List")}</button>
            <button type="button" className={`btn join-item btn-sm ${view === "week" ? "btn-primary text-white" : ""}`} onClick={() => setView("week")}><FaCalendarAlt />{L("সপ্তাহ", "Week")}</button>
          </div>
        </div>
      </Card>

      {loading && !activities.length ? <div className="py-16 text-center"><Spinner /></div>
        : !activities.length ? (
          <Empty icon={<FaCalendarAlt />} title={L("এখনো কোনো কাজ নেই", "No activities yet")}
            action={<Button onClick={() => setEditing(newActivity(prefs, { date: today }))}><FaPlus />{L("প্রথম কাজ যোগ করুন", "Add your first activity")}</Button>}>
            {L("ঘুম থেকে ওঠা থেকে ঘুমাতে যাওয়া পর্যন্ত প্রতিটি কাজ যোগ করুন। প্রতিটির আগে, শুরুতে ও শেষে মনে করানো হবে।", "Add everything from waking up to sleeping. Each one gets reminders before, at the start and at the end.")}
          </Empty>
        ) : view === "week" ? (
          <WeekView list={filtered} today={today} onEdit={(a) => setEditing({ ...a })} onNew={(d) => setEditing(newActivity(prefs, { date: d }))} />
        ) : (
          <div className="space-y-6">
            {PART.map((p) => {
              const items = filtered.filter((a) => hourOf(a.start_time) >= p.from && hourOf(a.start_time) < p.to);
              if (!items.length) return null;
              return (
                <section key={p.key}>
                  <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-slate-400">{p[lang]}</h2>
                  <div className="grid gap-3 xl:grid-cols-2">
                    {items.map((a) => (
                      <ActivityCard key={a.id} a={a} busy={busyId === a.id}
                        onEdit={() => setEditing({ ...a })}
                        onToggle={() => run(a.id, () => setActivityStatus(a.id, a.status === "paused" ? "active" : "paused"), a.status === "paused" ? L("আবার চালু — রিমাইন্ডার সাজানো হলো", "Resumed — reminders planned") : L("বিরতিতে — রিমাইন্ডার বন্ধ", "Paused — reminders stopped"))}
                        onDuplicate={() => run(a.id, () => duplicateActivity(a), L("কপি তৈরি হয়েছে", "Duplicated"))}
                        onDelete={() => setConfirmDel(a)} />
                    ))}
                  </div>
                </section>
              );
            })}
            {!filtered.length && <p className="py-8 text-center text-sm text-gray-500">{L("এই ফিল্টারে কোনো কাজ নেই", "No activities match this filter")}</p>}
          </div>
        )}

      <Modal open={Boolean(editing)} onClose={close} wide title={editing?.id ? L("কাজ সম্পাদনা", "Edit activity") : L("নতুন কাজ", "New activity")}>
        {editing && <ActivityForm key={editing.id || "new"} initial={editing} saving={saving} onSave={save} onCancel={close} onDelete={editing.id ? () => setConfirmDel(editing) : null} />}
      </Modal>

      <Modal open={Boolean(confirmDel)} onClose={() => setConfirmDel(null)} title={L("কাজটি মুছবেন?", "Delete this activity?")}>
        <p className="text-sm text-gray-600 dark:text-slate-300">{L(`“${confirmDel?.title}” এবং এর আসন্ন রিমাইন্ডারগুলো মুছে যাবে। আগের ইতিহাস ও রিপোর্টও মুছে যাবে। শুধু থামাতে চাইলে ‘বিরতি’ ব্যবহার করুন।`, `“${confirmDel?.title}” and its upcoming reminders will be removed, along with its history and reports. To just stop it, use Pause.`)}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmDel(null)}>{L("বাতিল", "Cancel")}</Button>
          <Button variant="danger" onClick={() => doDelete(confirmDel)} disabled={busyId === confirmDel?.id}><FaTrash />{L("মুছুন", "Delete")}</Button>
        </div>
      </Modal>
    </div>
  );
}
