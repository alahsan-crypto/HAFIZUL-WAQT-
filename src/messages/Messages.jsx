/* eslint-disable react/prop-types */
// HAFIZUL WAQT Messenger (/messages): chat with anyone by their HAFIZUL WAQT ID, like WhatsApp.
// Messages are saved on the server, appear instantly (Realtime) and ring the phone through
// Web Push when the app is closed. Phone settings (Do Not Disturb, battery saver) can still
// delay a ring; the message itself is never lost and shows here when the app opens.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Helmet } from "react-helmet";
import toast from "react-hot-toast";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FaArrowLeft, FaBan, FaBell, FaBellSlash, FaCheck, FaCheckDouble, FaCopy, FaDownload, FaPaperPlane, FaSearch, FaShareAlt, FaTrash } from "react-icons/fa";
import { useNamaz } from "../namaz/context/NamazContext";
import { Spinner } from "../namaz/components/ui";
import { canInstall, currentSubscription, isIos, isStandalone, promptInstall, pushSupported, subscribePush } from "../namaz/lib/push";
import { useL } from "../waqt/lib/useL";
import { initials, looksLikeMemberId, mergeMessages, messageTime, normalizeMemberId, partnerName, seenUpTo, withDayBreaks } from "./lib";

const PAGE = 50;
const MSG_COLS = "id,conversation_id,sender_id,body,created_at,deleted_at";

const Avatar = ({ name, url, size = "h-10 w-10" }) => (
  url
    ? <img src={url} alt="" referrerPolicy="no-referrer" className={`${size} shrink-0 rounded-full object-cover`} />
    : <span className={`${size} flex shrink-0 items-center justify-center rounded-full bg-primary/15 font-bold text-primary`}>{initials(name)}</span>
);

const copy = async (text, ok) => {
  try { await navigator.clipboard.writeText(text); toast.success(ok); } catch { toast(text); }
};

// ---------- My ID + start a new chat ----------
function MyId({ memberId }) {
  const { L } = useL();
  if (!memberId) return null;
  const link = `${window.location.origin}/messages?to=${encodeURIComponent(memberId)}`;
  const share = async () => {
    const text = L(`HAFIZUL WAQT-এ আমাকে মেসেজ দিন। আমার আইডি: ${memberId}`, `Message me on HAFIZUL WAQT. My ID: ${memberId}`);
    if (navigator.share) { try { await navigator.share({ title: "HAFIZUL WAQT", text, url: link }); return; } catch { /* cancelled */ } }
    copy(`${text}\n${link}`, L("লিংক কপি হয়েছে", "Link copied"));
  };
  return (
    <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3 dark:border-slate-700 dark:bg-slate-800">
      <p className="text-xs text-gray-600 dark:text-slate-300">{L("আমার HAFIZUL WAQT আইডি", "My HAFIZUL WAQT ID")}</p>
      <div className="mt-1 flex items-center gap-2">
        <span className="font-mono text-lg font-bold tracking-wide text-primary">{memberId}</span>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => copy(memberId, L("আইডি কপি হয়েছে", "ID copied"))} aria-label={L("আইডি কপি করুন", "Copy ID")}><FaCopy /></button>
        <button type="button" className="btn btn-ghost btn-xs" onClick={share} aria-label={L("আইডি শেয়ার করুন", "Share ID")}><FaShareAlt /></button>
      </div>
      <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">{L("এই আইডি দিয়ে যে কেউ আপনাকে মেসেজ দিতে পারবে।", "Anyone can message you with this ID.")}</p>
    </div>
  );
}

