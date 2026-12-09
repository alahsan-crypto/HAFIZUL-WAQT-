/* eslint-disable react/prop-types */
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaBan, FaCommentDots, FaTrash, FaUserPlus } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { rpc } from "../api";
import { lastSeenText, prettyId } from "../lib";
import Avatar from "./Avatar";
import PeopleResults from "./PeopleResults";

export default function ContactsTab({ onOpen, L, lang }) {
  const { supabase } = useNamaz();
  const [rows, setRows] = useState(null);
  const [blocked, setBlocked] = useState([]);
  const [q, setQ] = useState("");
  const load = useCallback(async () => {
    try { setRows(await rpc(supabase, "chat_contacts_list") || []); setBlocked(await rpc(supabase, "chat_blocked_list") || []); }
    catch (e) { setRows([]); toast.error(e.message); }
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  const add = async (r) => {
    if (!r.user_id) { toast(L("HAFIZUL WAQT অফিসিয়াল অ্যাকাউন্ট সব সময় চ্যাটে থাকে।", "The official account is always in your chats.")); return; }
    try { await rpc(supabase, "chat_set_contact", { _user: r.user_id, _add: true }); setQ(""); load(); toast.success(L("কন্টাক্টে যোগ হয়েছে", "Contact added")); }
    catch (e) { toast.error(e.message); }
  };
  const remove = async (c) => {
    if (!window.confirm(L("কন্টাক্ট থেকে সরাবেন?", "Remove contact?"))) return;
    try { await rpc(supabase, "chat_set_contact", { _user: c.user_id, _add: false }); load(); } catch (e) { toast.error(e.message); }
  };
  const rename = async (c) => {
    const nickname = window.prompt(L("কন্টাক্টের নাম (শুধু আপনি দেখবেন)", "Contact name (only you see it)"), c.nickname || c.full_name || "");
    if (nickname == null) return;
    try { await rpc(supabase, "chat_set_contact", { _user: c.user_id, _add: true, _nickname: nickname }); load(); } catch (e) { toast.error(e.message); }
  };
  const open = async (uid) => { try { onOpen(await rpc(supabase, "chat_open_user", { _user: uid })); } catch (e) { toast.error(e.message); } };
  const unblock = async (b) => { try { await rpc(supabase, "chat_set_block", { _user: b.user_id, _blocked: false }); load(); } catch (e) { toast.error(e.message); } };

  return (
    <div>
      <div className="sticky top-0 z-10 bg-white px-3 py-2 dark:bg-slate-900">
        <label className="flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 dark:bg-slate-800">
          <FaUserPlus className="text-emerald-600" />
          <span className="sr-only">{L("কন্টাক্ট যোগ করুন", "Add contact")}</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("আইডি দিয়ে কন্টাক্ট যোগ করুন (09…)", "Add a contact by ID (09…)")} className="w-full bg-transparent text-sm outline-none" autoComplete="off" />
        </label>
      </div>
      <PeopleResults q={q} onPick={add} L={L} pickLabel={L("যোগ", "Add")} />
      {!rows && <div className="py-10 text-center"><span className="loading loading-dots loading-md text-emerald-600" /></div>}
      {rows && !rows.length && <p className="px-6 py-8 text-center text-sm text-slate-500">{L("এখনো কোনো কন্টাক্ট নেই। কারো আইডি লিখে যোগ করুন।", "No contacts yet. Type someone's ID to add them.")}</p>}
      <ul>
        {(rows || []).map((c) => (
          <li key={c.user_id} className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-start" onClick={() => open(c.user_id)}>
              <Avatar name={c.nickname || c.full_name} path={c.avatar_url} online={c.last_seen_at && Date.now() - new Date(c.last_seen_at) < 75000} />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{c.nickname || c.full_name || c.member_id}</span>
                <span className="block truncate text-xs text-slate-500"><span className="font-mono">{prettyId(c.member_id)}</span>{c.about ? ` · ${c.about}` : c.last_seen_at ? ` · ${lastSeenText(c.last_seen_at, lang)}` : ""}</span>
              </span>
            </button>
            <button type="button" className="btn btn-ghost btn-xs btn-circle" onClick={() => open(c.user_id)} aria-label={L("মেসেজ", "Message")}><FaCommentDots /></button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => rename(c)}>{L("নাম", "Name")}</button>
            <button type="button" className="btn btn-ghost btn-xs btn-circle text-red-600" onClick={() => remove(c)} aria-label={L("সরান", "Remove")}><FaTrash /></button>
          </li>
        ))}
      </ul>
      {blocked.length > 0 && (
        <section className="mt-2 border-t border-slate-100 pt-2 dark:border-slate-800">
          <p className="px-4 py-1 text-xs font-semibold uppercase text-slate-500">{L("ব্লক করা", "Blocked")}</p>
          {blocked.map((b) => (
            <div key={b.user_id} className="flex items-center gap-3 px-4 py-2">
              <FaBan className="text-red-500" /><span className="min-w-0 flex-1 truncate text-sm">{b.full_name || b.member_id} <span className="font-mono text-xs text-slate-500">{prettyId(b.member_id)}</span></span>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => unblock(b)}>{L("আনব্লক", "Unblock")}</button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
