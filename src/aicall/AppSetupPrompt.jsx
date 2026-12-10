// One-time setup card so calls ring and messages pop up with sound:
//  1. notifications for this device (explicit tap = the user's consent; the browser / Android asks
//     for permission itself), and
//  2. inside the Android app: link this phone for the native incoming-call screen. The app then
//     asks for the microphone and notification permissions by itself.
// Hidden once everything is ready; "পরে" hides it for 3 days.
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaBell, FaPhone, FaTimes } from "react-icons/fa";
import { useNamaz } from "../namaz/context/NamazContext";
import { enableDevicePush, usePushState } from "../waqt/components/PushCard";
import { inAndroidApp, voiceCall } from "./api";

const KEY = "hw-setup-prompt-later";
const LATER_MS = 3 * 24 * 3600 * 1000;

export function needsSetup({ pushReady, pushSupported, app, linked }) {
  return { push: Boolean(pushSupported && !pushReady), link: Boolean(app && linked === false) };
}

export default function AppSetupPrompt() {
  const { supabase, user, lang } = useNamaz();
  const en = lang === "en";
  const L = (bn, e) => (en ? e : bn);
  const push = usePushState();
  const app = inAndroidApp();
  const [linked, setLinked] = useState(null);
  const [busy, setBusy] = useState("");
  const [later, setLater] = useState(() => { try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < LATER_MS; } catch { return false; } });

  useEffect(() => {
    if (!app || !user || !supabase) return;
    supabase.from("hw_call_devices").select("id", { count: "exact", head: true }).is("revoked_at", null).then(({ count, error }) => {
      if (error) return;
      setLinked((count || 0) > 0);
      try { localStorage.setItem("hw-native-call-linked", count ? "1" : "0"); } catch { /* private mode */ }
    });
  }, [app, user, supabase]);

  if (!user || later || push.loading) return null;
  const need = needsSetup({ pushReady: push.ready, pushSupported: push.supported, app, linked });
  if (!need.push && !need.link) return null;

  const enablePush = async () => {
    setBusy("push");
    try {
      await enableDevicePush(supabase, user);
      toast.success(L("নোটিফিকেশন চালু হয়েছে", "Notifications are on"));
      await push.refresh();
    } catch (e) {
      const m = String(e?.message || e);
      toast.error(m === "blocked" ? L("নোটিফিকেশন ব্লক করা আছে। ফোনের Settings → Apps → HAFIZUL WAQT → Notifications থেকে চালু করুন।", "Notifications are blocked. Turn them on in the phone's app settings.") : m);
    } finally { setBusy(""); }
  };
  const linkPhone = async () => {
    setBusy("link");
    const r = await voiceCall(supabase, "link_code");
    setBusy("");
    if (!r.ok) { toast.error(r.error || "error"); return; }
    window.location.href = r.deep_link; // the app links itself and asks for its permissions
  };
  const hide = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* private mode */ } setLater(true); };

  return (
    <div className="fixed inset-x-3 bottom-3 z-[900] mx-auto max-w-md rounded-2xl border border-brand-200 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-900" role="dialog" aria-label={L("সেটআপ", "Setup")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">{L("কল ও মেসেজ ঠিকমতো পেতে", "Get calls and messages reliably")}</p>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{L("এক বার চালু করলেই কল এলে রিং বাজবে, মেসেজ এলে শব্দসহ উপরে দেখাবে।", "Turn this on once: calls will ring and messages will pop up with sound.")}</p>
        </div>
        <button type="button" onClick={hide} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label={L("পরে", "Later")}><FaTimes /></button>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {need.push && (
          <button type="button" disabled={busy === "push"} onClick={enablePush} className="flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
            <FaBell /> {L("নোটিফিকেশন চালু করুন", "Turn on notifications")}
          </button>
        )}
        {need.link && (
          <button type="button" disabled={busy === "link"} onClick={linkPhone} className="flex items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 font-semibold text-white hover:bg-green-700 disabled:opacity-60">
            <FaPhone /> {L("এই ফোনে আসল কল চালু করুন", "Turn on real calls on this phone")}
          </button>
        )}
      </div>
    </div>
  );
}
