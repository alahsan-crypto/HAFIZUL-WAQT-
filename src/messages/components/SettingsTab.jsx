/* eslint-disable react/prop-types */
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaBell, FaCheckCircle, FaHeadset, FaMobileAlt, FaNetworkWired, FaShieldAlt, FaUser } from "react-icons/fa";
import { useNavigate } from "react-router-dom";
import { useNamaz } from "../../namaz/context/NamazContext";
import { currentSubscription, pushSupported, subscribePush } from "../../namaz/lib/push";
import { iceServers, rpc } from "../api";
import { testTurnRelay } from "../calls/rtc";
import { prettyId } from "../lib";
import Avatar from "./Avatar";
import MessageAppLink from "./MessageAppLink";
import { isNativeApp, nativeAppKind, nativeOpen } from "../../native/nativeApp";

// Opened inside one of the Android apps (own Capacitor WebView). Older TWA builds: ?source=android / referrer.
function isAndroidApp() {
  if (typeof window === "undefined") return false;
  if (isNativeApp()) return true;
  try {
    if (new URLSearchParams(window.location.search).get("source") === "android") sessionStorage.setItem("hw-android", "1");
    return sessionStorage.getItem("hw-android") === "1" || document.referrer.startsWith("android-app://org.alahsan.hafizulwaqt");
  } catch { return false; }
}

function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex items-center gap-3 px-4 py-2.5">
      <span className="min-w-0 flex-1"><span className="block text-sm">{label}</span>{hint && <span className="block text-xs text-slate-500">{hint}</span>}</span>
      <input type="checkbox" className="toggle toggle-success toggle-sm" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
