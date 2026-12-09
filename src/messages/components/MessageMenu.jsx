/* eslint-disable react/prop-types */
import { useState } from "react";
import toast from "react-hot-toast";
import { FaCopy, FaFlag, FaPen, FaReply, FaShare, FaTimes, FaTrash } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { mediaUrl, newClientId, pushNow, rpc, uploadMedia } from "../api";
import { partnerName, QUICK_REACTIONS } from "../lib";
import Avatar from "./Avatar";

const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Forward to other chats. Files are copied into each chat's private folder (only its members can open them). */
function Forward({ m, chats, cid, onDone, L, lang }) {
  const { supabase, user } = useNamaz();
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const targets = (chats || []).filter((c) => c.conversation_id !== cid && !c.blocked);
  const go = async () => {
    setBusy(true);
    let blob = null;
    try {
      if (m.attachment?.path) {
        const url = await mediaUrl(supabase, m.attachment.path);
        const res = await fetch(url);
        if (!res.ok) throw new Error(L("ফাইলটি আনা যায়নি", "Could not fetch the file"));
        blob = await res.blob();
      }
      let ok = 0;
      for (const target of picked) {
        try {
          let attachment = null;
          if (blob) {
            const meta = { ...m.attachment };
            delete meta.path; delete meta.local;
              const path = await uploadMedia(supabase, target, user.id, new File([blob], meta.name || "file", { type: meta.mime || blob.type }), meta.name);
            attachment = { ...meta, path };
          }
          await rpc(supabase, "chat_send_message", { _cid: target, _kind: m.kind, _body: m.body || "", _attachment: attachment,
            _reply_to: null, _forwarded: true, _client_id: newClientId() });
          ok += 1;
        } catch (e) { toast.error(e.message); }
      }
      if (ok) { toast.success(L(`${ok}টি চ্যাটে ফরোয়ার্ড হয়েছে`, `Forwarded to ${ok} chat(s)`)); pushNow(supabase); }
      onDone();
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">{L("কোথায় ফরোয়ার্ড করবেন?", "Forward to")}</p>
      <ul className="max-h-72 overflow-y-auto">
        {targets.map((c) => (
          <li key={c.conversation_id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800">
              <input type="checkbox" className="checkbox checkbox-sm checkbox-success" checked={picked.includes(c.conversation_id)}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, c.conversation_id].slice(0, 5) : p.filter((x) => x !== c.conversation_id)))} />
              <Avatar name={partnerName(c, lang)} path={c.avatar} size="h-8 w-8 text-xs" verified={c.is_system} />
              <span className="truncate text-sm">{partnerName(c, lang)}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500">{L("একবারে সর্বোচ্চ ৫টি চ্যাট।", "Up to 5 chats at once.")}</p>
      <button type="button" className="btn w-full border-0 bg-emerald-600 text-white hover:bg-emerald-700" disabled={!picked.length || busy} onClick={go}>
        {busy ? <span className="loading loading-spinner loading-sm" /> : L("ফরোয়ার্ড", "Forward")}
      </button>
    </div>
  );
}

function Report({ m, cid, onDone, L }) {
  const { supabase } = useNamaz();
  const [reason, setReason] = useState("spam");
  const [details, setDetails] = useState("");
  const send = async () => {
    try {
      await rpc(supabase, "chat_report", { _user: m.sender_id, _cid: cid, _mid: m.id, _reason: reason, _details: details || null });
      toast.success(L("রিপোর্ট পাঠানো হয়েছে। অ্যাডমিন দেখবেন।", "Reported. The admins will review it."));
      onDone();
    } catch (e) { toast.error(e.message); }
  };
  const reasons = [["spam", L("স্প্যাম", "Spam")], ["abuse", L("গালাগাল/হয়রানি", "Abuse / harassment")], ["impersonation", L("ছদ্মবেশ", "Impersonation")],
    ["inappropriate", L("অনুপযুক্ত", "Inappropriate")], ["other", L("অন্যান্য", "Other")]];
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">{L("কেন রিপোর্ট করছেন?", "Why are you reporting?")}</p>
      {reasons.map(([k, label]) => (
        <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" className="radio radio-sm radio-success" checked={reason === k} onChange={() => setReason(k)} />{label}</label>
      ))}
      <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} rows={2} placeholder={L("বিস্তারিত (ঐচ্ছিক)", "Details (optional)")}
        className="textarea textarea-bordered w-full bg-white text-sm dark:border-slate-600 dark:bg-slate-800" />
      <button type="button" className="btn w-full border-0 bg-red-600 text-white hover:bg-red-700" onClick={send}>{L("রিপোর্ট পাঠান", "Send report")}</button>
    </div>
  );
}

