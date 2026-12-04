import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { FaBell, FaLock } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";
import { Button, Spinner } from "../components/ui";
import { currentSubscription, pushSupported, subscribePush } from "../lib/push";
import { KIND_LABELS, VIA_LABELS, actionTarget, groupByDay, hasPrayedAction, trackerPrayer, upsertItem } from "../lib/inbox";

const DONE = ["on_time", "late", "qada", "jamaat"];

/**
 * Chat-style inbox behind the bell: every reminder, Gmail message, nasihat, হাজিরা
 * request and admin message arrives here instantly, like a WhatsApp chat. Read-only:
 * users cannot send messages, only read them and give their prayer attendance.
 */
const Inbox = () => {
  const { user, supabase, refreshUnread, lang, timeZone } = useNamaz();
  const L = (bn, en) => (lang === "en" ? en : bn);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newIds, setNewIds] = useState(() => new Set());
  const [tracked, setTracked] = useState({});
  const [push, setPush] = useState("checking");
  const [busy, setBusy] = useState("");
  const bottom = useRef(null);

  const load = useCallback(async () => {
    if (!supabase || !user) return;
    const { data } = await supabase.from("in_app_notifications").select("*").eq("user_id", user.id)
      .order("created_at", { ascending: false }).limit(200);
    const rows = (data || []).reverse();
    setItems(rows);
    setNewIds(new Set(rows.filter((r) => !r.read_at).map((r) => r.id)));
    setLoading(false);
  }, [supabase, user]);
  useEffect(() => { load(); }, [load]);

  // New messages appear instantly (Supabase Realtime).
  useEffect(() => {
    if (!supabase || !user) return undefined;
    const ch = supabase.channel(`inbox-page-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "in_app_notifications", filter: `user_id=eq.${user.id}` }, (e) => {
        if (e.eventType === "DELETE") return;
        setItems((prev) => upsertItem(prev, e.new));
        if (e.eventType === "INSERT") setNewIds((s) => new Set([...s, e.new.id]));
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, user]);

  // Opening the chat reads the messages (like WhatsApp), so the bell count clears.
  const unreadCount = items.filter((i) => !i.read_at).length;
  useEffect(() => {
    if (!supabase || !unreadCount || document.visibilityState !== "visible") return undefined;
    const t = setTimeout(async () => {
      await supabase.rpc("mark_notifications_read", { _ids: null });
      const now = new Date().toISOString();
      setItems((prev) => prev.map((i) => (i.read_at ? i : { ...i, read_at: now })));
      refreshUnread();
    }, 1200);
    return () => clearTimeout(t);
  }, [supabase, unreadCount, refreshUnread]);

  // Keep the newest message in view.
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [items.length, loading]);

  // Which prayers already have attendance (to show "হাজিরা দেওয়া হয়েছে").
  const dates = useMemo(() => [...new Set(items.map((i) => i.meta?.date).filter(Boolean))], [items]);
  useEffect(() => {
    if (!supabase || !user || !dates.length) return;
    supabase.from("prayer_tracking").select("prayer_date,prayer,status").eq("user_id", user.id).in("prayer_date", dates)
      .then(({ data }) => setTracked(Object.fromEntries((data || []).filter((r) => DONE.includes(r.status)).map((r) => [`${r.prayer_date}|${r.prayer}`, r.status]))));
  }, [supabase, user, dates]);

  // Does this phone ring? (push permission + subscription)
  const checkPush = useCallback(async () => {
    if (!pushSupported()) return setPush("unsupported");
    if (Notification.permission === "denied") return setPush("blocked");
    setPush((await currentSubscription()) && Notification.permission === "granted" ? "on" : "off");
  }, []);
  useEffect(() => { checkPush(); }, [checkPush]);

  const enablePush = async () => {
    setBusy("push");
    try {
      await subscribePush(supabase, user.id);
      await supabase.from("notification_preferences").update({ push_enabled: true, push_consent_at: new Date().toISOString() }).eq("user_id", user.id);
      toast.success(L("এই ফোনে নোটিফিকেশন চালু হয়েছে", "Notifications are on for this device"));
    } catch (e) {
      toast.error(e?.message === "blocked" ? L("ব্রাউজার সেটিংসে নোটিফিকেশন Allow করুন", "Allow notifications in browser settings") : L("চালু করা যায়নি", "Could not turn on"));
    }
    setBusy(""); checkPush();
  };
  const sendTest = async () => {
    setBusy("test");
    const { error } = await supabase.functions.invoke("notification-test", { body: { language: lang === "en" ? "en" : "bn" } });
    setBusy("");
    if (error) toast.error(L("এক মিনিট পরে আবার চেষ্টা করুন", "Try again in a minute"));
    else toast.success(L("টেস্ট পাঠানো হয়েছে, কয়েক সেকেন্ডের মধ্যে আসবে", "Test sent, it arrives in a few seconds"));
  };
  const markPrayed = async (n) => {
    const prayer = trackerPrayer(n.meta?.prayer);
    if (!prayer || !n.meta?.date) return;
    setBusy(n.id);
    const { error } = await supabase.from("prayer_tracking")
      .upsert({ user_id: user.id, prayer_date: n.meta.date, prayer, status: "on_time" }, { onConflict: "user_id,prayer_date,prayer" });
    setBusy("");
    if (error) return toast.error(L("সংরক্ষণ করা যায়নি", "Could not save"));
    setTracked((t) => ({ ...t, [`${n.meta.date}|${prayer}`]: "on_time" }));
    toast.success(L("আলহামদুলিল্লাহ 🤲 হাজিরা সংরক্ষিত", "Alhamdulillah 🤲 attendance saved"));
  };

  if (!user) {
    return (
      <div className="py-10 text-center">
        <p className="mb-3">{L("ইনবক্স দেখতে লগইন করুন", "Log in to see your inbox")}</p>
        <Link className="rounded-lg bg-primary px-4 py-2 text-white" to="/namaz/login">{L("লগইন", "Log in")}</Link>
      </div>
    );
  }

  const dayLabel = (day) => {
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    const today = fmt.format(new Date());
    const yesterday = fmt.format(new Date(Date.now() - 86400000));
    if (day === today) return L("আজ", "Today");
    if (day === yesterday) return L("গতকাল", "Yesterday");
    return new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === "en" ? "en-GB" : "bn-BD", { day: "numeric", month: "long", year: "numeric" });
  };
  const timeOf = (iso) => new Date(iso).toLocaleTimeString(lang === "en" ? "en-GB" : "bn-BD", { hour: "numeric", minute: "2-digit", timeZone });
  const vias = VIA_LABELS[lang === "en" ? "en" : "bn"];
  const kinds = KIND_LABELS[lang === "en" ? "en" : "bn"];
  const groups = groupByDay(items, timeZone);
  const firstNew = items.find((i) => newIds.has(i.id))?.id;

  return (
    <div className="-m-4 flex h-[calc(100dvh-9rem)] min-h-[28rem] flex-col overflow-hidden sm:-m-6">
      {/* Chat header */}
      <div className="flex items-center gap-3 border-b border-gray-200 bg-primary px-4 py-3 text-white dark:border-slate-700">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/20 text-xl">🕌</span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-tight">{L("নামাজ সহকারী", "Prayer assistant")}</p>
          <p className="truncate text-xs text-white/80">{L("নামাজের সময়, জামাত, নসিহত ও অ্যাডমিনের বার্তা", "Prayer times, jamaat, nasihat and admin messages")}</p>
        </div>
        <FaBell aria-hidden />
      </div>

      {/* Does this phone ring? */}
      {push !== "on" && push !== "checking" && (
        <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <span className="flex-1">
            {push === "blocked" ? L("এই ফোনে নোটিফিকেশন ব্লক করা আছে। ব্রাউজার সেটিংস থেকে Allow করলে নোটিফিকেশন বাজবে।", "Notifications are blocked here. Allow them in browser settings so they ring.")
              : push === "unsupported" ? L("এই ব্রাউজারে নোটিফিকেশন বাজবে না। iPhone-এ সাইটটি হোম স্ক্রিনে যোগ করে খুলুন।", "This browser can't ring. On iPhone, add the site to the home screen and open it from there.")
                : L("এই ফোনে নোটিফিকেশন বন্ধ, তাই বাজবে না। চালু করুন:", "Notifications are off on this device, so it won't ring. Turn on:")}
          </span>
          {push === "off" && <Button onClick={enablePush} disabled={busy === "push"}>{busy === "push" ? <Spinner /> : L("🔔 নোটিফিকেশন চালু করুন", "🔔 Turn on")}</Button>}
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto bg-[#efeae2] px-3 py-4 dark:bg-slate-950" role="log" aria-live="polite">
        {loading ? <div className="py-10 text-center"><Spinner /></div> : items.length === 0 ? (
          <p className="mx-auto mt-10 max-w-xs rounded-xl bg-white/80 p-4 text-center text-sm text-gray-600 dark:bg-slate-800 dark:text-slate-300">
            {L("এখনো কোনো বার্তা নেই। নামাজের সময় হলে বার্তা এখানে সঙ্গে সঙ্গে চলে আসবে।", "No messages yet. They appear here instantly when it's prayer time.")}
          </p>
        ) : groups.map((g) => (
          <div key={g.day} className="space-y-2">
            <div className="sticky top-0 z-10 flex justify-center">
              <span className="rounded-lg bg-white/90 px-3 py-1 text-xs font-medium text-gray-600 shadow-sm dark:bg-slate-800 dark:text-slate-300">{dayLabel(g.day)}</span>
            </div>
            {g.items.map((n) => {
              const prayer = trackerPrayer(n.meta?.prayer);
              const done = prayer && n.meta?.date ? tracked[`${n.meta.date}|${prayer}`] : null;
              const actions = (Array.isArray(n.actions) ? n.actions : []).map((a) => ({ ...a, t: actionTarget(a.url) })).filter((a) => a.t);
              return (
                <div key={n.id}>
                  {n.id === firstNew && (
                    <div className="my-2 flex justify-center"><span className="rounded-full bg-primary/15 px-3 py-0.5 text-xs font-semibold text-primary">{L("নতুন বার্তা", "New messages")}</span></div>
                  )}
                  <div className="flex items-end gap-2">
                    <span className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-sm shadow-sm dark:bg-slate-800">{n.meta?.adhan ? "🕌" : "🔔"}</span>
                    <div className="relative max-w-[85%] rounded-2xl rounded-bl-sm bg-white px-3 py-2 shadow-sm dark:bg-slate-800">
                      {kinds[n.kind] && <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary">{kinds[n.kind]}</p>}
                      <p className="font-semibold text-gray-900 dark:text-white">{n.title}</p>
                      {n.body && <p className="whitespace-pre-line text-sm text-gray-700 dark:text-slate-200">{n.body}</p>}
                      {(actions.length > 0 || (prayer && n.meta?.date && !hasPrayedAction(n))) && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {actions.map((a, i) => a.t.internal
                            ? <Link key={i} to={a.t.href} className="rounded-full border border-primary/40 px-3 py-1 text-xs font-medium text-primary hover:bg-primary/10">{a.label}</Link>
                            : <a key={i} href={a.t.href} target="_blank" rel="noopener noreferrer" className="rounded-full border border-primary/40 px-3 py-1 text-xs font-medium text-primary hover:bg-primary/10">{a.label}</a>)}
                          {prayer && n.meta?.date && !hasPrayedAction(n) && (done
                            ? <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-medium text-green-800 dark:bg-green-900 dark:text-green-100">✓ {L("হাজিরা দেওয়া হয়েছে", "Attendance given")}</span>
                            : <button type="button" disabled={busy === n.id} onClick={() => markPrayed(n)}
                              className="rounded-full bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-60">✅ {L("নামাজ পড়েছি (হাজিরা)", "I prayed (attendance)")}</button>)}
                        </div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center justify-end gap-1.5 text-[11px] text-gray-500 dark:text-slate-400">
                        {(n.via || []).map((v) => vias[v] && <span key={v} className="rounded bg-gray-100 px-1.5 dark:bg-slate-700">{vias[v]}</span>)}
                        <span>{timeOf(n.created_at)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
        <div ref={bottom} />
      </div>

      {/* Read-only footer (no typing) */}
      <div className="flex items-center gap-2 border-t border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
        <FaLock aria-hidden className="shrink-0" />
        <span className="flex-1">{L("এখানে শুধু বার্তা আসে, উত্তর পাঠানো যায় না।", "Messages only — replies can't be sent here.")}</span>
        <Button variant="outline" onClick={sendTest} disabled={busy === "test"}>{busy === "test" ? <Spinner /> : L("টেস্ট বার্তা", "Test message")}</Button>
      </div>
    </div>
  );
};
export default Inbox;
