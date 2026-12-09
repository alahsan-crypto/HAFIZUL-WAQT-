/* eslint-disable react/prop-types */
import { useState } from "react";
import toast from "react-hot-toast";
import { FaTimes } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { rpc } from "../api";
import PeopleResults from "./PeopleResults";
import Avatar from "./Avatar";

/** Pick people (search by ID/name) — used for new groups and "add members". */
export function PeoplePicker({ picked, setPicked, L, exclude = [] }) {
  const [q, setQ] = useState("");
  const add = (r) => {
    if (!r.user_id || exclude.includes(r.user_id)) return;
    setPicked((list) => (list.some((x) => x.user_id === r.user_id) ? list : [...list, r]));
    setQ("");
  };
  return (
    <div className="space-y-2">
      {picked.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {picked.map((p) => (
            <span key={p.user_id} className="flex items-center gap-1 rounded-full bg-emerald-100 py-0.5 pe-2 ps-0.5 text-xs text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100">
              <Avatar name={p.full_name} path={p.avatar_url} size="h-5 w-5 text-[8px]" />{p.full_name || p.member_id}
              <button type="button" onClick={() => setPicked((l) => l.filter((x) => x.user_id !== p.user_id))} aria-label={L("সরান", "Remove")}><FaTimes /></button>
            </span>
          ))}
        </div>
      )}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("আইডি, নাম বা @ইউজারনেম", "ID, name or @username")}
        className="input input-bordered input-sm w-full bg-white dark:border-slate-600 dark:bg-slate-800" autoComplete="off" />
      <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-100 dark:border-slate-800">
        <PeopleResults q={q} onPick={add} L={L} pickLabel={L("যোগ", "Add")} />
      </div>
    </div>
  );
}

export default function NewGroupDialog({ onClose, onCreated, L }) {
  const { supabase } = useNamaz();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const create = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      const cid = await rpc(supabase, "chat_create_group", { _title: title.trim(), _description: description.trim() || null, _members: picked.map((p) => p.user_id) });
      toast.success(L("গ্রুপ তৈরি হয়েছে", "Group created"));
      onCreated(cid);
    } catch (err) { toast.error(err.message); }
    setBusy(false);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={L("নতুন গ্রুপ", "New group")}>
      <form onSubmit={create} className="w-full max-w-md space-y-3 rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-3xl dark:bg-slate-900">
        <div className="flex items-center"><h2 className="flex-1 text-lg font-bold">{L("নতুন গ্রুপ", "New group")}</h2>
          <button type="button" className="btn btn-ghost btn-sm btn-circle" onClick={onClose} aria-label={L("বন্ধ", "Close")}><FaTimes /></button></div>
        <label className="block text-sm font-medium">{L("গ্রুপের নাম", "Group name")}
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} required autoFocus
            className="input input-bordered mt-1 w-full bg-white dark:border-slate-600 dark:bg-slate-800" /></label>
        <label className="block text-sm font-medium">{L("বিবরণ (ঐচ্ছিক)", "Description (optional)")}
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2}
            className="textarea textarea-bordered mt-1 w-full bg-white dark:border-slate-600 dark:bg-slate-800" /></label>
        <div><p className="mb-1 text-sm font-medium">{L("সদস্য যোগ করুন", "Add members")}</p><PeoplePicker picked={picked} setPicked={setPicked} L={L} /></div>
        <p className="text-xs text-slate-500">{L("যাঁরা শুধু কন্টাক্টদের গ্রুপে যোগ করতে দেন, তাঁরা আপনাকে কন্টাক্টে না রাখলে যোগ হবেন না; তাঁদের ইনভাইট লিংক পাঠান।",
          "People who only allow contacts to add them are skipped unless they saved you; send them the invite link.")}</p>
        <button type="submit" className="btn w-full border-0 bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy || !title.trim()}>
          {busy ? <span className="loading loading-spinner loading-sm" /> : L("গ্রুপ তৈরি করুন", "Create group")}
        </button>
      </form>
    </div>
  );
}