export default function MessageMenu({ menu, me, isGroupAdmin, chats, cid, onClose, onReact, onReply, onEdit, onRemoved, L, lang }) {
  const { supabase, user } = useNamaz();
  const { m } = menu;
  const [view, setView] = useState(menu.mode === "react" ? "react" : "main");
  const mine = m.sender_id === me && m.sender_kind === "user";
  const alive = !m.deleted_at;
  const canEdit = mine && alive && ["text", "image", "video", "file", "audio"].includes(m.kind) && Date.now() - new Date(m.created_at) < EDIT_WINDOW_MS;
  const canDeleteAll = alive && (mine || (isGroupAdmin && m.sender_kind === "user"));

  const delAll = async () => {
    if (!window.confirm(L("সবার জন্য মুছে ফেলবেন?", "Delete for everyone?"))) return;
    try {
      const path = m.attachment?.path;
      await rpc(supabase, "chat_delete_message", { _mid: m.id });
      if (path && path.split("/")[1] === user.id) supabase.storage.from("chat-media").remove([path]).catch(() => {});
      onClose();
    } catch (e) { toast.error(e.message); }
  };
  const delMe = async () => {
    try { await rpc(supabase, "chat_hide_message", { _mid: m.id }); onRemoved(m.id); onClose(); }
    catch (e) { toast.error(e.message); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(m.body || ""); toast.success(L("কপি হয়েছে", "Copied")); } catch { /* ignore */ } onClose(); };

  const item = (icon, label, fn, danger) => (
    <li><button type="button" onClick={fn} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start text-sm hover:bg-slate-100 dark:hover:bg-slate-800 ${danger ? "text-red-600" : ""}`}>{icon}{label}</button></li>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="w-full max-w-sm rounded-t-3xl bg-white p-4 shadow-xl sm:rounded-3xl dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-start gap-2">
          <p className="line-clamp-2 flex-1 text-sm text-slate-500">{m.preview || "…"}</p>
          <button type="button" className="btn btn-ghost btn-xs btn-circle" onClick={onClose} aria-label={L("বন্ধ", "Close")}><FaTimes /></button>
        </div>
        {alive && (view === "main" || view === "react") && (
          <div className="mb-2 flex justify-between rounded-full bg-slate-100 px-2 py-1 dark:bg-slate-800">
            {QUICK_REACTIONS.map((e) => (
              <button key={e} type="button" className="rounded-full p-1.5 text-xl transition hover:scale-125" onClick={() => { onReact(m, e); onClose(); }} aria-label={e}>{e}</button>
            ))}
          </div>
        )}
        {view === "main" && (
          <ul>
            {alive && item(<FaReply />, L("উত্তর দিন", "Reply"), () => { onReply(m); onClose(); })}
            {alive && m.body && item(<FaCopy />, L("কপি", "Copy"), copy)}
            {alive && m.sender_kind === "user" && m.kind !== "call" && item(<FaShare />, L("ফরোয়ার্ড", "Forward"), () => setView("forward"))}
            {canEdit && item(<FaPen />, L("এডিট", "Edit"), () => { onEdit(m); onClose(); })}
            {item(<FaTrash />, L("আমার জন্য মুছুন", "Delete for me"), delMe, true)}
            {canDeleteAll && item(<FaTrash />, L("সবার জন্য মুছুন", "Delete for everyone"), delAll, true)}
            {!mine && m.sender_kind === "user" && item(<FaFlag />, L("রিপোর্ট", "Report"), () => setView("report"), true)}
          </ul>
        )}
        {view === "forward" && <Forward m={m} chats={chats} cid={cid} onDone={onClose} L={L} lang={lang} />}
        {view === "report" && <Report m={m} cid={cid} onDone={onClose} L={L} />}
      </div>
    </div>
  );
}
