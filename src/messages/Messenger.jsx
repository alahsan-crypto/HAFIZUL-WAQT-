// HAFIZUL WAQT Message portal (/messages, code name Al Ahsan Messenger): chat-app-like chats, groups, media, voice messages and calls
// inside HAFIZUL WAQT. Same sign-in as the portal; signing out ends Messenger access.
import { useCallback, useEffect, useRef, useState } from "react";
import { Helmet } from "react-helmet";
import toast from "react-hot-toast";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FaAddressBook, FaBell, FaCog, FaCommentDots, FaHeadset, FaInbox, FaLock, FaPhoneAlt } from "react-icons/fa";
import { useNamaz } from "../namaz/context/NamazContext";
import { rpc } from "./api";
import { normalizeMemberId } from "./lib";
import ChatsTab from "./components/ChatsTab";
import CallsTab from "./components/CallsTab";
import ContactsTab from "./components/ContactsTab";
import SettingsTab from "./components/SettingsTab";
import Thread from "./components/Thread";
import MyIdCard from "./components/MyIdCard";
import { useMessengerL } from "./useMessengerL";

export default function Messenger() {
  const { supabase, user, profile, unread: notifUnread = 0 } = useNamaz();
  const { L, lang } = useMessengerL();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get("tab") || "chats";
  const setTab = (t) => {
    // Notification Center has its own page (list + detail) inside the Message portal.
    if (t === "notifications") { navigate("/messages/notifications"); return; }
    const p = new URLSearchParams(params); if (t === "chats") p.delete("tab"); else p.set("tab", t); setParams(p, { replace: true }); };
  const [chats, setChats] = useState(null);
  const [settings, setSettings] = useState(null);
  const timer = useRef(null);

  const loadChats = useCallback(async () => {
    try { setChats(await rpc(supabase, "chat_list") || []); } catch { setChats((c) => c || []); }
  }, [supabase]);
  const reloadSoon = useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(loadChats, 200); }, [loadChats]);
  const loadSettings = useCallback(async () => {
    try { setSettings(await rpc(supabase, "chat_get_settings")); } catch { /* shown as defaults */ }
  }, [supabase]);

  useEffect(() => {
    loadChats(); loadSettings();
    const ch = supabase.channel(`chat-list-${user.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages" }, reloadSoon)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_members" }, reloadSoon)
      .subscribe();
    // Online status and "delivered" ticks while Messenger is open.
    const beat = () => { if (document.visibilityState === "visible") { supabase.rpc("chat_heartbeat"); supabase.rpc("chat_mark_delivered"); } };
    beat();
    const iv = setInterval(beat, 30000);
    document.addEventListener("visibilitychange", beat);
    return () => { supabase.removeChannel(ch); clearTimeout(timer.current); clearInterval(iv); document.removeEventListener("visibilitychange", beat); };
  }, [supabase, user.id, loadChats, loadSettings, reloadSoon]);

  // Shared link /messages?to=09000000001 opens the chat with that person.
  const to = params.get("to");
  useEffect(() => {
    if (!to) return;
    const mid = normalizeMemberId(to);
    if (mid === profile?.member_id) { navigate("/messages", { replace: true }); return; }
    rpc(supabase, "chat_open_direct", { _member_id: mid })
      .then((cid) => { loadChats(); navigate(`/messages/${cid}`, { replace: true }); })
      .catch((e) => { toast.error(e.message); navigate("/messages", { replace: true }); });
  }, [to, supabase, profile?.member_id, navigate, loadChats]);

  const openChat = (cid) => { loadChats(); navigate(`/messages/${cid}${tab !== "chats" ? `?tab=${tab}` : ""}`); };
  const conv = chats?.find((c) => c.conversation_id === id) || null;
  const isAdmin = Boolean(settings?.is_admin);
  const unread = (chats || []).filter((c) => !c.archived).reduce((a, c) => a + Number(c.unread || 0), 0);

  const tabs = [
    { k: "chats", icon: <FaCommentDots />, label: L("চ্যাট", "Chats"), badge: unread },
    { k: "notifications", icon: <FaBell />, label: L("নোটিফিকেশন", "Alerts"), badge: Number(notifUnread) || 0 },
    { k: "calls", icon: <FaPhoneAlt />, label: L("কল", "Calls") },
    { k: "contacts", icon: <FaAddressBook />, label: L("কন্টাক্ট", "Contacts") },
    { k: "settings", icon: <FaCog />, label: L("সেটিংস", "Settings") },
  ];

  return (
    <div className="messenger h-full">
      <Helmet><title>{unread ? `(${unread}) ` : ""}Message · HAFIZUL WAQT</title></Helmet>
      <div className="flex h-full overflow-hidden bg-white text-slate-800 shadow-sm md:rounded-3xl md:border sm:border-slate-200 dark:bg-slate-900 dark:text-slate-100">
        {/* Left: brand, my ID, tabs */}
        <aside className={`flex w-full flex-col border-slate-200 md:w-[380px] md:border-e dark:border-slate-700 ${id ? "hidden md:flex" : "flex"}`}>
          <header className="bg-gradient-to-r from-brand-700 to-brand-700 px-4 pb-3 pt-4 text-white">
            <div className="flex items-center gap-2">
              <Link to="/routine" className="shrink-0" title={L("HAFIZUL WAQT পোর্টালে ফিরুন", "Back to the HAFIZUL WAQT portal")} aria-label={L("HAFIZUL WAQT পোর্টাল", "HAFIZUL WAQT portal")}>
                <img src="/namaz-icon-192.png" alt="" className="h-8 w-8 rounded-lg bg-white p-0.5" />
              </Link>
              <div className="min-w-0 flex-1">
                <h1 className="text-lg font-bold leading-tight">Message</h1>
                <p className="text-[11px] text-brand-100">{L("HAFIZUL WAQT · মেসেজ ও নোটিফিকেশন", "HAFIZUL WAQT · messages and notifications")}</p>
              </div>
              {isAdmin && (
                <Link to="/messages/support" className="btn btn-ghost btn-sm gap-1 text-white" title={L("সাপোর্ট ইনবক্স", "Support inbox")} aria-label={L("সাপোর্ট ইনবক্স", "Support inbox")}>
                  <FaInbox /> <span className="hidden sm:inline">{L("ইনবক্স", "Inbox")}</span>
                </Link>
              )}
              {/* Headset: call HAFIZUL WAQT support right away (the assistant can act in the app). */}
              <Link to="/call/ai/new" className="btn btn-ghost btn-sm btn-circle text-lg text-white" title={L("HAFIZUL WAQT-কে কল করুন", "Call HAFIZUL WAQT")} aria-label={L("HAFIZUL WAQT সাপোর্টে কল করুন", "Call HAFIZUL WAQT support")}>
                <FaHeadset />
              </Link>
            </div>
            <MyIdCard memberId={profile?.member_id || settings?.member_id} />
          </header>
          <nav className="grid grid-cols-5 border-b border-slate-200 text-xs dark:border-slate-700" role="tablist" aria-label="Messenger">
            {tabs.map((t) => (
              <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} onClick={() => setTab(t.k)}
                className={`relative flex flex-col items-center gap-0.5 py-2 font-medium ${tab === t.k ? "border-b-2 border-brand-600 text-brand-700 dark:text-brand-400" : "text-slate-500 hover:text-slate-800 dark:text-slate-400"}`}>
                <span className="text-base">{t.icon}</span>{t.label}
                {t.badge > 0 && <span className="absolute end-[22%] top-1 rounded-full bg-brand-600 px-1.5 text-[10px] font-bold text-white">{t.badge > 99 ? "99+" : t.badge}</span>}
              </button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === "chats" && <ChatsTab chats={chats} activeId={id} onOpen={openChat} reload={loadChats} lang={lang} L={L} />}
            {tab === "calls" && <CallsTab chats={chats} onOpen={openChat} lang={lang} L={L} />}
            {tab === "contacts" && <ContactsTab onOpen={openChat} L={L} lang={lang} />}
            {tab === "settings" && <SettingsTab settings={settings} reload={loadSettings} L={L} lang={lang} />}
          </div>
        </aside>
        {/* Right: the open chat */}
        <section className={`min-w-0 flex-1 flex-col ${id ? "flex" : "hidden md:flex"}`}>
          {!id && (
            <div className="flex flex-1 flex-col items-center justify-center bg-[radial-gradient(circle_at_top,_rgba(74,144,226,0.08),_transparent_60%)] p-8 text-center text-slate-500 dark:text-slate-400">
              <img src="/namaz-icon-192.png" alt="" className="h-20 w-20 rounded-2xl opacity-90" />
              <h2 className="mt-4 text-2xl font-bold text-slate-800 dark:text-slate-100">HAFIZUL WAQT Message</h2>
              <p className="mt-1 max-w-sm text-sm">{L("বাঁ দিক থেকে একটি চ্যাট খুলুন, অথবা কারো আইডি (০৯…), নাম বা ইউজারনেম দিয়ে খুঁজে মেসেজ ও কল করুন।",
                "Open a chat on the left, or search by ID (09…), name or username to message and call.")}</p>
              <p className="mt-6 flex items-center gap-1 text-xs"><FaLock /> {L("শুধু চ্যাটের সদস্যরাই মেসেজ ও ফাইল দেখতে পারেন।", "Only chat members can see messages and files.")}</p>
            </div>
          )}
          {id && chats && !conv && (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <p className="font-semibold">{L("চ্যাটটি পাওয়া যায়নি", "Chat not found")}</p>
              <Link to="/messages" className="btn btn-ghost btn-sm mt-2">{L("সব চ্যাট", "All chats")}</Link>
            </div>
          )}
          {id && conv && <Thread key={id} conv={conv} settings={settings} onChanged={reloadSoon} chats={chats} L={L} lang={lang} />}
          {id && !chats && <div className="flex flex-1 items-center justify-center"><span className="loading loading-dots loading-md text-brand-600" /></div>}
        </section>
      </div>
    </div>
  );
}
