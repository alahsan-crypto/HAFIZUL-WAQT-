/* eslint-disable react/prop-types */
// A 24-hour strip: planned blocks (colour = category), status shading,
// prayer markers and a "now" line.
import { localDate, localTime, fmtClock } from "../lib/activities";
import { liveStatus } from "../lib/stats";
import { colorOf } from "./Occurrence";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";

const mod = (d, tz) => { const [h, m] = localTime(new Date(d), tz).split(":").map(Number); return h * 60 + m; };

export default function DayBar({ occs = [], date, now = new Date(), prayers = [] }) {
  const { tz, activityById } = useWaqt();
  const { lang } = useL();
  const isToday = date === localDate(now, tz);
  const nowM = mod(now, tz);
  return (
    <div>
      <div className="relative h-14 overflow-hidden rounded-xl bg-gray-100 dark:bg-slate-900">
        {[6, 12, 18].map((h) => <span key={h} className="absolute inset-y-0 w-px bg-gray-300/70 dark:bg-slate-700" style={{ left: `${(h / 24) * 100}%` }} />)}
        {occs.map((o) => {
          const s = localDate(new Date(o.planned_start), tz) < date ? 0 : mod(o.planned_start, tz);
          let e = localDate(new Date(o.planned_end), tz) > date ? 1440 : mod(o.planned_end, tz);
          if (e <= s) e = Math.min(1440, s + 5);
          const st = liveStatus(o, now);
          const a = activityById.get(o.activity_id);
          const faded = ["missed", "skipped", "unreported"].includes(st);
          return (
            <span key={o.id} title={`${a?.title || ""} · ${fmtClock(o.planned_start, tz, lang)}–${fmtClock(o.planned_end, tz, lang)}`}
              className={`absolute top-2 bottom-2 rounded-md border-2 ${st === "completed" ? "border-green-500" : st === "missed" ? "border-red-500" : "border-transparent"}`}
              style={{ left: `${(s / 1440) * 100}%`, width: `max(4px, ${((e - s) / 1440) * 100}%)`, background: colorOf(a), opacity: faded ? 0.35 : 0.9 }} />
          );
        })}
        {prayers.map((p) => (
          <span key={p.key} title={p.label} className="absolute top-0 h-2 w-2 -translate-x-1/2 rotate-45 bg-gold-500" style={{ left: `${(mod(p.time, tz) / 1440) * 100}%` }} />
        ))}
        {isToday && <span className="absolute inset-y-0 w-0.5 bg-red-500 shadow-[0_0_0_2px_rgba(239,68,68,.25)]" style={{ left: `${(nowM / 1440) * 100}%` }} aria-hidden="true" />}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-gray-500 dark:text-slate-400"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    </div>
  );
}
