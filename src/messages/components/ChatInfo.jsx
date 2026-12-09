/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import { FaBan, FaBellSlash, FaCamera, FaCopy, FaEraser, FaFlag, FaLink, FaSignOutAlt, FaTimes, FaUserMinus, FaUserPlus, FaUserShield } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { rpc, uploadMedia } from "../api";
import { lastSeenText, num, partnerName, prettyId } from "../lib";
import Avatar from "./Avatar";
import { PeoplePicker } from "./NewGroupDialog";

function Row({ icon, children, onClick, danger }) {
  return (
    <button type="button" onClick={onClick} className={`flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-slate-50 dark:hover:bg-slate-800 ${danger ? "text-red-600" : ""}`}>
      <span className="w-5 text-center">{icon}</span>{children}
    </button>
  );
}

function GroupMembers({ conv, info, reload, L, lang }) {
  const { supabase, user } = useNamaz();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState([]);
  const amAdmin = ["admin", "owner"].includes(info.my_role);
  const cid = conv.conversation_id;
  const act = async (fn, args, ok) => { try { await rpc(supabase, fn, args); if (ok) toast.success(ok); reload(); } catch (e) { toast.error(e.message); } };
  const add = async () => {
    try {
      const r = await rpc(supabase, "chat_group_add_members", { _cid: cid, _users: picked.map((p) => p.user_id) });
      if (r?.added) toast.success(L(`${num(r.added, lang)} জন যোগ হয়েছেন`, `${r.added} added`));
      if (r?.skipped) toast(L("কেউ কেউ শুধু কন্টাক্টদের অনুমতি দেন — তাঁদের ইনভাইট লিংক পাঠান।", "Some only allow contacts to add them — send them the invite link."));
      setPicked([]); setAdding(false); reload();
    } catch (e) { toast.error(e.message); }
  };
  return (
    <section className="border-t border-slate-100 py-2 dark:border-slate-800">
      <div className="flex items-center px-4 py-1"><p className="flex-1 text-xs font-semibold uppercase text-slate-500">{L(`${num(info.members.length, lang)} জন সদস্য`, `${info.members.length} members`)}</p>
        {amAdmin && <button type="button" className="btn btn-ghost btn-xs gap-1 text-emerald-700" onClick={() => setAdding((v) => !v)}><FaUserPlus /> {L("যোগ করুন", "Add")}</button>}</div>
      {adding && (
        <div className="space-y-2 px-4 pb-3">
          <PeoplePicker picked={picked} setPicked={setPicked} L={L} exclude={info.members.map((m) => m.user_id)} />
          <button type="button" className="btn btn-sm w-full border-0 bg-emerald-600 text-white" disabled={!picked.length} onClick={add}>{L("যোগ করুন", "Add members")}</button>
        </div>
      )}
      <ul>
        {info.members.map((m) => (
          <li key={m.user_id} className="group flex items-center gap-3 px-4 py-2">
            <Avatar name={m.full_name} path={m.avatar_url} size="h-9 w-9 text-xs" online={m.last_seen_at && Date.now() - new Date(m.last_seen_at) < 75000} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{m.user_id === user.id ? L("আপনি", "You") : (m.full_name || m.member_id)}</p>
              <p className="truncate font-mono text-[11px] text-slate-500">{prettyId(m.member_id)}</p>
            </div>
            {m.role !== "member" && <span className="badge badge-sm border-0 bg-emerald-100 text-emerald-800">{m.role === "owner" ? L("মালিক", "Owner") : L("অ্যাডমিন", "Admin")}</span>}
            {amAdmin && m.user_id !== user.id && m.role !== "owner" && (
              <span className="flex gap-1">
                <button type="button" className="btn btn-ghost btn-xs btn-circle" title={m.role === "admin" ? L("অ্যাডমিন সরান", "Remove admin") : L("অ্যাডমিন করুন", "Make admin")}
                  aria-label={m.role === "admin" ? L("অ্যাডমিন সরান", "Remove admin") : L("অ্যাডমিন করুন", "Make admin")}
                  onClick={() => act("chat_group_set_role", { _cid: cid, _user: m.user_id, _role: m.role === "admin" ? "member" : "admin" })}><FaUserShield /></button>
                <button type="button" className="btn btn-ghost btn-xs btn-circle text-red-600" title={L("গ্রুপ থেকে সরান", "Remove from group")} aria-label={L("গ্রুপ থেকে সরান", "Remove from group")}
                  onClick={() => window.confirm(L("এই সদস্যকে সরাবেন?", "Remove this member?")) && act("chat_group_remove_member", { _cid: cid, _user: m.user_id })}><FaUserMinus /></button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function GroupSettings({ conv, info, reload, L }) {
  const { supabase, user } = useNamaz();
  const cid = conv.conversation_id;
  const amAdmin = ["admin", "owner"].includes(info.my_role);
  const canEdit = amAdmin || !info.only_admins_edit;
  const [title, setTitle] = useState(info.title || "");
  const [desc, setDesc] = useState(info.description || "");
  const [code, setCode] = useState(info.invite_code || null);
  const fileRef = useRef(null);
  useEffect(() => { setTitle(info.title || ""); setDesc(info.description || ""); setCode(info.invite_code || null); }, [info]);
  const save = async (patch) => { try { await rpc(supabase, "chat_group_update", { _cid: cid, _patch: patch }); reload(); toast.success(L("সংরক্ষিত", "Saved")); } catch (e) { toast.error(e.message); } };
  const photo = async (e) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f || !f.type.startsWith("image/") || f.type === "image/svg+xml") return;
    if (f.size > 5 * 1048576) { toast.error(L("ছবি সর্বোচ্চ ৫ MB", "Photo max 5 MB")); return; }
    try { const path = await uploadMedia(supabase, cid, user.id, f, `group-${f.name}`); save({ avatar_path: path }); } catch (err) { toast.error(err.message); }
  };
  const invite = async (reset) => { try { setCode(await rpc(supabase, "chat_group_invite", { _cid: cid, _reset: reset })); } catch (e) { toast.error(e.message); } };
  const link = code ? `${window.location.origin}/messages/join/${code}` : null;
  return (
    <section className="space-y-3 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
      {canEdit ? (
        <>
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-sm btn-circle" onClick={() => fileRef.current?.click()} aria-label={L("গ্রুপের ছবি", "Group photo")}><FaCamera /></button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={photo} />
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} aria-label={L("গ্রুপের নাম", "Group name")}
              className="input input-bordered input-sm min-w-0 flex-1 bg-white dark:border-slate-600 dark:bg-slate-800" />
          </div>
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={1000} rows={2} placeholder={L("গ্রুপের বিবরণ", "Group description")}
            className="textarea textarea-bordered w-full bg-white text-sm dark:border-slate-600 dark:bg-slate-800" />
          {(title !== (info.title || "") || desc !== (info.description || "")) && (
            <button type="button" className="btn btn-sm w-full border-0 bg-emerald-600 text-white" onClick={() => save({ title, description: desc })}>{L("সংরক্ষণ", "Save")}</button>
          )}
        </>
      ) : info.description && <p className="whitespace-pre-wrap text-sm text-slate-600 dark:text-slate-300">{info.description}</p>}
      {amAdmin && (
        <>
          <label className="flex items-center justify-between gap-2 text-sm">{L("শুধু অ্যাডমিনরা মেসেজ পাঠাবেন", "Only admins can send messages")}
            <input type="checkbox" className="toggle toggle-success toggle-sm" checked={Boolean(info.only_admins_send)} onChange={(e) => save({ only_admins_send: e.target.checked })} /></label>
          <label className="flex items-center justify-between gap-2 text-sm">{L("শুধু অ্যাডমিনরা গ্রুপের তথ্য বদলাবেন", "Only admins can edit group info")}
            <input type="checkbox" className="toggle toggle-success toggle-sm" checked={Boolean(info.only_admins_edit)} onChange={(e) => save({ only_admins_edit: e.target.checked })} /></label>
          <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
            <p className="mb-1 flex items-center gap-2 text-sm font-medium"><FaLink /> {L("ইনভাইট লিংক", "Invite link")}</p>
            {link ? (
              <>
                <p className="break-all font-mono text-xs text-slate-600 dark:text-slate-300">{link}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" className="btn btn-xs gap-1" onClick={async () => { try { await navigator.clipboard.writeText(link); toast.success(L("কপি হয়েছে", "Copied")); } catch { toast(link); } }}><FaCopy /> {L("কপি", "Copy")}</button>
                  <button type="button" className="btn btn-xs btn-ghost text-red-600" onClick={() => window.confirm(L("পুরনো লিংক বন্ধ হয়ে যাবে। নতুন লিংক বানাবেন?", "The old link will stop working. Reset?")) && invite(true)}>{L("নতুন লিংক", "Reset link")}</button>
                </div>
              </>
            ) : <button type="button" className="btn btn-xs" onClick={() => invite(false)}>{L("লিংক তৈরি করুন", "Create link")}</button>}
          </div>
        </>
      )}
    </section>
  );
}

export default function ChatInfo({ conv, info, reload, onClose, L, lang }) {
  const { supabase } = useNamaz();
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const cid = conv.conversation_id;
  const isGroup = conv.kind === "group";
  const name = partnerName(conv, lang);

  useEffect(() => {
    if (isGroup) return;
    rpc(supabase, "chat_user_profile", { _user: conv.is_system ? null : conv.other_id }).then(setProfile).catch(() => {});
  }, [supabase, conv.other_id, conv.is_system, isGroup, conv.blocked]);

  const flag = async (f, on, ok) => { try { await rpc(supabase, "chat_set_member_flag", { _cid: cid, _flag: f, _on: on }); if (ok) toast.success(ok); reload(); } catch (e) { toast.error(e.message); } };
  const block = async (on) => {
    if (on && !window.confirm(L("ব্লক করলে তিনি আপনাকে মেসেজ বা কল করতে পারবেন না। ব্লক করবেন?", "They won't be able to message or call you. Block?"))) return;
    try { await rpc(supabase, "chat_set_block", { _user: conv.other_id, _blocked: on }); toast.success(on ? L("ব্লক করা হয়েছে", "Blocked") : L("আনব্লক করা হয়েছে", "Unblocked")); reload(); setProfile((p) => p && { ...p, blocked: on }); }
    catch (e) { toast.error(e.message); }
  };
  const contact = async (on) => {
    try { await rpc(supabase, "chat_set_contact", { _user: conv.other_id, _add: on }); setProfile((p) => p && { ...p, is_contact: on }); reload(); toast.success(on ? L("কন্টাক্টে যোগ হয়েছে", "Added to contacts") : L("কন্টাক্ট থেকে সরানো হয়েছে", "Removed from contacts")); }
    catch (e) { toast.error(e.message); }
  };
  const report = async () => {
    const reason = window.prompt(L("রিপোর্টের কারণ লিখুন (যেমন স্প্যাম, হয়রানি)", "Reason for the report (e.g. spam, harassment)"));
    if (!reason) return;
    try { await rpc(supabase, "chat_report", { _user: conv.other_id || null, _cid: cid, _mid: null, _reason: /spam|স্প্যাম/i.test(reason) ? "spam" : "other", _details: reason }); toast.success(L("রিপোর্ট পাঠানো হয়েছে", "Reported")); }
    catch (e) { toast.error(e.message); }
  };
  const leave = async () => {
    if (!window.confirm(L("গ্রুপ ছেড়ে যাবেন?", "Leave this group?"))) return;
    try { await rpc(supabase, "chat_group_leave", { _cid: cid }); reload(); navigate("/messages"); } catch (e) { toast.error(e.message); }
  };

  const seen = profile?.online ? L("অনলাইন", "online") : profile?.last_seen_at ? lastSeenText(profile.last_seen_at, lang) : null;
  return (
    <aside className="absolute inset-0 z-20 flex flex-col overflow-y-auto border-s border-slate-200 bg-white lg:static lg:w-[340px] dark:border-slate-700 dark:bg-slate-900" aria-label={L("চ্যাটের তথ্য", "Chat info")}>
      <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2.5 dark:border-slate-700">
        <button type="button" className="btn btn-ghost btn-sm btn-circle" onClick={onClose} aria-label={L("বন্ধ", "Close")}><FaTimes /></button>
        <p className="font-semibold">{isGroup ? L("গ্রুপের তথ্য", "Group info") : L("প্রোফাইল", "Profile")}</p>
      </div>
      <div className="flex flex-col items-center px-4 py-5 text-center">
        <Avatar name={name} path={isGroup ? info?.avatar_path : conv.avatar} size="h-24 w-24 text-2xl" verified={conv.is_system} />
        <h3 className="mt-3 text-xl font-bold">{name}</h3>
        {!isGroup && <p className="mt-0.5 font-mono text-sm tracking-wider text-slate-600 dark:text-slate-300">{prettyId(conv.other_member_id || profile?.member_id)}</p>}
        {profile?.username && <p className="text-sm text-slate-500">@{profile.username}</p>}
        {seen && <p className="text-xs text-emerald-600">{seen}</p>}
        {profile?.about && <p className="mt-2 max-w-xs text-sm text-slate-600 dark:text-slate-300">{profile.about}</p>}
        {isGroup && info && <p className="text-sm text-slate-500">{L(`গ্রুপ · ${num(info.members.length, lang)} জন সদস্য`, `Group · ${info.members.length} members`)}</p>}
        {profile?.common_groups > 0 && <p className="mt-1 text-xs text-slate-500">{L(`${num(profile.common_groups, lang)}টি কমন গ্রুপ`, `${profile.common_groups} groups in common`)}</p>}
      </div>
      {isGroup && info && <GroupSettings conv={conv} info={info} reload={reload} L={L} />}
      {isGroup && info && <GroupMembers conv={conv} info={info} reload={reload} L={L} lang={lang} />}
      <section className="border-t border-slate-100 py-1 dark:border-slate-800">
        {!isGroup && !conv.is_system && profile && (
          <Row icon={<FaUserPlus />} onClick={() => contact(!profile.is_contact)}>{profile.is_contact ? L("কন্টাক্ট থেকে সরান", "Remove from contacts") : L("কন্টাক্টে যোগ করুন", "Add to contacts")}</Row>
        )}
        <Row icon={<FaBellSlash />} onClick={() => flag("mute", !conv.muted, conv.muted ? L("নোটিফিকেশন চালু", "Unmuted") : L("মিউট করা হয়েছে", "Muted"))}>
          {conv.muted ? L("নোটিফিকেশন চালু করুন", "Unmute notifications") : L("নোটিফিকেশন মিউট করুন", "Mute notifications")}</Row>
        <Row icon={<FaEraser />} onClick={() => window.confirm(L("এই চ্যাটের সব মেসেজ আপনার কাছ থেকে মুছে যাবে। নিশ্চিত?", "Clear all messages for you?")) && flag("clear", true, L("চ্যাট খালি করা হয়েছে", "Chat cleared"))}>
          {L("চ্যাট খালি করুন", "Clear chat")}</Row>
        {!isGroup && !conv.is_system && (
          <Row icon={<FaBan />} danger onClick={() => block(!conv.blocked)}>{conv.blocked ? L("আনব্লক করুন", "Unblock") : L("ব্লক করুন", "Block")}</Row>
        )}
        {!conv.is_system && <Row icon={<FaFlag />} danger onClick={report}>{L("রিপোর্ট করুন", "Report")}</Row>}
        {isGroup && <Row icon={<FaSignOutAlt />} danger onClick={leave}>{L("গ্রুপ ছেড়ে দিন", "Leave group")}</Row>}
      </section>
    </aside>
  );
}