function NewChat({ supabase, myId, onOpen }) {
  const { L } = useL();
  const [value, setValue] = useState("");
  const [found, setFound] = useState(undefined); // undefined = not searched, null = nobody
  const [busy, setBusy] = useState(false);
  const search = async (e) => {
    e?.preventDefault();
    const id = normalizeMemberId(value);
    if (!looksLikeMemberId(value)) { toast.error(L("সঠিক আইডি লিখুন, যেমন HW-000123", "Enter a valid ID, e.g. HW-000123")); return; }
    if (id === myId) { toast.error(L("এটা আপনার নিজের আইডি", "That is your own ID")); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc("chat_find_user", { _member_id: id });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setFound(data?.[0] || null);
  };
  const open = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("chat_open_direct", { _member_id: found.member_id });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setValue(""); setFound(undefined);
    onOpen(data);
  };
  return (
    <div className="space-y-2">
      <form onSubmit={search} className="flex gap-2">
        <label className="sr-only" htmlFor="chat-new-id">{L("আইডি দিয়ে খুঁজুন", "Find by ID")}</label>
        <input id="chat-new-id" value={value} onChange={(e) => { setValue(e.target.value); setFound(undefined); }}
          placeholder={L("আইডি লিখুন (HW-000123)", "Enter ID (HW-000123)")} autoComplete="off" inputMode="text"
          className="input input-bordered input-sm w-full bg-white font-mono dark:border-slate-600 dark:bg-slate-800" />
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !value.trim()} aria-label={L("খুঁজুন", "Search")}>
          {busy ? <span className="loading loading-spinner loading-xs" /> : <FaSearch />}
        </button>
      </form>
      {found === null && <p className="text-sm text-red-600">{L("এই আইডিতে কাউকে পাওয়া যায়নি।", "Nobody has this ID.")}</p>}
      {found && (
        <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-800">
          <Avatar name={found.full_name || found.member_id} url={found.avatar_url} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{found.full_name || found.member_id}</p>
            <p className="font-mono text-xs text-gray-500">{found.member_id}</p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={open} disabled={busy}>{L("মেসেজ দিন", "Message")}</button>
        </div>
      )}
    </div>
  );
}

// ---------- Notifications + install ----------
function DeviceBar({ supabase, user }) {
  const { L } = useL();
  const [push, setPush] = useState("checking");
  const [installable, setInstallable] = useState(canInstall());
  const [busy, setBusy] = useState(false);
  const check = useCallback(async () => {
    if (!pushSupported()) { setPush(isIos() && !isStandalone() ? "ios-install" : "unsupported"); return; }
    if (Notification.permission === "denied") { setPush("blocked"); return; }
    setPush((await currentSubscription().catch(() => null)) && Notification.permission === "granted" ? "on" : "off");
  }, []);
  useEffect(() => {
    check();
    const onReady = () => setInstallable(canInstall());
    window.addEventListener("hw-install-ready", onReady);
    return () => window.removeEventListener("hw-install-ready", onReady);
  }, [check]);
  const turnOn = async () => {
    setBusy(true);
    try {
      await subscribePush(supabase, user.id);
      const { data: cur } = await supabase.from("notification_preferences").select("push_consent_at").eq("user_id", user.id).maybeSingle();
      const { error } = await supabase.from("notification_preferences")
        .upsert({ user_id: user.id, push_enabled: true, push_consent_at: cur?.push_consent_at || new Date().toISOString() }, { onConflict: "user_id" });
      if (error) throw error;
      toast.success(L("নতুন মেসেজে এই ডিভাইসে নোটিফিকেশন আসবে", "New messages will notify this device"));
    } catch (e) {
      toast.error(e?.message === "blocked"
        ? L("ব্রাউজারে নোটিফিকেশন ব্লক করা আছে। ঠিকানা বারের লক আইকন থেকে Allow করুন।", "Notifications are blocked. Allow them from the lock icon in the address bar.")
        : e?.message || L("সমস্যা হয়েছে", "Something went wrong"));
    }
    setBusy(false);
    check();
  };
  const install = async () => { await promptInstall(); setInstallable(canInstall()); };
  const showInstall = !isStandalone() && (installable || isIos());
  if (push === "on" && !showInstall) return <Tips />;
  return (
    <div className="space-y-2">
      {push === "off" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
          <FaBell className="shrink-0" />
          <span className="flex-1">{L("অ্যাপ বন্ধ থাকলেও নতুন মেসেজের নোটিফিকেশন পেতে চালু করুন।", "Turn on notifications to hear about new messages even when the app is closed.")}</span>
          <button type="button" className="btn btn-primary btn-xs" onClick={turnOn} disabled={busy}>{L("চালু করুন", "Turn on")}</button>
        </div>
      )}
      {push === "blocked" && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-900/30 dark:text-red-100">
          {L("এই ব্রাউজারে নোটিফিকেশন ব্লক করা। ঠিকানা বারের লক আইকন → Notifications → Allow করুন, তারপর পেজটি আবার খুলুন।", "Notifications are blocked here. Lock icon → Notifications → Allow, then reopen this page.")}
        </p>
      )}
      {push === "ios-install" && (
        <p className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-900/30 dark:text-sky-100">
          {L("iPhone-এ নোটিফিকেশন পেতে: Safari-র Share বোতাম → \"Add to Home Screen\" চাপুন, তারপর হোম স্ক্রিনের HAFIZUL WAQT আইকন থেকে খুলে নোটিফিকেশন চালু করুন।",
            "On iPhone: tap Safari's Share button → \"Add to Home Screen\", then open HAFIZUL WAQT from the home screen and turn on notifications.")}
        </p>
      )}
      {showInstall && installable && (
        <button type="button" className="btn btn-outline btn-primary btn-sm w-full" onClick={install}>
          <FaDownload /> {L("HAFIZUL WAQT অ্যাপ ইনস্টল করুন", "Install the HAFIZUL WAQT app")}
        </button>
      )}
      <Tips />
    </div>
  );
}

