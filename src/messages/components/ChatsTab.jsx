/* eslint-disable react/prop-types */
import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { FaArchive, FaBellSlash, FaCheck, FaCheckDouble, FaChevronLeft, FaEllipsisV, FaSearch, FaThumbtack, FaUsers } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { rpc } from "../api";
import { messageTime, num, partnerName, tickState } from "../lib";
import Avatar from "./Avatar";
import NewGroupDialog from "./NewGroupDialog";
import PeopleResults from "./PeopleResults";

function Ticks({ state }) {
  if (state === "read") return <FaCheckDouble className="shrink-0 text-sky-500" />;
  if (state === "delivered") return <FaCheckDouble className="shrink-0 text-slate-400" />;
  return <FaCheck className="shrink-0 text-slate-400" />;
}

function Row({ c, active, me, lang, L, onOpen, onFlag }) {
  const [menu, setMenu] = useState(false);
  const name = partnerName(c, lang);
  const mine = c.last_sender_id === me;
  const online = c.kind === "direct" && c.other_last_seen_at && Date.now() - new Date(c.other_last_seen_at) < 75000;
  const tick = mine && c.kind === "direct" ? tickState({ created_at: c.last_message_at }, { readAt: c.other_last_read_at, deliveredAt: c.other_last_delivered_at }) : null;
  return (
    <li className="relative">
      <button type="button" onClick={() => onOpen(c.conversation_id)}
        className={`flex w-full items-center gap-3 py-2.5 ps-4 pe-9 text-start hover:bg-slate-50 dark:hover:bg-slate-800 ${active ? "bg-emerald-50 dark:bg-slate-800" : ""}`}>
        <Avatar name={name} path={c.avatar} online={online} verified={c.is_system} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <p className={`truncate ${c.unread > 0 ? "font-bold" : "font-semibold"}`}>{name}</p>
            {c.kind === "group" && <FaUsers className="shrink-0 text-xs text-slate-400" aria-label={L("গ্রুপ", "Group")} />}
            <span className={`ms-auto shrink-0 text-[11px] ${c.unread > 0 ? "font-semibold text-emerald-600" : "text-slate-500"}`}>{messageTime(c.last_message_at, lang)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {tick && <Ticks state={tick} />}
            <p className={`truncate text-sm ${c.unread > 0 ? "text-slate-900 dark:text-white" : "text-slate-500 dark:text-slate-400"}`}>
              {mine && c.kind === "group" && <span>{L("আপনি: ", "You: ")}</span>}
              {!mine && c.last_sender_name && <span>{c.last_sender_name}: </span>}
              {c.last_message_preview || <span className="italic">{c.kind === "group" ? L("নতুন গ্রুপ", "New group") : L("নতুন চ্যাট", "New chat")}</span>}
            </p>
            <span className="ms-auto flex shrink-0 items-center gap-1">
              {c.muted && <FaBellSlash className="text-xs text-slate-400" aria-label={L("মিউট", "Muted")} />}
              {c.pinned && <FaThumbtack className="text-xs text-slate-400" aria-label={L("পিন", "Pinned")} />}
              {c.unread > 0 && <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-bold text-white">{num(c.unread > 99 ? "99+" : c.unread, lang)}</span>}
            </span>
          </div>
        </div>
      </button>
      <button type="button" className="btn btn-ghost btn-xs btn-circle absolute end-1 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100" onClick={() => setMenu((v) => !v)}
        aria-label={L("আরও", "More")} aria-expanded={menu}><FaEllipsisV /></button>
      {menu && (
        <ul className="menu absolute end-2 top-12 z-20 w-48 rounded-xl border border-slate-200 bg-white p-1 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-800"
          onMouseLeave={() => setMenu(false)}>
          <li><button type="button" onClick={() => { setMenu(false); onFlag(c, "pin", !c.pinned); }}>{c.pinned ? L("পিন সরান", "Unpin") : L("পিন করুন", "Pin")}</button></li>
          <li><button type="button" onClick={() => { setMenu(false); onFlag(c, "mute", !c.muted); }}>{c.muted ? L("আনমিউট", "Unmute") : L("মিউট", "Mute")}</button></li>
          <li><button type="button" onClick={() => { setMenu(false); onFlag(c, "archive", !c.archived); }}>{c.archived ? L("আর্কাইভ থেকে সরান", "Unarchive") : L("আর্কাইভ", "Archive")}</button></li>
        </ul>
      )}
    </li>
  );
}

export default function ChatsTab({ chats, activeId, onOpen, reload, lang, L }) {
  const { supabase, user } = useNamaz();
  const [q, setQ] = useState("");
  const [archived, setArchived] = useState(false);
  const [filter, setFilter] = useState("all");
  const [groupOpen, setGroupOpen] = useState(false);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (chats || []).filter((c) => Boolean(c.archived) === archived)
      .filter((c) => filter === "all" || (filter === "unread" ? c.unread > 0 : filter === "groups" ? c.kind === "group" : true))
      .filter((c) => !t || partnerName(c, lang).toLowerCase().includes(t) || String(c.other_member_id || "").includes(t.replace(/\s/g, "")));
  }, [chats, q, archived, filter, lang]);
  const archivedCount = (chats || []).filter((c) => c.archived).length;

  const pick = async (r) => {
    try {
      const cid = r.is_system ? await rpc(supabase, "chat_open_user", { _user: null }) : await rpc(supabase, "chat_open_user", { _user: r.user_id });
      setQ(""); onOpen(cid);
    } catch (e) { toast.error(e.message); }
  };
  const flag = async (c, f, on) => {
    try { await rpc(supabase, "chat_set_member_flag", { _cid: c.conversation_id, _flag: f, _on: on }); reload(); }
    catch (e) { toast.error(e.message); }
  };

  return (
    <div>
      <div className="sticky top-0 z-10 space-y-2 bg-white px-3 py-2 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <label className="flex flex-1 items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 dark:bg-slate-800">
            <FaSearch className="text-slate-400" />
            <span className="sr-only">{L("খুঁজুন", "Search")}</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("আইডি, নাম বা @ইউজারনেম দিয়ে খুঁজুন", "Search ID, name or @username")}
              className="w-full bg-transparent text-sm outline-none" autoComplete="off" />
          </label>
          <button type="button" className="btn btn-sm btn-circle border-0 bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => setGroupOpen(true)}
            aria-label={L("নতুন গ্রুপ", "New group")} title={L("নতুন গ্রুপ", "New group")}><FaUsers /></button>
        </div>
        {!archived && (
          <div className="flex gap-1.5 text-xs">
            {[["all", L("সব", "All")], ["unread", L("অপঠিত", "Unread")], ["groups", L("গ্রুপ", "Groups")]].map(([k, label]) => (
              <button key={k} type="button" onClick={() => setFilter(k)}
                className={`rounded-full px-3 py-1 ${filter === k ? "bg-emerald-100 font-semibold text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>{label}</button>
            ))}
          </div>
        )}
      </div>
      <PeopleResults q={q} onPick={pick} L={L} />
      {archived ? (
        <button type="button" className="flex w-full items-center gap-2 px-4 py-2 text-sm font-semibold text-emerald-700" onClick={() => setArchived(false)}>
          <FaChevronLeft /> {L("আর্কাইভ করা চ্যাট", "Archived chats")}
        </button>
      ) : archivedCount > 0 && (
        <button type="button" className="flex w-full items-center gap-3 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => setArchived(true)}>
          <FaArchive className="text-emerald-700" /> {L("আর্কাইভ", "Archived")} <span className="ms-auto text-xs">{num(archivedCount, lang)}</span>
        </button>
      )}
      {!chats && <div className="py-10 text-center"><span className="loading loading-dots loading-md text-emerald-600" /></div>}
      {chats && !list.length && !q && (
        <p className="px-6 py-10 text-center text-sm text-slate-500">{archived ? L("কোনো আর্কাইভ চ্যাট নেই।", "No archived chats.") : L("এখনো কোনো চ্যাট নেই। উপরে কারো আইডি বা নাম লিখে মেসেজ শুরু করুন।", "No chats yet. Search someone's ID or name above to start.")}</p>
      )}
      <ul>
        {list.map((c) => <Row key={c.conversation_id} c={c} active={activeId === c.conversation_id} me={user.id} lang={lang} L={L} onOpen={onOpen} onFlag={flag} />)}
      </ul>
      {groupOpen && <NewGroupDialog onClose={() => setGroupOpen(false)} onCreated={(cid) => { setGroupOpen(false); onOpen(cid); }} L={L} />}
    </div>
  );
}
