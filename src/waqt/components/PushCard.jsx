/* eslint-disable react/prop-types */
// "Notifications on this device": permission, subscription, and a real test
// that reports what each channel actually did (read back from the delivery log).
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaBell, FaBellSlash, FaCheckCircle, FaExclamationTriangle, FaMobileAlt, FaPaperPlane } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { VAPID_PUBLIC_KEY, currentSubscription, pushSupported, subscribePush, unsubscribePush } from "../../namaz/lib/push";
import { Badge, Button, Card } from "./kit";
import { useL } from "../lib/useL";
import { useWaqt } from "../context/WaqtContext";
import { HwNative, ensureNativeLinked, isNativeApp, nativeStatus } from "../../native/nativeApp";

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;

export function usePushState() {
  const { supabase, user } = useNamaz();
  const [state, setState] = useState({ loading: true, supported: false, permission: "default", subscribed: false, prefs: null, devices: 0 });
  const refresh = useCallback(async () => {
    const supported = pushSupported();
    const permission = supported ? Notification.permission : "unsupported";
    const sub = supported ? await currentSubscription().catch(() => null) : null;
    let prefs = null, devices = 0;
    if (user && supabase) {
      const [{ data: p }, { count }] = await Promise.all([
        supabase.from("notification_preferences").select("push_enabled,push_consent_at,in_app_enabled,email_enabled,email_consent_at,admin_paused").eq("user_id", user.id).maybeSingle(),
        supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("is_active", true),
      ]);
      prefs = p; devices = count || 0;
    }
    setState({ loading: false, supported, permission, subscribed: Boolean(sub), prefs, devices });
  }, [supabase, user]);
  useEffect(() => { refresh(); }, [refresh]);
  const ready = state.subscribed && state.permission === "granted" && state.prefs?.push_enabled && state.prefs?.push_consent_at;
  return { ...state, ready: Boolean(ready), refresh };
}

export async function enableDevicePush(supabase, user) {
  await subscribePush(supabase, user.id);
  const { data: current } = await supabase.from("notification_preferences").select("push_consent_at").eq("user_id", user.id).maybeSingle();
  const { error } = await supabase.from("notification_preferences").upsert({ user_id: user.id, push_enabled: true, push_consent_at: current?.push_consent_at || new Date().toISOString() }, { onConflict: "user_id" });
  if (error) throw error;
  // Plan the device copy of the reminders already queued for the next hours.
  await supabase.rpc("hw_plan_mine");
}

/**
 * Inside the Android apps (own WebView): notifications are native (Firebase), so there is no browser
 * subscription to make. Shows what Android has allowed and opens the right settings page for anything missing.
 */