function Tips() {
  const { L } = useL();
  return (
    <details className="rounded-xl border border-gray-200 p-3 text-sm dark:border-slate-700">
      <summary className="cursor-pointer font-medium">{L("নোটিফিকেশন দেরিতে আসে বা আসে না?", "Notifications late or missing?")}</summary>
      <ul className="mt-2 list-disc space-y-1 ps-5 text-gray-700 dark:text-slate-300">
        <li>{L("মেসেজ কখনো হারায় না: অ্যাপ খুললেই সব মেসেজ এখানে দেখাবে।", "Messages are never lost: they all show here when you open the app.")}</li>
        <li>{L("Do Not Disturb (বিরক্ত করবেন না) চালু থাকলে ফোন নিজেই নোটিফিকেশন চুপ রাখে। সেটিংস → Do Not Disturb → Apps-এ Chrome বা HAFIZUL WAQT যোগ করুন।", "Do Not Disturb silences notifications. Add Chrome or HAFIZUL WAQT to the allowed apps in Do Not Disturb settings.")}</li>
        <li>{L("Battery saver ফোনকে ঘুম পাড়িয়ে রাখে। সেটিংস → Apps → Chrome (বা HAFIZUL WAQT) → Battery → \"Unrestricted\" / \"No restrictions\" দিন।", "Battery saver can delay notifications. Settings → Apps → Chrome (or HAFIZUL WAQT) → Battery → \"Unrestricted\".")}</li>
        <li>{L("অ্যাপটি হোম স্ক্রিনে ইনস্টল করলে নোটিফিকেশন সবচেয়ে ভালো আসে।", "Installing the app on your home screen gives the most reliable notifications.")}</li>
      </ul>
    </details>
  );
}

