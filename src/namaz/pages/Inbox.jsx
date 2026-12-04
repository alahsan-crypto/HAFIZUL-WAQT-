import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { FaArrowLeft, FaBell, FaCheckDouble } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";
import { Button, Spinner } from "../components/ui";
import { currentSubscription, pushSupported, subscribePush } from "../lib/push";
import { KIND_LABELS, VIA_LABELS, actionTarget, hasPrayedAction, trackerPrayer, upsertItem } from "../lib/inbox";

const DONE = ["on_time", "late", "qada", "jamaat"];
const newestFirst = (list) => [...list].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

/**
 * Message inbox behind the bell, like Gmail: a list of messages (newest on top,
 * unread in bold with a blue dot); tapping one opens the full message. Every reminder,
 * Gmail message, nasihat, হাজিরা request and admin message is saved here and appears
 * instantly. Users only read messages and give their prayer attendance; nothing is sent.
 */
const Inbox = () => {
  const { user, supabase, refreshUnread, lang, timeZone } = useNamaz();
  const { id: openId } = useParams();
  const navigate = useNavigate();
  const L = (bn, en) => (lang === "en" ? en : bn);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tracked, setTracked] = useState({});
  const [push, setPush] = useState("checking");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    if (!supabase || !user) return;
    const { data } = await supabase.from("in_app_notifications").select("*").eq("user_id", user.id)
      .order("created_at", { ascending: false }).limit(300);
    setItems(data || []);
    setLoading(false);
  }, [supabase, user]);
  useEffect(() => { load(); }, [load]);

  // New messages appear instantly (Supabase Realtime).
  useEffect(() => {
    if (!supabase || !user) return undefined;
    const ch = supabase.channel(`inbox-page-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "in_app_notifications", filter: `user_id=eq.${user.id}` }, (e) => {
        if (e.eventType !== "DELETE") setItems((prev) => upsertItem(prev, e.new));
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, user]);

  const list = useMemo(() => newestFirst(items), [items]);
  const open = openId ? items.find((i) => i.id === openId) : null;

  // Opening a message marks only that message read (like email).
  useEffect(() => {
    if (!supabase || !open || open.read_at) return;
    const now = new Date().toISOString();
    setItems((prev) => prev.map((i) => (i.id === open.id ? { ...i, read_at: now } : i)));
    supabase.rpc("mark_notifications_read", { _ids: [open.id] }).then(() => refreshUnread());
  }, [supabase, open, refreshUnread]);

  const markAllRead = async () => {
    setBusy("all");
    await supabase.rpc("mark_notifications_read", { _ids: null });
    const now = new Date().toISOString();
    setItems((prev) => prev.map((i) => (i.read_at ? i : { ...i, read_at: now })));
    refreshUnread();
    setBusy("");
  };

  // Which prayers already have attendance (to show "হাজিরা দেওয়া হয়েছে").
  const dates = useMemo(() => [...new Set(items.map((i) => i.meta?.date).filter(Boolean))], [items]);
  useEffect(() => {
    if (!supabase || !user || !dates.length) return;
    supabase.from("prayer_tracking").select("prayer_date,prayer,status").eq("user_id", user.id).in("prayer_date", dates)
      .then(({ data }) => setTracked(Object.fromEntries((data || []).filter((r) => DONE.includes(r.status)).map((r) => [`${r.prayer_date}|${r.prayer}`, r.status]))));
  }, [supabase, user, dates]);

  // Does this phone ring when the site is closed? (push permission + subscription)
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
        <p className="mb-3">{L("বার্তা দেখতে লগইন করুন", "Log in to see your messages")}</p>
        <Link className="rounded-lg bg-primary px-4 py-2 text-white" to="/namaz/login">{L("লগইন", "Log in")}</Link>
      </div>
    );
  }

  const loc = lang === "en" ? "en-GB" : "bn-BD";
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const shortWhen = (iso) => {
    const d = new Date(iso);
    if (dayFmt.format(d) === dayFmt.format(new Date())) return d.toLocaleTimeString(loc, { hour: "numeric", minute: "2-digit", timeZone });
    return d.toLocaleDateString(loc, { day: "numeric", month: "short", timeZone });
  };
  const fullWhen = (iso) => new Date(iso).toLocaleString(loc, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", timeZone });
  const vias = VIA_LABELS[lang === "en" ? "en" : "bn"];
  const kinds = KIND_LABELS[lang === "en" ? "en" : "bn"];
  const unreadCount = items.filter((i) => !i.read_at).length;
  const icon = (n) => (n.meta?.adhan ? "🕌" : n.kind === "nasihat" ? "📿" : n.kind === "congrats" ? "🎉" : n.kind === "announcement" || n.kind === "rule_manual" ? "📢" : "🔔");

  const pushBanner = push !== "on" && push !== "checking" && (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <span className="flex-1">
        {push === "blocked" ? L("এই ফোনে নোটিফিকেশন ব্লক করা আছে। ব্রাউজার সেটিংস থেকে Allow করলে সাইট বন্ধ থাকলেও নোটিফিকেশন বাজবে।", "Notifications are blocked here. Allow them in browser settings so they ring even when the site is closed.")
          : push === "unsupported" ? L("এই ব্রাউজারে নোটিফিকেশন বাজবে না। iPhone-এ সাইটটি হোম স্ক্রিনে যোগ করে খুলুন।", "This browser can't ring. On iPhone, add the site to the home screen and open it from there.")
            : L("এই ফোনে নোটিফিকেশন বন্ধ। চালু করলে সাইট বন্ধ থাকলেও (শুধু ইন্টারনেট চালু থাকলে) বার্তা বাজবে ও উপরে ভেসে উঠবে।", "Notifications are off on this device. Turn them on so messages ring and pop up even when the site is closed.")}
      </span>
      {push === "off" && <Button onClick={enablePush} disabled={busy === "push"}>{busy === "push" ? <Spinner /> : L("🔔 নোটিফিকেশন চালু করুন", "🔔 Turn on")}</Button>}
    </div>
  );

  // ---------- One message, opened ----------
  if (openId) {
    if (loading) return <div className="py-16 text-center"><Spinner /></div>;
    if (!open) {
      return (
        <div className="space-y-4 py-10 text-center">
          <p>{L("বার্তাটি পাওয়া যায়নি।", "Message not found.")}</p>
          <Link to="/namaz/inbox" className="text-primary underline">{L("ইনবক্সে ফিরে যান", "Back to inbox")}</Link>
        </div>
      );
    }
    const n = open;
    const prayer = trackerPrayer(n.meta?.prayer);
    const done = prayer && n.meta?.date ? tracked[`${n.meta.date}|${prayer}`] : null;
    const actions = (Array.isArray(n.actions) ? n.actions : []).map((a) => ({ ...a, t: actionTarget(a.url) })).filter((a) => a.t);
    return (
      <article className="space-y-5">
        <button type="button" onClick={() => navigate("/namaz/inbox")} className="inline-flex items-center gap-2 text-sm font-medium text-primary">
          <FaArrowLeft aria-hidden /> {L("ইনবক্স", "Inbox")}
        </button>
        <header className="space-y-3 border-b border-gray-200 pb-4 dark:border-slate-700">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white sm:text-2xl">{n.title}</h2>
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-2xl">{icon(n)}</span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold text-gray-900 dark:text-white">{L("আল আহসান নামাজ পোর্টাল", "Al Ahsan Namaz Portal")}</p>
              <p className="text-gray-500 dark:text-slate-400">{fullWhen(n.created_at)}</p>
              <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                {kinds[n.kind] && <span className="rounded bg-primary/10 px-2 py-0.5 font-medium text-primary">{kinds[n.kind]}</span>}
                {(n.via || []).map((v) => vias[v] && <span key={v} className="rounded bg-gray-100 px-2 py-0.5 text-gray-600 dark:bg-slate-700 dark:text-slate-300">{vias[v]}</span>)}
              </div>
            </div>
          </div>
        </header>
        {n.body && <div className="whitespace-pre-line text-base leading-relaxed text-gray-800 dark:text-slate-100">{n.body}</div>}
        {(actions.length > 0 || (prayer && n.meta?.date && !hasPrayedAction(n))) && (
          <div className="flex flex-wrap gap-2 border-t border-gray-200 pt-4 dark:border-slate-700">
            {actions.map((a, i) => a.t.internal
              ? <Link key={i} to={a.t.href} className="rounded-lg border border-primary/40 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10">{a.label}</Link>
              : <a key={i} href={a.t.href} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-primary/40 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10">{a.label}</a>)}
            {prayer && n.meta?.date && !hasPrayedAction(n) && (done
              ? <span className="rounded-lg bg-green-100 px-4 py-2 text-sm font-medium text-green-800 dark:bg-green-900 dark:text-green-100">✓ {L("হাজিরা দেওয়া হয়েছে", "Attendance given")}</span>
              : <button type="button" disabled={busy === n.id} onClick={() => markPrayed(n)}
                className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">✅ {L("নামাজ পড়েছি (হাজিরা)", "I prayed (attendance)")}</button>)}
          </div>
        )}
      </article>
    );
  }

  // ---------- Message list ----------
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex flex-1 items-center gap-2 text-xl font-bold text-gray-900 dark:text-white">
          <FaBell className="text-primary" aria-hidden /> {L("ইনবক্স", "Inbox")}
          {unreadCount > 0 && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{lang === "en" ? `${unreadCount} new` : `${unreadCount.toLocaleString("bn-BD")}টি নতুন`}</span>}
        </h2>
        {unreadCount > 0 && <Button variant="outline" onClick={markAllRead} disabled={busy === "all"}><FaCheckDouble aria-hidden /> {L("সব পড়া হয়েছে", "Mark all read")}</Button>}
        <Button variant="outline" onClick={sendTest} disabled={busy === "test"}>{busy === "test" ? <Spinner /> : L("টেস্ট বার্তা", "Test message")}</Button>
      </div>
      {pushBanner}
      <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-slate-700" aria-live="polite">
        {loading ? <div className="py-10 text-center"><Spinner /></div> : list.length === 0 ? (
          <p className="p-8 text-center text-sm text-gray-600 dark:text-slate-300">
            {L("এখনো কোনো বার্তা নেই। নামাজের সময় হলে বার্তা এখানে সঙ্গে সঙ্গে চলে আসবে।", "No messages yet. They arrive here instantly at prayer time.")}
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-slate-700">
            {list.map((n) => {
              const unread = !n.read_at;
              return (
                <li key={n.id}>
                  <Link to={`/namaz/inbox/${n.id}`}
                    className={`flex items-start gap-3 px-3 py-3 transition hover:bg-gray-50 dark:hover:bg-slate-800 sm:px-4 ${unread ? "bg-primary/5" : "bg-white dark:bg-slate-900"}`}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xl">{icon(n)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={`min-w-0 flex-1 truncate ${unread ? "font-bold text-gray-900 dark:text-white" : "text-gray-800 dark:text-slate-200"}`}>{n.title}</span>
                        <span className={`shrink-0 text-xs ${unread ? "font-semibold text-primary" : "text-gray-500 dark:text-slate-400"}`}>{shortWhen(n.created_at)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm text-gray-600 dark:text-slate-400">
                          {kinds[n.kind] && <span className="font-medium text-primary">{kinds[n.kind]} · </span>}{n.body}
                        </span>
                        {unread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary" aria-label={L("নতুন", "New")} />}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};
export default Inbox;
