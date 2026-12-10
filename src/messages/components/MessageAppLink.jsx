/* eslint-disable react/prop-types */
// Messenger settings: the independent AL AHSAN MESSAGE Android app. Shows its linked phones (same account,
// no second login), links this phone (one-time code -> alahsanmessage://link-device) and removes phones.
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaMobileAlt, FaTrash } from "react-icons/fa";
import { voiceCall } from "../../aicall/api";
import { ensureNativeLinked, nativeAppKind } from "../../native/nativeApp";
import { useNamazOptional } from "../../namaz/context/NamazContext";

const MESSAGE_APP_RELEASES = "https://github.com/alahsan-crypto/HAFIZUL-WAQT-/releases?q=AL+AHSAN+MESSAGE";

/** Opened inside the AL AHSAN MESSAGE app (its own WebView; older builds used ?source=al-ahsan-message). */
function inMessageApp() {
  if (typeof window === "undefined") return false;
  if (nativeAppKind() === "al_ahsan_message") return true;
  try {
    if (new URLSearchParams(window.location.search).get("source") === "al-ahsan-message") sessionStorage.setItem("hw-message-app", "1");
    return sessionStorage.getItem("hw-message-app") === "1" || document.referrer.startsWith("android-app://bd.org.alahsan.message");
  } catch { return false; }
}

export default function MessageAppLink({ supabase, L }) {
  const [devices, setDevices] = useState(null);
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const inside = inMessageApp();
  const user = useNamazOptional()?.user;

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_linked_devices");
    setDevices(error ? [] : (data || []).filter((d) => d.app === "al_ahsan_message"));
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  const link = async () => {
    setBusy(true);
    if (nativeAppKind() === "al_ahsan_message") {
      const n = await ensureNativeLinked(supabase, user, { force: true });
      setBusy(false);
      if (n.ok) { toast.success(L("এই ফোন যুক্ত হয়েছে", "This phone is linked")); load(); } else toast.error(n.reason || "error");
      return;
    }
    const r = await voiceCall(supabase, "link_code", { app: "al_ahsan_message" });
    setBusy(false);
    if (!r.ok) { toast.error(r.error || "error"); return; }
    setCode(r);
    if (inside) window.location.href = r.deep_link;
  };
  const remove = async (id) => {
    const { error } = await supabase.rpc("my_linked_device_revoke", { _id: id });
    if (error) toast.error(error.message); else { toast.success(L("ফোন সরানো হয়েছে", "Phone removed")); load(); }
  };

  return (
    <div className="mx-4 space-y-2 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800">
      <p className="text-xs text-slate-600 dark:text-slate-300">
        {L("আলাদা অ্যাপ, একই অ্যাকাউন্ট: আলাদা লগইন লাগবে না। ফোন যুক্ত করলে অ্যাপ বন্ধ থাকলেও মেসেজ ও কল সরাসরি ফোনে আসবে।",
          "Separate app, same account: no second login. Link the phone so messages and calls arrive even when the app is closed.")}
      </p>
      {!inside && (
        <a href={MESSAGE_APP_RELEASES} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline w-full border-brand-600 text-brand-700">
          {L("AL AHSAN MESSAGE অ্যাপ (APK) ডাউনলোড", "Download the AL AHSAN MESSAGE app (APK)")}
        </a>
      )}
      <button type="button" disabled={busy} onClick={link} className="btn btn-sm w-full border-0 bg-brand-600 text-white">
        {inside ? L("এই ফোন যুক্ত করুন", "Link this phone") : L("ফোন যুক্ত করার কোড", "Code to link a phone")}
      </button>
      {code && !inside && (
        <p className="text-xs">
          {L("ফোনে অ্যাপটি খুলে মেসেঞ্জার → সেটিংস → “এই ফোন যুক্ত করুন” চাপুন, অথবা ফোনে এই লিংক খুলুন:", "Open the app on the phone → Settings → “Link this phone”, or open this link on the phone:")}{" "}
          <a className="break-all font-mono text-brand-700" href={code.deep_link}>{code.deep_link}</a>
          <span className="block text-slate-500">{L("কোড ১০ মিনিট চলবে।", "The code works for 10 minutes.")}</span>
        </p>
      )}
      {devices && devices.length > 0 && (
        <ul className="divide-y divide-slate-200 dark:divide-slate-700">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-2 py-2">
              <FaMobileAlt className="text-brand-600" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{d.model || "Android"}{d.app_version ? ` · v${d.app_version}` : ""}</span>
                <span className="block text-xs text-slate-500">
                  {d.push_provider === "fcm" ? L("নেটিভ নোটিফিকেশন চালু", "Native notifications on") : L("নোটিফিকেশন টোকেন নেই — অ্যাপটি একবার খুলুন", "No notification token yet — open the app once")}
                  {d.last_seen_at ? ` · ${new Date(d.last_seen_at).toLocaleString()}` : ""}
                </span>
              </span>
              <button type="button" className="btn btn-ghost btn-xs text-red-600" onClick={() => remove(d.id)} aria-label={L("সরান", "Remove")}><FaTrash /></button>
            </li>
          ))}
        </ul>
      )}
      {devices && devices.length === 0 && <p className="text-xs text-slate-500">{L("কোনো ফোন যুক্ত নেই।", "No phone linked.")}</p>}
    </div>
  );
}