// ---------- Chat list ----------
function ChatList({ chats, activeId, me, lang }) {
  const { L } = useL();
  if (!chats) return <div className="py-10 text-center"><Spinner /></div>;
  if (!chats.length) {
    return <p className="py-8 text-center text-sm text-gray-500 dark:text-slate-400">{L("এখনো কোনো চ্যাট নেই। উপরে কারো আইডি লিখে মেসেজ শুরু করুন।", "No chats yet. Enter someone's ID above to start.")}</p>;
  }
  return (
    <ul className="divide-y divide-gray-100 dark:divide-slate-800">
      {chats.map((c) => {
        const name = partnerName(c, lang);
        const mine = c.last_sender_id === me;
        return (
          <li key={c.conversation_id}>
            <Link to={`/messages/${c.conversation_id}`}
              className={`flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-gray-50 dark:hover:bg-slate-800 ${activeId === c.conversation_id ? "bg-primary/10" : ""}`}>
              <Avatar name={name} url={c.other_avatar} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <p className={`truncate ${c.unread > 0 ? "font-bold" : "font-semibold"}`}>{name}</p>
                  {c.muted && <FaBellSlash className="shrink-0 text-xs text-gray-400" aria-label={L("মিউট", "Muted")} />}
                  <span className="ms-auto shrink-0 text-[11px] text-gray-500">{messageTime(c.last_message_at, lang)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <p className={`truncate text-sm ${c.unread > 0 ? "text-gray-900 dark:text-white" : "text-gray-500 dark:text-slate-400"}`}>
                    {mine && <span>{L("আপনি: ", "You: ")}</span>}
                    {c.last_message_preview || <span className="italic">{c.last_message_at ? L("মুছে ফেলা মেসেজ", "Deleted message") : L("নতুন চ্যাট", "New chat")}</span>}
                  </p>
                  {c.unread > 0 && (
                    <span className="ms-auto flex h-5 min-w-[1.25rem] shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-bold text-white">
                      {lang === "en" ? c.unread : String(c.unread).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d])}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// ---------- One conversation ----------
function Thread({ supabase, me, convId, conv, lang, onChanged }) {
  const { L } = useL();
  const [messages, setMessages] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);
  const boxRef = useRef(null);
  const stickToEnd = useRef(true);

  const markRead = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    await supabase.rpc("chat_mark_read", { _cid: convId });
    window.dispatchEvent(new Event("hw-chat-read"));
    onChanged();
  }, [supabase, convId, onChanged]);

  useEffect(() => {
    let alive = true;
    setMessages(null); stickToEnd.current = true;
    (async () => {
      const { data, error } = await supabase.from("chat_messages").select(MSG_COLS).eq("conversation_id", convId)
        .order("created_at", { ascending: false }).limit(PAGE);
      if (!alive) return;
      if (error) { toast.error(error.message); setMessages([]); return; }
      setMessages(mergeMessages([], data || []));
      setHasMore((data || []).length === PAGE);
      markRead();
    })();
    const ch = supabase.channel(`chat-thread-${convId}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages", filter: `conversation_id=eq.${convId}` }, (p) => {
        if (!p.new?.id) return;
        setMessages((list) => mergeMessages(list || [], [p.new]));
        if (p.eventType === "INSERT" && p.new.sender_id !== me) markRead();
      })
      .subscribe();
    const onVis = () => { if (document.visibilityState === "visible") markRead(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; supabase.removeChannel(ch); document.removeEventListener("visibilitychange", onVis); };
  }, [supabase, convId, me, markRead]);

  useEffect(() => { if (stickToEnd.current) endRef.current?.scrollIntoView({ block: "end" }); }, [messages]);

  const loadOlder = async () => {
    const oldest = messages?.[0];
    if (!oldest) return;
    stickToEnd.current = false;
    const { data } = await supabase.from("chat_messages").select(MSG_COLS).eq("conversation_id", convId)
      .lt("created_at", oldest.created_at).order("created_at", { ascending: false }).limit(PAGE);
    setMessages((list) => mergeMessages(list || [], data || []));
    setHasMore((data || []).length === PAGE);
  };

  const send = async (e) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true); stickToEnd.current = true;
    const { data, error } = await supabase.rpc("chat_send", { _cid: convId, _body: body });
    setSending(false);
    if (error) { toast.error(error.message); return; }
    setText("");
    if (data?.id) setMessages((list) => mergeMessages(list || [], [data]));
    onChanged();
  };

  const remove = async (m) => {
    if (!window.confirm(L("মেসেজটি সবার জন্য মুছে ফেলবেন?", "Delete this message for everyone?"))) return;
    const { error } = await supabase.rpc("chat_delete_message", { _mid: m.id });
    if (error) toast.error(error.message);
    else setMessages((list) => mergeMessages(list || [], [{ ...m, body: "", deleted_at: new Date().toISOString() }]));
    onChanged();
  };

  const setMute = async () => {
    const { error } = await supabase.rpc("chat_set_mute", { _cid: convId, _muted: !conv?.muted });
    if (error) toast.error(error.message);
    else toast.success(conv?.muted ? L("নোটিফিকেশন চালু হয়েছে", "Notifications on") : L("এই চ্যাট মিউট করা হয়েছে", "Chat muted"));
    onChanged();
  };
  const setBlock = async () => {
    if (!conv?.other_id) return;
    if (!conv.blocked && !window.confirm(L("ব্লক করলে এই ব্যবহারকারী আপনাকে আর মেসেজ পাঠাতে পারবেন না। ব্লক করবেন?", "Blocked users can no longer message you. Block?"))) return;
    const { error } = await supabase.rpc("chat_set_block", { _user: conv.other_id, _blocked: !conv.blocked });
    if (error) toast.error(error.message);
    else toast.success(conv.blocked ? L("আনব্লক করা হয়েছে", "Unblocked") : L("ব্লক করা হয়েছে", "Blocked"));
    onChanged();
  };

  const name = partnerName(conv, lang);
  const rows = useMemo(() => withDayBreaks(messages || [], lang), [messages, lang]);
  const lastMine = useMemo(() => [...(messages || [])].reverse().find((m) => m.sender_id === me && !m.deleted_at), [messages, me]);

  return (
    <div className="flex h-[70vh] min-h-[420px] flex-col">
      <header className="flex items-center gap-2 border-b border-gray-200 pb-2 dark:border-slate-700">
        <Link to="/messages" className="btn btn-ghost btn-sm btn-circle md:hidden" aria-label={L("সব চ্যাট", "All chats")}><FaArrowLeft /></Link>
        <Avatar name={name} url={conv?.other_avatar} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{name}</p>
          {conv?.other_member_id && (
            <button type="button" className="font-mono text-xs text-gray-500 hover:text-primary" onClick={() => copy(conv.other_member_id, L("আইডি কপি হয়েছে", "ID copied"))}>
              {conv.other_member_id}
            </button>
          )}
        </div>
        <button type="button" className="btn btn-ghost btn-sm btn-circle" onClick={setMute} disabled={!conv}
          aria-label={conv?.muted ? L("নোটিফিকেশন চালু করুন", "Unmute") : L("মিউট করুন", "Mute")} title={conv?.muted ? L("নোটিফিকেশন চালু করুন", "Unmute") : L("মিউট করুন", "Mute")}>
          {conv?.muted ? <FaBellSlash /> : <FaBell />}
        </button>
        <button type="button" className={`btn btn-ghost btn-sm btn-circle ${conv?.blocked ? "text-red-600" : ""}`} onClick={setBlock} disabled={!conv}
          aria-label={conv?.blocked ? L("আনব্লক করুন", "Unblock") : L("ব্লক করুন", "Block")} title={conv?.blocked ? L("আনব্লক করুন", "Unblock") : L("ব্লক করুন", "Block")}>
          <FaBan />
        </button>
      </header>

      <div ref={boxRef} className="flex-1 space-y-1 overflow-y-auto py-3" aria-live="polite">
        {!messages && <div className="py-10 text-center"><Spinner /></div>}
        {hasMore && <div className="text-center"><button type="button" className="btn btn-ghost btn-xs" onClick={loadOlder}>{L("আগের মেসেজ", "Earlier messages")}</button></div>}
        {messages && !messages.length && (
          <p className="py-10 text-center text-sm text-gray-500">{L("আসসালামু আলাইকুম দিয়ে কথা শুরু করুন।", "Say salam to start the conversation.")}</p>
        )}
        {rows.map((r) => r.type === "day" ? (
          <div key={r.key} className="py-2 text-center"><span className="rounded-full bg-gray-100 px-3 py-0.5 text-[11px] text-gray-600 dark:bg-slate-800 dark:text-slate-300">{r.label}</span></div>
        ) : (
          <Bubble key={r.key} m={r.msg} mine={r.msg.sender_id === me} lang={lang} onDelete={remove}
            seen={lastMine?.id === r.msg.id ? seenUpTo(conv?.other_last_read_at, r.msg) : null} />
        ))}
        <div ref={endRef} />
      </div>

      {conv?.blocked ? (
        <p className="rounded-xl bg-red-50 p-3 text-center text-sm text-red-800 dark:bg-red-900/30 dark:text-red-100">
          {L("আপনি এই ব্যবহারকারীকে ব্লক করেছেন। মেসেজ পাঠাতে আনব্লক করুন।", "You blocked this user. Unblock to send messages.")}
        </p>
      ) : (
        <form onSubmit={send} className="flex items-end gap-2 border-t border-gray-200 pt-2 dark:border-slate-700">
          <label className="sr-only" htmlFor="chat-text">{L("মেসেজ লিখুন", "Write a message")}</label>
          <textarea id="chat-text" rows={1} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            placeholder={L("মেসেজ লিখুন…", "Write a message…")}
            className="textarea textarea-bordered max-h-32 min-h-[2.5rem] flex-1 resize-none bg-white leading-snug dark:border-slate-600 dark:bg-slate-800" />
          <button type="submit" className="btn btn-primary btn-circle" disabled={sending || !text.trim()} aria-label={L("পাঠান", "Send")}>
            {sending ? <span className="loading loading-spinner loading-xs" /> : <FaPaperPlane />}
          </button>
        </form>
      )}
    </div>
  );
}

function Bubble({ m, mine, lang, onDelete, seen }) {
  const { L } = useL();
  return (
    <div className={`group flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[80%] rounded-2xl px-3 py-1.5 shadow-sm ${mine ? "rounded-br-sm bg-primary text-white" : "rounded-bl-sm bg-gray-100 text-gray-900 dark:bg-slate-800 dark:text-slate-100"}`}>
        {m.deleted_at
          ? <p className="text-sm italic opacity-75">{L("এই মেসেজটি মুছে ফেলা হয়েছে", "This message was deleted")}</p>
          : <p className="whitespace-pre-wrap break-words text-[15px] leading-snug">{m.body}</p>}
        <div className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${mine ? "text-white/80" : "text-gray-500"}`}>
          {mine && !m.deleted_at && (
            <button type="button" onClick={() => onDelete(m)} className="me-1 opacity-0 transition group-hover:opacity-100 focus:opacity-100" aria-label={L("মুছুন", "Delete")}><FaTrash /></button>
          )}
          <span>{messageTime(m.created_at, lang)}</span>
          {mine && seen !== null && (seen
            ? <FaCheckDouble aria-label={L("দেখেছেন", "Seen")} title={L("দেখেছেন", "Seen")} />
            : <FaCheck aria-label={L("পাঠানো হয়েছে", "Sent")} title={L("পাঠানো হয়েছে", "Sent")} />)}
        </div>
      </div>
    </div>
  );
}

// ---------- Page ----------
export default function Messages() {
  const { supabase, user, profile, lang } = useNamaz();
  const { L } = useL();
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [chats, setChats] = useState(null);
  const timer = useRef(null);

  const loadChats = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("chat_list");
    if (error) { setChats((c) => c || []); return; }
    setChats(data || []);
  }, [supabase]);
  const reloadSoon = useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(loadChats, 250); }, [loadChats]);

  useEffect(() => {
    loadChats();
    if (!supabase || !user) return undefined;
    const ch = supabase.channel(`chat-list-${user.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages" }, reloadSoon)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_members" }, reloadSoon)
      .subscribe();
    return () => { supabase.removeChannel(ch); clearTimeout(timer.current); };
  }, [supabase, user, loadChats, reloadSoon]);

  // A shared link /messages?to=HW-000123 opens the chat with that person.
  const to = params.get("to");
  useEffect(() => {
    if (!to || !supabase) return;
    if (normalizeMemberId(to) === profile?.member_id) { navigate("/messages", { replace: true }); return; }
    supabase.rpc("chat_open_direct", { _member_id: to }).then(({ data, error }) => {
      if (error) { toast.error(error.message); navigate("/messages", { replace: true }); return; }
      loadChats();
      navigate(`/messages/${data}`, { replace: true });
    });
  }, [to, supabase, profile?.member_id, navigate, loadChats]);

  const conv = chats?.find((c) => c.conversation_id === id) || null;
  const missing = id && chats && !conv;

  return (
    <div>
      <Helmet><title>{L("মেসেজ · HAFIZUL WAQT", "Messages · HAFIZUL WAQT")}</title></Helmet>
      <div className="grid gap-4 md:grid-cols-[320px_minmax(0,1fr)]">
        <aside className={`space-y-3 ${id ? "hidden md:block" : ""}`}>
          <h2 className="text-xl font-bold">{L("মেসেজ", "Messages")}</h2>
          <MyId memberId={profile?.member_id} />
          <NewChat supabase={supabase} myId={profile?.member_id} onOpen={(cid) => { loadChats(); navigate(`/messages/${cid}`); }} />
          <DeviceBar supabase={supabase} user={user} />
          <ChatList chats={chats} activeId={id} me={user.id} lang={lang} />
        </aside>
        <section className={`rounded-2xl border border-gray-200 p-3 dark:border-slate-700 ${id ? "" : "hidden md:block"}`}>
          {!id && (
            <div className="flex h-full min-h-[300px] flex-col items-center justify-center text-center text-gray-500 dark:text-slate-400">
              <p className="text-lg font-semibold">{L("একটি চ্যাট বেছে নিন", "Choose a chat")}</p>
              <p className="text-sm">{L("অথবা কারো HAFIZUL WAQT আইডি লিখে নতুন মেসেজ শুরু করুন।", "Or enter someone's HAFIZUL WAQT ID to start a new one.")}</p>
            </div>
          )}
          {missing && (
            <div className="py-16 text-center">
              <p className="font-semibold">{L("চ্যাটটি পাওয়া যায়নি", "Chat not found")}</p>
              <Link to="/messages" className="btn btn-ghost btn-sm mt-2">{L("সব চ্যাট", "All chats")}</Link>
            </div>
          )}
          {id && !missing && (chats
            ? <Thread key={id} supabase={supabase} me={user.id} convId={id} conv={conv} lang={lang} onChanged={reloadSoon} />
            : <div className="py-16 text-center"><Spinner /></div>)}
        </section>
      </div>
    </div>
  );
}
