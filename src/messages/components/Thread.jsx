/* eslint-disable react/prop-types */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Link } from "react-router-dom";
import { FaArrowDown, FaArrowLeft, FaInfoCircle, FaPhoneAlt, FaVideo } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { useCalls } from "../calls/CallProvider";
import { newClientId, pushNow, rpc, uploadMedia } from "../api";
import { fileKind, groupTick, lastSeenText, MAX_FILE_BYTES, mergeMessages, partnerName, previewText, tickState, withDayBreaks } from "../lib";
import Avatar from "./Avatar";
import Bubble from "./Bubble";
import Composer from "./Composer";
import ChatInfo from "./ChatInfo";
import MessageMenu from "./MessageMenu";

const PAGE = 50;
const ascending = (rows) => [...(rows || [])].reverse();

// Instant push for the messages I just sent, at most every 1.5 s.
let lastPush = 0; let pushTimer = null;
function pushSoon(supabase) {
  const wait = Math.max(0, 1500 - (Date.now() - lastPush));
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { lastPush = Date.now(); pushNow(supabase); }, wait);
}

function imageSize(file) {
  return new Promise((resolve) => {
    if (!file.type.startsWith("image/")) { resolve({}); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve({}); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

export default function Thread({ conv, settings, onChanged, chats, L, lang }) {
  const { supabase, user } = useNamaz();
  const calls = useCalls();
  const cid = conv.conversation_id;
  const [messages, setMessages] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [info, setInfo] = useState(null);
  const [reply, setReply] = useState(null);
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);       // { m, mode }
  const [viewer, setViewer] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [typing, setTyping] = useState({});
  const [atBottom, setAtBottom] = useState(true);
  const scroller = useRef(null);
  const typingCh = useRef(null);
  const stick = useRef(true);
  const prevHeight = useRef(null);
  const listRef = useRef([]);
  const localUrls = useRef([]);
  useEffect(() => { listRef.current = messages || []; }, [messages]);
  // Free the in-browser previews of files/voice we sent once the chat closes.
  useEffect(() => () => { localUrls.current.forEach((u) => URL.revokeObjectURL(u)); localUrls.current = []; }, [cid]);
  const localUrl = (blob) => { const u = URL.createObjectURL(blob); localUrls.current.push(u); return u; };

  const members = useMemo(() => info?.members || [], [info]);
  const nameOf = useCallback((uid) => {
    if (uid === user.id) return L("আপনি", "You");
    const m = members.find((x) => x.user_id === uid);
    return m?.full_name || m?.member_id || L("সদস্য", "Member");
  }, [members, user.id, L]);

  const loadInfo = useCallback(async () => { try { setInfo(await rpc(supabase, "chat_conversation_info", { _cid: cid })); } catch { /* ignore */ } }, [supabase, cid]);
  const markRead = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    supabase.rpc("chat_mark_read", { _cid: cid }).then(() => onChanged());
  }, [supabase, cid, onChanged]);

  // First page, realtime and typing.
  useEffect(() => {
    let alive = true;
    rpc(supabase, "chat_history", { _cid: cid, _limit: PAGE })
      .then((rows) => { if (alive) { setMessages(ascending(rows)); setHasMore((rows || []).length === PAGE); } })
      .catch((e) => { if (alive) { setMessages([]); toast.error(e.message); } });
    loadInfo();
    markRead();
    const refetch = async (mid) => {
      try {
        const rows = await rpc(supabase, "chat_message", { _mid: mid });
        if (alive && rows?.length) setMessages((list) => mergeMessages(list || [], rows));
      } catch { /* ignore */ }
    };
    const ch = supabase.channel(`chat-${cid}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter: `conversation_id=eq.${cid}` }, ({ new: row }) => {
        refetch(row.id);
        if (row.sender_id !== user.id) markRead();
        if (row.kind === "notice") loadInfo();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_messages", filter: `conversation_id=eq.${cid}` }, ({ new: row }) => refetch(row.id))
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_reactions" }, ({ new: n, old: o }) => {
        const mid = n?.message_id || o?.message_id;
        if (listRef.current.some((m) => m.id === mid)) refetch(mid);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_members", filter: `conversation_id=eq.${cid}` }, () => { loadInfo(); onChanged(); })
      .subscribe();
    const tc = supabase.channel(`typing-${cid}`, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (!payload?.uid || payload.uid === user.id) return;
        setTyping((t) => ({ ...t, [payload.uid]: Date.now() }));
      })
      .subscribe();
    typingCh.current = tc;
    const vis = () => markRead();
    document.addEventListener("visibilitychange", vis);
    return () => { alive = false; supabase.removeChannel(ch); supabase.removeChannel(tc); document.removeEventListener("visibilitychange", vis); };
  }, [supabase, cid, user.id, loadInfo, markRead, onChanged]);

  // Typing dots disappear after 4 s.
  useEffect(() => {
    if (!Object.keys(typing).length) return undefined;
    const t = setInterval(() => setTyping((x) => Object.fromEntries(Object.entries(x).filter(([, at]) => Date.now() - at < 4000))), 1000);
    return () => clearInterval(t);
  }, [typing]);

  // Stay at the bottom for new messages; keep position when older ones load.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !messages) return;
    if (prevHeight.current != null) { el.scrollTop = el.scrollHeight - prevHeight.current; prevHeight.current = null; return; }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  const onScroll = async () => {
    const el = scroller.current;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stick.current = bottom; setAtBottom(bottom);
    if (el.scrollTop < 60 && hasMore && messages?.length && prevHeight.current == null) {
      prevHeight.current = el.scrollHeight;
      try {
        const oldest = messages.find((m) => !m.pending);
        const rows = await rpc(supabase, "chat_history", { _cid: cid, _before: oldest?.created_at, _limit: PAGE });
        setHasMore((rows || []).length === PAGE);
        setMessages((list) => mergeMessages(list, rows || []));
      } catch { prevHeight.current = null; }
    }
  };
  const toBottom = () => { const el = scroller.current; if (el) { el.scrollTop = el.scrollHeight; stick.current = true; } };
  const jump = (mid) => {
    const el = document.getElementById(`msg-${mid}`);
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("ring-2", "ring-emerald-400"); setTimeout(() => el.classList.remove("ring-2", "ring-emerald-400"), 1500); }
    else toast(L("মেসেজটি অনেক পুরনো, উপরে স্ক্রল করুন", "That message is older; scroll up"));
  };

  // ---------- sending ----------
  const replyTo = reply?.id || null;
  const send = async (fields, local = {}) => {
    const clientId = local.clientId || newClientId();
    const optimistic = {
      id: `local-${clientId}`, client_id: clientId, conversation_id: cid, sender_id: user.id, sender_kind: "user",
      kind: fields.kind, body: fields.body || "", attachment: local.attachment || null, reply_to: fields.replyTo || null,
      reply: reply ? { id: reply.id, sender_id: reply.sender_id, sender_kind: reply.sender_kind, preview: reply.preview } : null,
      reactions: [], created_at: new Date().toISOString(), pending: true, retry: { fields, local: { ...local, clientId } },
    };
    stick.current = true;
    setMessages((list) => mergeMessages(list || [], [optimistic]));
    setReply(null);
    try {
      let attachment = fields.attachment || null;
      if (local.file) {
        const path = await uploadMedia(supabase, cid, user.id, local.file, local.name);
        attachment = { ...local.meta, path };
      }
      const row = await rpc(supabase, "chat_send_message", {
        _cid: cid, _kind: fields.kind, _body: fields.body || "", _attachment: attachment, _reply_to: fields.replyTo || null,
        _forwarded: Boolean(fields.forwarded), _client_id: clientId,
      });
      setMessages((list) => mergeMessages((list || []).filter((m) => m.id !== optimistic.id), [{ ...row, reply: optimistic.reply, reactions: [] }]));
      pushSoon(supabase);
      onChanged();
    } catch (e) {
      toast.error(e.message);
      setMessages((list) => (list || []).map((m) => (m.id === optimistic.id ? { ...m, failed: true } : m)));
    }
  };
  const sendText = async (body) => {
    if (editing) {
      try { await rpc(supabase, "chat_edit_message", { _mid: editing.id, _body: body }); setEditing(null); }
      catch (e) { toast.error(e.message); }
      return;
    }
    send({ kind: "text", body, replyTo });
  };
  const sendFiles = async (files, caption) => {
    for (const [i, file] of files.entries()) {
      const kind = fileKind(file);
      if (!kind) { toast.error(`${file.name}: ${L("এই ধরনের ফাইল পাঠানো যায় না", "this file type cannot be sent")}`); continue; }
      if (file.size > MAX_FILE_BYTES) { toast.error(`${file.name}: ${L("সর্বোচ্চ ২৫ MB", "max 25 MB")}`); continue; }
      const dims = await imageSize(file);
      const meta = { name: file.name, size: file.size, mime: file.type || "application/octet-stream", ...dims };
      await send({ kind, body: i === 0 ? caption : "", replyTo: i === 0 ? replyTo : null },
        { file, name: file.name, meta, attachment: { ...meta, local: localUrl(file) } });
    }
  };
  const sendVoice = (blob, duration) => {
    const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
    const meta = { name: `voice.${ext}`, size: blob.size, mime: blob.type, duration: Math.round(duration) };
    if (blob.size > MAX_FILE_BYTES) { toast.error(L("ভয়েস মেসেজ অনেক বড়", "Voice message too large")); return; }
    send({ kind: "voice", body: "", replyTo }, { file: blob, name: meta.name, meta, attachment: { ...meta, local: localUrl(blob) } });
  };
  const retry = (m) => {
    setMessages((list) => list.filter((x) => x.id !== m.id));
    send(m.retry.fields, m.retry.local);
  };
  const typingNow = () => typingCh.current?.send({ type: "broadcast", event: "typing", payload: { uid: user.id } });

  const react = async (m, emoji) => {
    try { await rpc(supabase, "chat_react", { _mid: m.id, _emoji: emoji || null }); const rows = await rpc(supabase, "chat_message", { _mid: m.id }); setMessages((l) => mergeMessages(l, rows || [])); }
    catch (e) { toast.error(e.message); }
  };
  const openMenu = (m, mode) => {
    if (m.pending) return;
    const preview = m.deleted_at ? "" : previewText(m.kind, m.body, lang);
    const senderName = m.sender_kind !== "user" ? "HAFIZUL WAQT" : nameOf(m.sender_id);
    if (mode === "reply") { setReply({ ...m, preview, senderName }); setEditing(null); return; }
    setMenu({ m: { ...m, preview, senderName }, mode });
  };

  // ---------- header ----------
  const isGroup = conv.kind === "group";
  const isSystem = conv.is_system;
  const name = partnerName(conv, lang);
  const other = !isGroup && !isSystem ? members.find((m) => m.user_id !== user.id) : null;
  const typingNames = Object.keys(typing).map(nameOf);
  const online = other?.last_seen_at && Date.now() - new Date(other.last_seen_at) < 75000;
  const subtitle = typingNames.length ? (isGroup ? `${typingNames.join(", ")} ${L("লিখছেন…", "typing…")}` : L("লিখছেন…", "typing…"))
    : isSystem ? L("অফিসিয়াল অ্যাকাউন্ট · উত্তর দিলে অ্যাডমিন দেখবেন", "Official account · replies reach the admins")
    : isGroup ? members.map((m) => (m.user_id === user.id ? L("আপনি", "You") : (m.full_name || m.member_id))).slice(0, 6).join(", ")
    : online ? L("অনলাইন", "online") : other?.last_seen_at ? lastSeenText(other.last_seen_at, lang) : "";
  const canSend = !conv.blocked && !(isGroup && info?.only_admins_send && !["admin", "owner"].includes(info?.my_role));
  const call = (kind) => calls.startCall(cid, kind, { title: name, avatar: conv.avatar });

  const rows = useMemo(() => withDayBreaks(messages || [], lang), [messages, lang]);
  const tickFor = (m) => (m.pending ? tickState(m) : isGroup ? groupTick(m, members, user.id)
    : tickState(m, { readAt: conv.other_last_read_at, deliveredAt: conv.other_last_delivered_at }));

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-2 py-2 dark:border-slate-700 dark:bg-slate-900">
          <Link to="/messages" className="btn btn-ghost btn-sm btn-circle md:hidden" aria-label={L("সব চ্যাট", "All chats")}><FaArrowLeft /></Link>
          <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-start" onClick={() => setShowInfo(true)}>
            <Avatar name={name} path={conv.avatar} online={online} verified={isSystem} />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{name}</span>
              <span className={`block truncate text-xs ${typingNames.length || online ? "text-emerald-600" : "text-slate-500"}`}>{subtitle}</span>
            </span>
          </button>
          {!isSystem && !conv.blocked && (
            <>
              <button type="button" className="btn btn-ghost btn-circle btn-sm text-emerald-700 dark:text-emerald-400" onClick={() => call("video")} aria-label={L("ভিডিও কল", "Video call")} title={L("ভিডিও কল", "Video call")}><FaVideo /></button>
              <button type="button" className="btn btn-ghost btn-circle btn-sm text-emerald-700 dark:text-emerald-400" onClick={() => call("audio")} aria-label={L("ভয়েস কল", "Voice call")} title={L("ভয়েস কল", "Voice call")}><FaPhoneAlt /></button>
            </>
          )}
          <button type="button" className="btn btn-ghost btn-circle btn-sm" onClick={() => setShowInfo((v) => !v)} aria-label={L("চ্যাটের তথ্য", "Chat info")}><FaInfoCircle /></button>
        </header>
        <div ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-label={L("মেসেজ", "Messages")}
          className="min-h-0 flex-1 overflow-y-auto bg-[#efeae2] px-3 py-3 dark:bg-slate-950"
          style={{ backgroundImage: "radial-gradient(rgba(16,185,129,0.07) 1px, transparent 1px)", backgroundSize: "18px 18px" }}>
          {!messages && <div className="py-10 text-center"><span className="loading loading-dots loading-md text-emerald-600" /></div>}
          {hasMore && <p className="py-2 text-center text-xs text-slate-500">{L("পুরনো মেসেজ লোড হচ্ছে…", "Loading older messages…")}</p>}
          {messages && !messages.length && (
            <div className="mx-auto mt-6 max-w-sm rounded-xl bg-amber-50 p-3 text-center text-xs text-amber-900 shadow-sm dark:bg-slate-800 dark:text-amber-200">
              {isSystem ? L("নামাজ, রুটিন ও সিস্টেমের নোটিফিকেশন এখানে আসবে। কোনো প্রশ্ন থাকলে এখানে লিখুন, অ্যাডমিন উত্তর দেবেন।", "Prayer, routine and system notifications arrive here. Write here to reach the admins.")
                : L("মেসেজ শুধু এই চ্যাটের সদস্যরা দেখতে পারেন। প্রথম মেসেজটি পাঠান।", "Only members of this chat can see messages. Say salam!")}
            </div>
          )}
          {rows.map((r, i) => {
            if (r.type === "day") return <div key={r.key} className="sticky top-0 z-[1] my-2 text-center"><span className="rounded-lg bg-white/90 px-3 py-1 text-xs text-slate-600 shadow-sm dark:bg-slate-800 dark:text-slate-300">{r.label}</span></div>;
            const m = r.msg;
            const prev = rows[i - 1]?.msg;
            const showSender = isGroup && m.sender_kind === "user" && (!prev || prev.sender_id !== m.sender_id || prev.kind === "notice");
            return (
              <div key={m.client_id && m.sender_id === user.id ? `c-${m.client_id}` : m.id} id={`msg-${m.id}`} className="rounded-xl transition">
                <Bubble m={m} mine={m.sender_id === user.id && m.sender_kind === "user"} me={user.id} senderName={nameOf(m.sender_id)} replyName={m.reply?.sender_id ? nameOf(m.reply.sender_id) : ""} showSender={showSender}
                  tick={tickFor(m)} onMenu={openMenu} onReact={react} onView={setViewer} onRetry={retry} onJump={jump} L={L} lang={lang} />
              </div>
            );
          })}
        </div>
        {!atBottom && (
          <button type="button" onClick={toBottom} className="btn btn-circle btn-sm absolute bottom-20 end-4 z-10 bg-white shadow dark:bg-slate-800" aria-label={L("নিচে যান", "Scroll to bottom")}><FaArrowDown /></button>
        )}
        <Composer disabled={!canSend} L={L} lang={lang}
          disabledText={conv.blocked ? L("আপনি এই ব্যবহারকারীকে ব্লক করেছেন। আনব্লক করতে চ্যাটের তথ্য খুলুন।", "You blocked this user. Open chat info to unblock.")
            : L("এই গ্রুপে শুধু অ্যাডমিনরা মেসেজ পাঠাতে পারেন।", "Only admins can send messages in this group.")}
          reply={reply} editing={editing} onCancel={() => { setReply(null); setEditing(null); }}
          onSendText={sendText} onSendFiles={sendFiles} onSendVoice={sendVoice} onTyping={typingNow} />
      </div>
      {showInfo && <ChatInfo conv={conv} info={info} reload={() => { loadInfo(); onChanged(); }} onClose={() => setShowInfo(false)} settings={settings} L={L} lang={lang} />}
      {menu && (
        <MessageMenu menu={menu} me={user.id} isGroupAdmin={isGroup && ["admin", "owner"].includes(info?.my_role)} chats={chats} cid={cid}
          onClose={() => setMenu(null)} onReact={react} onReply={(m) => { setReply(m); setEditing(null); }} onEdit={(m) => { setEditing(m); setReply(null); }}
          onRemoved={(mid) => setMessages((l) => l.filter((x) => x.id !== mid))} L={L} lang={lang} />
      )}
      {viewer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4" role="dialog" aria-modal="true" onClick={() => setViewer(null)}>
          <img src={viewer.url} alt={viewer.name || ""} className="max-h-full max-w-full object-contain" />
          <a href={viewer.url} download={viewer.name || true} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
            className="btn btn-sm absolute end-4 top-4">{L("ডাউনলোড", "Download")}</a>
        </div>
      )}
    </div>
  );
}
