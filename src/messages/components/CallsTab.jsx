/* eslint-disable react/prop-types */
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaArrowDown, FaArrowUp, FaPhoneAlt, FaUsers, FaVideo } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { useCalls } from "../calls/CallProvider";
import { rpc } from "../api";
import { callLabel, isMissedForMe, messageTime } from "../lib";
import Avatar from "./Avatar";

export default function CallsTab({ onOpen, lang, L }) {
  const { supabase, user } = useNamaz();
  const calls = useCalls();
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => rpc(supabase, "chat_call_history", { _limit: 100 }).then((r) => alive && setRows(r || [])).catch((e) => { if (alive) { setRows([]); toast.error(e.message); } });
    load();
    const ch = supabase.channel(`call-history-${user.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_call_participants", filter: `user_id=eq.${user.id}` }, load).subscribe();
    return () => { alive = false; supabase.removeChannel(ch); };
  }, [supabase, user.id]);

  if (!rows) return <div className="py-10 text-center"><span className="loading loading-dots loading-md text-emerald-600" /></div>;
  if (!rows.length) return <p className="px-6 py-10 text-center text-sm text-slate-500">{L("এখনো কোনো কল নেই। কোনো চ্যাট খুলে উপরের ফোন বা ভিডিও আইকনে চাপুন।", "No calls yet. Open a chat and tap the phone or video icon.")}</p>;
  return (
    <ul>
      {rows.map((c) => {
        const missed = isMissedForMe(c);
        const title = c.title || L("কল", "Call");
        return (
          <li key={c.call_id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-start" onClick={() => onOpen(c.conversation_id)}>
              <Avatar name={title} path={c.avatar} />
              <span className="min-w-0">
                <span className={`flex items-center gap-1 truncate font-semibold ${missed ? "text-red-600" : ""}`}>{title}{c.is_group && <FaUsers className="text-xs text-slate-400" />}</span>
                <span className="flex items-center gap-1 text-xs text-slate-500">
                  {c.outgoing ? <FaArrowUp className="text-emerald-600" /> : <FaArrowDown className={missed ? "text-red-600" : "text-emerald-600"} />}
                  {c.kind === "video" ? <FaVideo /> : <FaPhoneAlt />} {callLabel(c, lang)} · {messageTime(c.started_at, lang)}
                </span>
              </span>
            </button>
            <button type="button" className="btn btn-ghost btn-sm btn-circle text-emerald-700" onClick={() => calls.startCall(c.conversation_id, c.kind, { title, avatar: c.avatar })}
              aria-label={c.kind === "video" ? L("ভিডিও কল", "Video call") : L("ভয়েস কল", "Voice call")}>{c.kind === "video" ? <FaVideo /> : <FaPhoneAlt />}</button>
          </li>
        );
      })}
    </ul>
  );
}