function Choice({ label, value, options, onChange }) {
  return (
    <label className="flex items-center gap-3 px-4 py-2.5">
      <span className="flex-1 text-sm">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="select select-bordered select-sm bg-white dark:border-slate-600 dark:bg-slate-800">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}
/** "Call connection test": asks the server for TURN and checks that the relay really carries data. */
function TurnTest({ L }) {
  const { supabase } = useNamaz();
  const [state, setState] = useState(null);
  const run = async () => {
    setState({ busy: true });
    const ice = await iceServers(supabase);
    if (!ice.turn) { setState({ done: true, ok: false, noTurn: true }); return; }
    const r = await testTurnRelay(ice.iceServers);
    setState({ done: true, ...r, provider: ice.provider });
  };
  return (
    <div className="mx-4 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800">
      <p className="text-xs text-slate-600 dark:text-slate-300">{L("মোবাইল ডেটায় বা আলাদা নেটওয়ার্কে কল চালাতে TURN রিলে লাগে। এই পরীক্ষা শুধু রিলে দিয়ে ডেটা পাঠিয়ে দেখে রিলে সত্যিই কাজ করছে কি না।", "Calls over mobile data or different networks need a TURN relay. This test sends data through the relay only, to check it really works.")}</p>
      <button type="button" className="btn btn-xs mt-2" disabled={state?.busy} onClick={run}>{state?.busy ? L("পরীক্ষা চলছে…", "Testing…") : L("কল সংযোগ পরীক্ষা করুন", "Test call connection")}</button>
      {state?.done && state.ok && <p className="mt-2 flex items-center gap-2 text-brand-700 dark:text-brand-400"><FaCheckCircle /> {L("TURN রিলে কাজ করছে", "TURN relay works")} ({state.provider}, {state.protocols.join("/") || "relay"}, {state.ms} ms)</p>}
      {state?.done && !state.ok && state.noTurn && <p className="mt-2 text-red-600">{L("সার্ভারে কোনো TURN সেট করা নেই (শুধু STUN)। মোবাইল ডেটায় কল সংযোগ নাও হতে পারে। অ্যাডমিনকে জানান।", "No TURN server is configured (STUN only). Calls over mobile data may fail. Tell the admin.")}</p>}
      {state?.done && !state.ok && !state.noTurn && <p className="mt-2 text-red-600">{L("TURN রিলে দিয়ে সংযোগ হয়নি", "Could not connect through the TURN relay")} ({state.provider}: {state.error})</p>}
    </div>
  );
}

const H = ({ icon, children }) => <p className="flex items-center gap-2 px-4 pb-1 pt-4 text-xs font-semibold uppercase text-brand-700 dark:text-brand-400">{icon}{children}</p>;

export default function SettingsTab({ settings, reload, L }) {
  const { supabase, user } = useNamaz();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [about, setAbout] = useState("");
  const [push, setPush] = useState("checking");
  useEffect(() => { setUsername(settings?.username || ""); setAbout(settings?.about || ""); }, [settings]);
  useEffect(() => {
    if (!pushSupported()) { setPush("unsupported"); return; }
    if (Notification.permission === "denied") { setPush("blocked"); return; }
    currentSubscription().then((s) => setPush(s && Notification.permission === "granted" ? "on" : "off")).catch(() => setPush("off"));
  }, []);

  // The call ringtone switch is also read on this device by the incoming-call screens.
  useEffect(() => {
    if (settings && "sound_call" in settings) { try { localStorage.setItem("hw-sound-call", settings.sound_call === false ? "0" : "1"); } catch { /* private mode */ } }
  }, [settings]);
  const save = async (patch) => {
    try { await rpc(supabase, "chat_update_settings", { _patch: patch }); reload(); } catch (e) { toast.error(e.message); reload(); }
  };
  const enablePush = async () => {
    try { await subscribePush(supabase, user.id); setPush("on"); toast.success(L("এই ডিভাইসে নোটিফিকেশন চালু হয়েছে", "Notifications are on for this device")); }
    catch (e) { setPush(e.message === "blocked" ? "blocked" : "off"); toast.error(e.message === "blocked" ? L("ব্রাউজারে নোটিফিকেশন ব্লক করা আছে", "Notifications are blocked in the browser") : L("চালু করা যায়নি", "Could not enable")); }
  };
  const testPush = async () => {
    const { error } = await supabase.functions.invoke("notification-test", { body: { language: "bn" } });
    if (error) toast.error(L("পরীক্ষা পাঠানো যায়নি", "Test failed")); else toast.success(L("পরীক্ষামূলক নোটিফিকেশন পাঠানো হয়েছে", "Test notification sent"));
  };
  const support = async () => { try { navigate(`/messages/${await rpc(supabase, "chat_open_user", { _user: null })}`); } catch (e) { toast.error(e.message); } };

  if (!settings) return <div className="py-10 text-center"><span className="loading loading-dots loading-md text-brand-600" /></div>;
  return (
    <div className="pb-6">
      <div className="flex items-center gap-3 px-4 py-4">
        <Avatar name={settings.full_name} path={settings.avatar_url} size="h-14 w-14 text-lg" />
        <div className="min-w-0"><p className="truncate font-bold">{settings.full_name}</p>
          <p className="font-mono text-sm tracking-wider text-slate-600 dark:text-slate-300">{prettyId(settings.member_id)}</p>
          <p className="text-[11px] text-slate-500">{L("আইডি স্থায়ী, বদলানো যায় না। নাম ও ছবি পোর্টালের প্রোফাইল থেকে বদলান।", "Your ID is permanent. Change name/photo in your portal profile.")}</p></div>
      </div>

      <H icon={<FaUser />}>{L("প্রোফাইল", "Profile")}</H>
      <form className="space-y-2 px-4" onSubmit={(e) => { e.preventDefault(); save({ username, about }); toast.success(L("সংরক্ষিত", "Saved")); }}>
        <label className="block text-sm">{L("ইউজারনেম (ঐচ্ছিক)", "Username (optional)")}
          <div className="mt-1 flex items-center rounded-lg border border-slate-300 bg-white px-2 dark:border-slate-600 dark:bg-slate-800"><span className="text-slate-400">@</span>
            <input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ""))} maxLength={30} className="w-full bg-transparent px-1 py-1.5 text-sm outline-none" /></div></label>
        <label className="block text-sm">{L("আমার সম্পর্কে", "About")}
          <input value={about} onChange={(e) => setAbout(e.target.value)} maxLength={200} placeholder={L("যেমন: আলহামদুলিল্লাহ, ব্যস্ত", "e.g. Alhamdulillah, busy")}
            className="input input-bordered input-sm mt-1 w-full bg-white dark:border-slate-600 dark:bg-slate-800" /></label>
        {(username !== (settings.username || "") || about !== (settings.about || "")) && <button type="submit" className="btn btn-sm w-full border-0 bg-brand-600 text-white">{L("সংরক্ষণ", "Save")}</button>}
      </form>

      <H icon={<FaBell />}>{L("নোটিফিকেশন", "Notifications")}</H>
      <div className="mx-4 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800">
        {push === "on" && <p className="flex items-center gap-2 text-brand-700 dark:text-brand-400"><FaCheckCircle /> {L("এই ডিভাইসে পুশ নোটিফিকেশন চালু", "Push is on for this device")}</p>}
        {push === "off" && <button type="button" className="btn btn-sm w-full border-0 bg-brand-600 text-white" onClick={enablePush}>{L("এই ডিভাইসে নোটিফিকেশন চালু করুন", "Turn on notifications for this device")}</button>}
        {push === "blocked" && <p className="text-red-600">{L("ব্রাউজারে নোটিফিকেশন ব্লক করা। ঠিকানা বারের লক আইকন → Notifications → Allow করুন।", "Notifications are blocked. Address bar lock icon → Notifications → Allow.")}</p>}
        {push === "unsupported" && <p className="text-slate-600">{L("এই ব্রাউজারে পুশ নেই। iPhone-এ Share → Add to Home Screen দিয়ে অ্যাপ হিসেবে খুলুন।", "This browser has no push. On iPhone use Share → Add to Home Screen.")}</p>}
        {push === "on" && <button type="button" className="btn btn-xs mt-2" onClick={testPush}>{L("পরীক্ষামূলক নোটিফিকেশন পাঠান", "Send test notification")}</button>}
      </div>
      <Toggle label={L("মেসেজের নোটিফিকেশন", "Message notifications")} checked={settings.notify_messages} onChange={(v) => save({ notify_messages: v })} />
      <Toggle label={L("গ্রুপের নোটিফিকেশন", "Group notifications")} checked={settings.notify_groups} onChange={(v) => save({ notify_groups: v })} />
      <Toggle label={L("কলের নোটিফিকেশন", "Call notifications")} checked={settings.notify_calls} onChange={(v) => save({ notify_calls: v })} />
      <Toggle label={L("মেসেজের লেখা দেখান", "Show message text")} hint={L("বন্ধ করলে শুধু “নতুন মেসেজ” দেখাবে", "Off: shows only “New message”")} checked={settings.previews} onChange={(v) => save({ previews: v })} />
      <Toggle label={L("মেসেজের শব্দ", "Message sound")} checked={settings.sound} onChange={(v) => save({ sound: v })} />
      <p className="px-4 pt-3 text-xs font-semibold text-slate-500">{L("নোটিফিকেশনের শব্দ (আলাদা আলাদা)", "Notification sounds (separate)")}</p>
      <Toggle label={L("নামাজের রিমাইন্ডারের শব্দ", "Prayer reminder sound")} checked={settings.sound_prayer !== false} onChange={(v) => save({ sound_prayer: v })} />
      <Toggle label={L("রুটিন ও রিমাইন্ডারের শব্দ", "Routine & reminder sound")} checked={settings.sound_routine !== false} onChange={(v) => save({ sound_routine: v })} />
      <Toggle label={L("HAFIZUL WAQT অফিসিয়াল মেসেজের শব্দ", "HAFIZUL WAQT official message sound")} checked={settings.sound_system !== false} onChange={(v) => save({ sound_system: v })} />
      <Toggle label={L("কলের রিংটোন (ধরা/কাটা পর্যন্ত বাজবে)", "Call ringtone (rings until answered or declined)")} checked={settings.sound_call !== false} onChange={(v) => save({ sound_call: v })} />
      {isAndroidApp() && (
        <button type="button" onClick={() => { if (!isNativeApp()) { window.location.href = "hafizulwaqt://notification-sounds"; return; }
            nativeOpen(nativeAppKind() === "hafizul_waqt" ? "openNotificationSounds" : "openAppSettings"); }}
          className="mx-4 mt-2 btn btn-sm btn-outline w-[calc(100%-2rem)] border-brand-600 text-brand-700">
          {L("অ্যান্ড্রয়েডে রিংটোন / সাউন্ড বেছে নিন", "Choose ringtones on Android")}
        </button>
      )}
      <Toggle label={L("ভাইব্রেশন", "Vibration")} checked={settings.vibrate} onChange={(v) => save({ vibrate: v })} />

      <H icon={<FaMobileAlt />}>AL AHSAN MESSAGE</H>
      <MessageAppLink supabase={supabase} L={L} />

      <H icon={<FaNetworkWired />}>{L("কল সংযোগ", "Call connection")}</H>
      <TurnTest L={L} />

      <H icon={<FaShieldAlt />}>{L("গোপনীয়তা", "Privacy")}</H>
      <Choice label={L("লাস্ট সিন / অনলাইন কে দেখবে", "Who sees last seen / online")} value={settings.last_seen_visibility}
        options={[["everyone", L("সবাই", "Everyone")], ["contacts", L("আমার কন্টাক্ট", "My contacts")], ["nobody", L("কেউ না", "Nobody")]]} onChange={(v) => save({ last_seen_visibility: v })} />
      <Choice label={L("কে আমাকে গ্রুপে যোগ করতে পারবে", "Who can add me to groups")} value={settings.group_add}
        options={[["everyone", L("সবাই", "Everyone")], ["contacts", L("আমার কন্টাক্ট", "My contacts")]]} onChange={(v) => save({ group_add: v })} />
      <Toggle label={L("রিড রিসিপ্ট (নীল টিক)", "Read receipts (blue ticks)")} hint={L("বন্ধ করলে আপনিও অন্যদের নীল টিক দেখবেন না", "If off, you won't see others' either")} checked={settings.read_receipts} onChange={(v) => save({ read_receipts: v })} />
      <Toggle label={L("নাম দিয়ে খুঁজে পাওয়া যাবে", "Findable by name")} hint={L("বন্ধ করলে শুধু পুরো আইডি বা ইউজারনেম দিয়ে খোঁজা যাবে", "Off: only by full ID or username")} checked={settings.discoverable_by_name} onChange={(v) => save({ discoverable_by_name: v })} />

      <H icon={<FaHeadset />}>{L("সাহায্য", "Help")}</H>
      <button type="button" className="mx-4 btn btn-sm btn-outline w-[calc(100%-2rem)] border-brand-600 text-brand-700" onClick={support}>{L("HAFIZUL WAQT সাপোর্টে লিখুন", "Write to HAFIZUL WAQT support")}</button>
      <p className="px-4 pt-3 text-[11px] text-slate-500">{L("মেসেজ ও ফাইল শুধু চ্যাটের সদস্যরা দেখতে পারেন। পোর্টাল থেকে লগ-আউট করলে মেসেঞ্জারও বন্ধ হয়ে যায়।", "Only chat members can see messages and files. Logging out of the portal also ends Messenger access.")}</p>
    </div>
  );
}