function NativePushCard({ compact }) {
  const { supabase, user } = useNamaz();
  const { L } = useL();
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => setSt(await nativeStatus()), []);
  useEffect(() => {
    load();
    const again = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [load]);
  if (!st) return null;
  const isHw = st.app === "hafizul_waqt";
  const rows = [
    [L("নোটিফিকেশন", "Notifications"), st.notifications],
    [L("এই অ্যাকাউন্টে যুক্ত", "Linked to this account"), st.linked],
    [L("Firebase (অ্যাপ বন্ধ থাকলেও বার্তা)", "Firebase (delivery when the app is closed)"), st.firebase],
    [L("মাইক্রোফোন", "Microphone"), st.microphone],
    [L("ক্যামেরা", "Camera"), st.camera],
    ...(isHw ? [[L("সময়মতো অ্যালার্ম", "Exact alarms"), st.exactAlarm]] : []),
    [L("লক স্ক্রিনে ফুল-স্ক্রিন কল", "Full-screen call on the lock screen"), st.fullScreen],
    [L("ব্যাটারি সীমাবদ্ধতা বন্ধ", "Battery restriction off"), st.batteryUnrestricted],
  ];
  const ready = st.notifications && st.linked && st.firebase;
  if (compact && ready) return null;
  const relink = async () => {
    setBusy("link");
    const r = await ensureNativeLinked(supabase, user, { force: true });
    setBusy("");
    if (r.ok) toast.success(L("এই ফোন অ্যাকাউন্টে যুক্ত হয়েছে", "This phone is linked to your account"));
    else toast.error(r.reason || "error");
    load();
  };
  const call = async (m) => { try { await HwNative[m](); } catch { /* plugin missing */ } };
  return (
    <Card className={compact ? "border-sky-300 bg-blue-50 dark:border-sky-500/30 dark:bg-slate-800" : ""}>
      <div className="flex flex-wrap items-start gap-4">
        <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-xl ${ready ? "bg-blue-100 text-blue-700" : "bg-sky-100 text-sky-600"}`}>
          {ready ? <FaBell /> : <FaBellSlash />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold text-gray-900 dark:text-white">{L("এই ফোনে অ্যাপের নোটিফিকেশন", "App notifications on this phone")}</h2>
            {ready ? <Badge tone="green"><FaCheckCircle />{L("চালু", "On")}</Badge> : <Badge tone="amber">{L("অসম্পূর্ণ", "Incomplete")}</Badge>}
          </div>
          <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
            {rows.map(([label, on]) => (
              <li key={label} className="flex items-center gap-2">
                {on ? <FaCheckCircle className="text-emerald-600" /> : <FaExclamationTriangle className="text-amber-600" />}{label}
              </li>
            ))}
          </ul>
          {!st.firebase && <p className="mt-2 text-sm text-red-600">{L("এই APK Firebase কনফিগারেশন ছাড়া তৈরি হয়েছে; অ্যাপ বন্ধ থাকলে বার্তা আসবে না।", "This APK was built without the Firebase configuration; nothing arrives while the app is closed.")}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => call("openSetup")}><FaBell />{L("অনুমতিগুলো দিন", "Grant permissions")}</Button>
            <Button variant="outline" onClick={() => call("openBatterySettings")}>{L("ব্যাটারি সেটিংস", "Battery settings")}</Button>
            {!st.linked && <Button variant="outline" onClick={relink} disabled={Boolean(busy)}><FaMobileAlt />{L("আবার যুক্ত করুন", "Link again")}</Button>}
            <Button variant="ghost" onClick={() => call("openAppSettings")}>{L("অ্যাপ সেটিংস", "App settings")}</Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

export default function PushCard({ compact = false }) {
  if (isNativeApp()) return <NativePushCard compact={compact} />;
  return <WebPushCard compact={compact} />;
}

function WebPushCard({ compact = false }) {
  const { supabase, user } = useNamaz();
  const { reload } = useWaqt();
  const { L } = useL();
  const s = usePushState();
  const [busy, setBusy] = useState("");
  const [report, setReport] = useState(null);

  const enable = async () => {
    setBusy("on");
    try {
      await enableDevicePush(supabase, user);
      toast.success(L("এই ডিভাইসে নোটিফিকেশন চালু হয়েছে", "Notifications are on for this device"));
      await s.refresh(); reload();
    } catch (e) {
      const m = String(e?.message || e);
      toast.error(m === "blocked" ? L("ব্রাউজারে নোটিফিকেশন ব্লক করা আছে। ঠিকানা বারের লক আইকন থেকে Allow করুন।", "Notifications are blocked. Allow them from the lock icon in the address bar.")
        : m === "unsupported" ? L("এই ব্রাউজার নোটিফিকেশন সমর্থন করে না", "This browser does not support notifications") : m);
    } finally { setBusy(""); }
  };
  const disable = async () => {
    setBusy("off");
    try { await unsubscribePush(supabase); toast.success(L("এই ডিভাইসে নোটিফিকেশন বন্ধ", "Notifications off for this device")); await s.refresh(); }
    catch (e) { toast.error(e?.message || String(e)); }
    finally { setBusy(""); }
  };
  const test = async () => {
    setBusy("test"); setReport(null);
    try {
      const { data, error } = await supabase.functions.invoke("notification-test", { body: { module: "waqt" } });
      if (error) throw error;
      setReport(data);
      const pushRow = (data?.report || []).find((r) => r.channel === "push");
      if (pushRow?.status === "sent") toast.success(L("পাঠানো হয়েছে — কয়েক সেকেন্ডের মধ্যে ডিভাইসে আসবে", "Sent — it should appear on your device within seconds"));
      else if (pushRow) toast.error(L("ডিভাইসে পাঠানো যায়নি — নিচে কারণ দেখুন", "Could not reach the device — see the reason below"));
      else toast(L("ডিভাইস নোটিফিকেশন চালু নেই; শুধু ইনবক্সে গেছে", "Device notifications are off; sent to the inbox only"));
    } catch (e) {
      toast.error(e?.message || String(e));
    } finally { setBusy(""); }
  };

  if (s.loading) return null;
  if (compact && s.ready) return null;

  const blocked = s.permission === "denied";
  const iosNeedsInstall = isIos() && !isStandalone();
  return (
    <Card className={compact ? "border-sky-300 bg-blue-50 dark:border-sky-500/30 dark:bg-slate-800" : ""}>
      <div className="flex flex-wrap items-start gap-4">
        <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-xl ${s.ready ? "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-200" : "bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-200"}`}>
          {s.ready ? <FaBell /> : <FaBellSlash />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold text-gray-900 dark:text-white">{L("এই ডিভাইসে আসল নোটিফিকেশন", "Real notifications on this device")}</h2>
            {s.ready ? <Badge tone="green"><FaCheckCircle />{L("চালু", "On")}</Badge> : <Badge tone="amber">{L("বন্ধ", "Off")}</Badge>}
            {s.devices > 0 && <Badge tone="slate"><FaMobileAlt />{L(`${s.devices}টি ডিভাইস`, `${s.devices} device${s.devices > 1 ? "s" : ""}`)}</Badge>}
          </div>
          <p className="mt-1 text-sm text-gray-600 dark:text-slate-300">
            {s.ready
              ? L("অ্যাপ বা ব্রাউজার বন্ধ থাকলেও কাজ ও নামাজের রিমাইন্ডার এই ডিভাইসে আসবে (ডিভাইস ও ব্রাউজারের অনুমতি সাপেক্ষে)।", "Activity and prayer reminders reach this device even when the app or browser is closed (subject to device and browser permission).")
              : L("চালু করলে প্রতিটি কাজের আগে, শুরুতে ও শেষে ডিভাইসে নোটিফিকেশন আসবে — অ্যাপ বন্ধ থাকলেও।", "Turn on to get device notifications before, at the start and at the end of every activity — even when the app is closed.")}
          </p>
          {!s.supported && <p className="mt-2 text-sm text-red-600">{iosNeedsInstall ? L("iPhone/iPad-এ: Safari-র Share → ‘Add to Home Screen’ দিয়ে অ্যাপটি ইনস্টল করুন, তারপর হোম স্ক্রিন থেকে খুলে এখানে চালু করুন (iOS 16.4+)।", "On iPhone/iPad: Safari Share → ‘Add to Home Screen’, open it from the home screen and turn on here (iOS 16.4+).") : L("এই ব্রাউজার ওয়েব পুশ সমর্থন করে না। Chrome, Edge বা Firefox ব্যবহার করুন।", "This browser does not support web push. Use Chrome, Edge or Firefox.")}</p>}
          {blocked && <p className="mt-2 flex items-start gap-2 text-sm text-red-600"><FaExclamationTriangle className="mt-0.5 shrink-0" />{L("ব্রাউজারে এই সাইটের নোটিফিকেশন ব্লক করা। ঠিকানা বারের লক আইকন → Notifications → Allow, তারপর আবার চালু করুন।", "Notifications are blocked for this site. Lock icon in the address bar → Notifications → Allow, then turn on again.")}</p>}
          {!VAPID_PUBLIC_KEY && <p className="mt-2 text-sm text-red-600">VITE_VAPID_PUBLIC_KEY missing</p>}
          {s.prefs?.admin_paused && <p className="mt-2 text-sm text-amber-700">{L("অ্যাডমিন আপনার নোটিফিকেশন সাময়িক বন্ধ রেখেছেন।", "An administrator has paused your notifications.")}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!s.ready && s.supported && <Button onClick={enable} disabled={Boolean(busy) || blocked}><FaBell />{busy === "on" ? "…" : L("নোটিফিকেশন চালু করুন", "Turn on notifications")}</Button>}
            {(s.ready || !compact) && <Button variant="outline" onClick={test} disabled={Boolean(busy)}><FaPaperPlane />{busy === "test" ? L("পাঠানো হচ্ছে…", "Sending…") : L("পরীক্ষা পাঠান", "Send a test")}</Button>}
            {s.subscribed && !compact && <Button variant="ghost" onClick={disable} disabled={Boolean(busy)}>{L("এই ডিভাইসে বন্ধ করুন", "Turn off on this device")}</Button>}
          </div>
          {report && (
            <div className="mt-3 rounded-xl bg-gray-50 p-3 text-xs dark:bg-slate-900">
              <p className="mb-1 font-semibold">{L("পরীক্ষার ফলাফল", "Test result")}</p>
              {!report.pushReady && <p className="text-red-600">{L("সার্ভারে VAPID_PRIVATE_KEY সেট নেই — অ্যাডমিনকে জানান।", "VAPID_PRIVATE_KEY is not set on the server — tell the admin.")}</p>}
              <ul className="space-y-1">
                {(report.report || []).map((r) => (
                  <li key={r.channel} className="flex flex-wrap items-center gap-2">
                    <Badge tone={r.status === "sent" ? "green" : r.status === "skipped" ? "slate" : "red"}>{r.channel}</Badge>
                    <span>{r.status}</span>
                    {r.attempts?.map((a, i) => <span key={i} className="text-gray-500">{a.provider}{a.code ? ` ${a.code}` : ""}{a.error ? ` — ${a.error}` : ""}</span>)}
                    {!r.attempts?.length && r.error && <span className="text-gray-500">{r.error}</span>}
                  </li>
                ))}
              </ul>
              {(report.report || []).length === 0 && <p>{L("কোনো মাধ্যম চালু নেই।", "No channel is on.")}</p>}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
