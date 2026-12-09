/* eslint-disable react/prop-types */
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useNamaz } from "../../namaz/context/NamazContext";
import { rpc } from "../api";
import { looksLikeMemberId, normalizeMemberId, prettyId } from "../lib";
import Avatar from "./Avatar";

/** Search results for people: by ID (09…), name or @username. */
export default function PeopleResults({ q, onPick, L, pickLabel }) {
  const { supabase } = useNamaz();
  const [rows, setRows] = useState(null);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setRows(null); return undefined; }
    let alive = true;
    const h = setTimeout(async () => {
      const query = looksLikeMemberId(t) ? normalizeMemberId(t) : t;
      try { const r = await rpc(supabase, "chat_search_users", { _q: query, _limit: 20 }); if (alive) setRows(r || []); }
      catch (e) { if (alive) { setRows([]); toast.error(e.message); } }
    }, 300);
    return () => { alive = false; clearTimeout(h); };
  }, [q, supabase]);
  if (!rows) return null;
  return (
    <div className="border-b border-slate-100 pb-1 dark:border-slate-800">
      <p className="px-4 pb-1 pt-2 text-xs font-semibold uppercase text-emerald-700 dark:text-emerald-400">{L("মানুষ", "People")}</p>
      {!rows.length && <p className="px-4 py-2 text-sm text-slate-500">{L("কাউকে পাওয়া যায়নি। পুরো আইডি (যেমন 09000000001) লিখে দেখুন।", "Nobody found. Try the full ID (e.g. 09000000001).")}</p>}
      {rows.map((r) => (
        <button key={r.user_id || "system"} type="button" onClick={() => onPick(r)}
          className="flex w-full items-center gap-3 px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800">
          <Avatar name={r.full_name} path={r.avatar_url} verified={r.is_system} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{r.full_name || r.member_id}{r.is_contact && <span className="ms-2 text-[10px] font-normal text-emerald-600">{L("কন্টাক্ট", "contact")}</span>}</p>
            <p className="truncate font-mono text-xs text-slate-500">{prettyId(r.member_id)}{r.username ? ` · @${r.username}` : ""}</p>
          </div>
          <span className="text-xs font-semibold text-emerald-700">{pickLabel || L("মেসেজ", "Message")}</span>
        </button>
      ))}
    </div>
  );
}

