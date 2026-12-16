/* eslint-disable react/prop-types */
// Reminders page → "Telegram": connect the AL AHSAN NAMAZ bot, choose what it sends, disconnect.
// Everything shown comes from the database (tg_my_status); nothing here is simulated.
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { FaTelegramPlane } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Notice, SectionTitle, Toggle } from "./ui";
import { botLink, startTelegramLogin } from "../lib/telegram";

const PRAYERS = [["fajr", "ফজর", "Fajr"], ["dhuhr", "যোহর", "Dhuhr"], ["asr", "আসর", "Asr"], ["maghrib", "মাগরিব", "Maghrib"], ["isha", "এশা", "Isha"]];

export default function TelegramConnect() {
  const { lang, user, supabase } = useNamaz();
  const L = (bn, en) => (lang === "en" ? en : bn);
  const [config, setConfig] = useState(null);
  const [status, setStatus] = useState(null);
  const [waiting, setWaiting] = useState(null); // { link, until }
  const [busy, setBusy] = useState(false);
  const poll = useRef(null);

  const load = useCallback(async () => {
    if (!supabase) return null;
    const [{ data: cfg }, mine] = await Promise.all([
      supabase.rpc("tg_public_config"),
      user ? supabase.rpc("tg_my_status") : Promise.resolve({ data: null }),
    ]);
    setConfig(cfg || { enabled: false });
    setStatus(mine.data || null);
    return mine.data || null;
  }, [supabase, user]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => clearInterval(poll.current), []);

  const connect = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("tg_create_link_token");
    setBusy(false);
    if (error) return toast.error(error.message);
    const row = Array.isArray(data) ? data[0] : data;
    const link = botLink(config.bot_username, row.token);
    setWaiting({ link, until: new Date(row.expires_at) });
    window.open(link, "_blank", "noopener");
    clearInterval(poll.current);
    poll.current = setInterval(async () => {
      const s = await load();
      if (s?.connected) {
        clearInterval(poll.current); setWaiting(null);
        toast.success(L("Telegram যুক্ত হয়েছে", "Telegram connected"));
      } else if (Date.now() > new Date(row.expires_at).getTime()) {
        clearInterval(poll.current); setWaiting(null);
      }
    }, 3000);
  };

  const setPref = async (patch) => {
    setStatus((s) => ({ ...s, preferences: { ...s.preferences, ...patch } }));
    const { error } = await supabase.from("telegram_preferences").update({ ...patch, updated_at: new Date().toISOString() }).eq("user_id", user.id);
    if (error) { toast.error(error.message); load(); }
  };

  const disconnect = async () => {
    if (!window.confirm(L("Telegram বিচ্ছিন্ন করবেন? বট আর কোনো বার্তা পাঠাবে না।", "Disconnect Telegram? The bot will stop sending messages."))) return;
    setBusy(true);
    const { error } = await supabase.rpc("tg_disconnect");
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(L("বিচ্ছিন্ন হয়েছে", "Disconnected"));
    load();
  };

  const linkLogin = async () => {
    try { await startTelegramLogin(supabase, "link", "/namaz/notifications#telegram"); } catch (e) { toast.error(e.message); }
  };

  if (!config) return null;
  const ready = config.enabled && config.bot_username;
  const p = status?.preferences || {};
  const last = status?.last_delivery;

  return (
    <Card id="telegram">
      <SectionTitle><span className="inline-flex items-center gap-2"><FaTelegramPlane aria-hidden className="text-[#229ED9]" />{L("Telegram-এ নামাজের বার্তা", "Prayer messages on Telegram")}</span></SectionTitle>
      {!ready ? (
        <p className="text-sm text-gray-600 dark:text-slate-300">{L("Telegram বট এখনো চালু করা হয়নি। চালু হলে এখান থেকে যুক্ত করা যাবে।", "The Telegram bot is not switched on yet. Once it is, you can connect here.")}</p>
      ) : !user ? (
        <p className="text-sm text-gray-600 dark:text-slate-300">
          {L("লগইন ছাড়াও ", "Without an account you can still open ")}
          <a className="text-primary underline" href={botLink(config.bot_username)} target="_blank" rel="noreferrer">@{config.bot_username}</a>
          {L(" খুলে আজকের সময় দেখতে পারেন। পাঁচ ওয়াক্তের বার্তা পেতে লগইন করে এখান থেকে যুক্ত করুন।", " to see today's times. To get the five daily messages, sign in and connect here.")}
        </p>
      ) : status?.connected ? (
        <div className="space-y-3">
          <p className="text-sm">
            {L("যুক্ত আছে", "Connected")}: <strong>{status.username ? `@${status.username}` : status.first_name || "Telegram"}</strong>
            {status.connected_at && <span className="text-xs text-gray-500"> · {new Date(status.connected_at).toLocaleDateString(lang === "en" ? "en-GB" : "bn-BD")}</span>}
          </p>
          {status.blocked && <Notice tone="red">{L(`আপনি বটটি ব্লক করেছেন, তাই বার্তা যাচ্ছে না। Telegram-এ @${config.bot_username} খুলে Unblock করে Start চাপুন।`, `You blocked the bot, so messages can't be delivered. Open @${config.bot_username} in Telegram, unblock it and press Start.`)}</Notice>}
          <Toggle label={L("Telegram-এ বার্তা পাঠান", "Send messages on Telegram")} checked={p.enabled !== false} onChange={(v) => setPref({ enabled: v })} />
          {p.enabled !== false && (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                {PRAYERS.map(([k, bn, en]) => (
                  <label key={k} className="flex items-center gap-2"><input type="checkbox" className="checkbox checkbox-sm" checked={p[k] !== false} onChange={(e) => setPref({ [k]: e.target.checked })} />{L(bn, en)}</label>
                ))}
              </div>
              <Toggle label={L("প্রতিদিন সকালে আজকের সময়সূচি", "Today's timetable every morning")} checked={Boolean(p.daily_timetable)} onChange={(v) => setPref({ daily_timetable: v })} />
              <Toggle label={L("প্রতিদিন একটি আয়াত / হাদিস / দোয়া", "A daily verse / hadith / dua")} checked={Boolean(p.daily_content)} onChange={(v) => setPref({ daily_content: v })} />
              <Toggle label={L("অ্যাডমিনের ঘোষণা", "Announcements")} checked={p.announcements !== false} onChange={(v) => setPref({ announcements: v })} />
              <label className="flex items-center gap-2 text-sm">{L("বটের ভাষা", "Bot language")}
                <select className="select select-bordered select-sm" value={p.language || "bn"} onChange={(e) => setPref({ language: e.target.value })}>
                  <option value="bn">বাংলা</option><option value="en">English</option>
                </select>
              </label>
            </>
          )}
          {last && (
            <p className="text-xs text-gray-500 dark:text-slate-400">
              {L("শেষ বার্তা", "Last message")}: {new Date(last.at).toLocaleString(lang === "en" ? "en-GB" : "bn-BD", { timeZone: "Asia/Dhaka" })} · {last.status === "sent" ? L("পৌঁছেছে", "delivered") : last.status === "failed" ? L("ব্যর্থ", "failed") : last.status}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-sm btn-outline" href={botLink(config.bot_username)} target="_blank" rel="noreferrer">{L("বট খুলুন", "Open the bot")}</a>
            {config.login_configured && !status.login_linked && <Button variant="ghost" onClick={linkLogin}>{L("Telegram দিয়েও লগইন চালু করুন", "Also allow login with Telegram")}</Button>}
            <Button variant="danger" onClick={disconnect} disabled={busy}>{L("বিচ্ছিন্ন করুন", "Disconnect")}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-slate-300">{L("আপনার জেলা অনুযায়ী পাঁচ ওয়াক্তের শুরুতে Telegram-এ বার্তা পাবেন। বোতাম চাপলে Telegram খুলবে, সেখানে Start চাপুন।", "Get a Telegram message at the start of each of the five prayers, for your district. Tap the button; Telegram opens; press Start.")}</p>
          {status?.last_disconnected_at && <p className="text-xs text-gray-500">{L("আগে বিচ্ছিন্ন করা হয়েছিল। আবার যুক্ত করতে পারেন।", "Disconnected earlier. You can connect again.")}</p>}
          <Button onClick={connect} disabled={busy}><FaTelegramPlane aria-hidden />{L("Telegram যুক্ত করুন", "Connect Telegram")}</Button>
          {waiting && (
            <Notice tone="gold">
              {L("Telegram-এ Start চাপার অপেক্ষা করছি… Telegram না খুললে ", "Waiting for you to press Start in Telegram… If Telegram didn't open, ")}
              <a className="underline" href={waiting.link} target="_blank" rel="noreferrer">{L("এখানে চাপুন", "tap here")}</a>
              {L(`। লিংকটি ${waiting.until.toLocaleTimeString("bn-BD", { hour: "numeric", minute: "2-digit" })} পর্যন্ত কাজ করবে এবং একবারই ব্যবহার করা যায়।`, `. The link works once, until ${waiting.until.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.`)}
            </Notice>
          )}
        </div>
      )}
    </Card>
  );
}
