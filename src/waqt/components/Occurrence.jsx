/* eslint-disable react/prop-types */
// One planned activity on a day: time, status and the right next action.
import { useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { FaCheck, FaClock, FaEdit, FaForward, FaPen, FaPlay, FaRegClock, FaTimes } from "react-icons/fa";
import { CATEGORY, PRIORITIES, fmtClock, fmtDuration, localDate, localTime, zonedDateTime } from "../lib/activities";
import { STATUS, liveStatus } from "../lib/stats";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Badge, Button, Field, Modal, inputCls } from "./kit";

export const colorOf = (activity) => activity?.color || CATEGORY[activity?.category]?.color || "#0B6B57";

export function StatusBadge({ status }) {
  const { lang } = useL();
  const s = STATUS[status] || STATUS.scheduled;
  return <Badge tone={s.tone}>{s[lang]}</Badge>;
}

export function RescheduleModal({ occ, onClose }) {
  const { tz, reschedule, activityById } = useWaqt();
  const { L } = useL();
  const a = activityById.get(occ?.activity_id);
  const [date, setDate] = useState(() => (occ ? localDate(new Date(occ.planned_start), tz) : ""));
  const [time, setTime] = useState(() => (occ ? localTime(new Date(Math.max(Date.now() + 15 * 60000, new Date(occ.planned_start).getTime())), tz) : ""));
  const [busy, setBusy] = useState(false);
  if (!occ) return null;
  const save = async () => {
    setBusy(true);
    try {
      const at = zonedDateTime(date, time, a?.timezone || tz);
      if (at.getTime() < Date.now() - 60000) throw new Error(L("অতীতের সময়ে সরানো যায় না", "Cannot move to a past time"));
      await reschedule(occ.id, at);
      toast.success(L("নতুন সময়ে সরানো হয়েছে — রিমাইন্ডার নতুন করে সাজানো হলো", "Moved — reminders re-planned"));
      onClose();
    } catch (e) { toast.error(e?.message || String(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={L("অন্য সময়ে সরান", "Reschedule")}>
      <p className="mb-3 text-sm text-gray-600 dark:text-slate-300">{a?.title} · {L("শুধু এই দিনের জন্য", "This day only")}</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={L("তারিখ", "Date")}><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={L("শুরু", "Start")}><input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>{L("বাতিল", "Cancel")}</Button>
        <Button onClick={save} disabled={busy || !date || !time}>{L("সরান", "Move")}</Button>
      </div>
    </Modal>
  );
}

export function OccurrenceRow({ occ, now = new Date(), compact = false }) {
  const { activityById, tz, respond } = useWaqt();
  const { L, lang } = useL();
  const [busy, setBusy] = useState("");
  const [moving, setMoving] = useState(false);
  const a = activityById.get(occ.activity_id);
  const st = liveStatus(occ, now);
  const color = colorOf(a);
  const prio = PRIORITIES.find((p) => p.key === a?.priority);
  const minutes = Math.round((new Date(occ.planned_end) - new Date(occ.planned_start)) / 60000);

  const act = async (action, minutesArg = null) => {
    setBusy(action);
    try {
      const r = await respond(occ.id, action, minutesArg);
      const snooze = r?.snooze_until ? Math.max(1, Math.round((new Date(r.snooze_until) - Date.now()) / 60000)) : 10;
      const msg = {
        started: L("শুরুর সময় সংরক্ষিত — মাশাআল্লাহ", "Start saved — great"),
        not_started: L("সংরক্ষিত। একটু পর আবার মনে করাব।", "Saved. We'll remind you again shortly."),
        later: L(`${snooze} মিনিট পর আবার মনে করাব`, `We'll remind you in ${snooze} minutes`),
        skip: L("আজকের জন্য বাদ দেওয়া হলো", "Skipped for today"),
      }[action];
      if (msg) toast.success(msg);
    } catch (e) { toast.error(e?.message || String(e)); } finally { setBusy(""); }
  };

  const started = occ.status === "started";
  const waitingStart = !started && ["active", "delayed"].includes(st) && new Date(occ.planned_start) <= now && new Date(occ.planned_end) > now;
  return (
    <div className={`group relative flex gap-3 rounded-2xl border bg-white p-3 transition hover:shadow-md dark:bg-slate-800 ${st === "active" ? "border-blue-400 ring-2 ring-blue-100 dark:border-blue-500 dark:ring-blue-900/50" : "border-gray-200/80 dark:border-slate-700"}`}>
      <span className="w-1.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-xs font-semibold text-gray-500 dark:text-slate-400">{fmtClock(occ.planned_start, tz, lang)} – {fmtClock(occ.planned_end, tz, lang)}</span>
          <StatusBadge status={st} />
          {occ.rescheduled && <Badge tone="blue"><FaRegClock />{L("সরানো", "Moved")}</Badge>}
          {["high", "critical"].includes(a?.priority) && <Badge tone={a.priority === "critical" ? "red" : "amber"}>{prio?.[lang]}</Badge>}
        </div>
        <p className="mt-0.5 truncate font-semibold text-gray-900 dark:text-white">{a?.title || L("(মুছে ফেলা কাজ)", "(deleted activity)")}</p>
        {!compact && (
          <p className="text-xs text-gray-500 dark:text-slate-400">
            {CATEGORY[a?.category]?.[lang]} · {fmtDuration(minutes, lang)}
            {occ.actual_start && ` · ${L("শুরু", "started")} ${fmtClock(occ.actual_start, tz, lang)}`}
            {occ.actual_minutes != null && ` · ${L("প্রকৃত", "actual")} ${fmtDuration(occ.actual_minutes, lang)}`}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {waitingStart && (
            <>
              <Button className="!min-h-[32px] !px-3 !py-1 text-xs" onClick={() => act("started")} disabled={Boolean(busy)}><FaPlay />{L("শুরু করেছি", "Started")}</Button>
              <Button variant="outline" className="!min-h-[32px] !px-3 !py-1 text-xs" onClick={() => act("not_started")} disabled={Boolean(busy)}><FaTimes />{L("শুরু করিনি", "Not started")}</Button>
              <Button variant="outline" className="!min-h-[32px] !px-3 !py-1 text-xs" onClick={() => act("later")} disabled={Boolean(busy)}><FaClock />{L("পরে মনে করান", "Remind later")}</Button>
            </>
          )}
          {["active", "awaiting", "delayed", "unreported"].includes(st) && (started || new Date(occ.planned_end) <= now) && (
            <Link to={`/routine/checkin/${occ.id}?step=report`} className="btn btn-xs h-8 min-h-0 rounded-lg border-0 bg-sky-500 px-3 text-white hover:bg-sky-600"><FaCheck />{L("শেষ — রিপোর্ট দিন", "Finish & report")}</Link>
          )}
          {["completed", "incomplete"].includes(st) && (
            <Link to={`/routine/checkin/${occ.id}`} className="btn btn-ghost btn-xs h-8 min-h-0 rounded-lg text-blue-700 dark:text-blue-200"><FaPen />{L("রিপোর্ট দেখুন", "View report")}</Link>
          )}
          {st === "missed" && (
            <Link to={`/routine/checkin/${occ.id}?step=report`} className="btn btn-ghost btn-xs h-8 min-h-0 rounded-lg text-blue-700 dark:text-blue-200"><FaPen />{L("পরে করেছি? রিপোর্ট দিন", "Did it later? Report")}</Link>
          )}
          {["upcoming", "delayed"].includes(st) && new Date(occ.planned_start) > now && (
            <>
              <Button variant="ghost" className="!min-h-[32px] !px-2 !py-1 text-xs" onClick={() => setMoving(true)}><FaRegClock />{L("সরান", "Move")}</Button>
              <Button variant="ghost" className="!min-h-[32px] !px-2 !py-1 text-xs" onClick={() => act("skip")} disabled={Boolean(busy)}><FaForward />{L("আজ বাদ", "Skip today")}</Button>
            </>
          )}
          {a && !compact && <Link to={`/routine/schedule?edit=${a.id}`} className="btn btn-ghost btn-xs ms-auto h-8 min-h-0 rounded-lg text-gray-500 opacity-70 group-hover:opacity-100" aria-label={L("সম্পাদনা", "Edit")}><FaEdit /></Link>}
        </div>
      </div>
      {moving && <RescheduleModal occ={occ} onClose={() => setMoving(false)} />}
    </div>
  );
}
