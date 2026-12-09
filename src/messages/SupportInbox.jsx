/* eslint-disable react/prop-types */
// Admin side of the HAFIZUL WAQT official account: user replies, reports and engine delivery health.
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Link } from "react-router-dom";
import { FaArrowLeft, FaCheck, FaFlag, FaHeadset, FaPaperPlane, FaRedo, FaServer } from "react-icons/fa";
import { useNamaz } from "../namaz/context/NamazContext";
import { pushNow, rpc } from "./api";
import { messageTime, num, prettyId, previewText } from "./lib";
import Avatar from "./components/Avatar";
import Bubble from "./components/Bubble";
import { useMessengerL } from "./useMessengerL";

function Conversation({ row, onBack, onChanged, L, lang }) {
  const { supabase } = useNamaz();
  const [msgs, setMsgs] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  const load = useCallback(async () => {
    try { setMsgs([...(await rpc(supabase, "chat_admin_messages", { _cid: row.conversation_id, _limit: 150 }) || [])].reverse()); }
    catch (e) { toast.error(e.message); setMsgs([]); }
  }, [supabase, row.conversation_id]);
  useEffect(() => {
    load();
    supabase.rpc("chat_admin_mark", { _cid: row.conversation_id }).then(onChanged);
    const ch = supabase.channel(`support-${row.conversation_id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages", filter: `conversation_id=eq.${row.conversation_id}` }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, row.conversation_id, load, onChanged]);
  useEffect(() => { end.current?.scrollIntoView(); }, [msgs]);
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try { await rpc(supabase, "chat_admin_reply", { _cid: row.conversation_id, _body: text.trim() }); setText(""); pushNow(supabase); load(); onChanged(); }
    catch (err) { toast.error(err.message); }
    setBusy(false);
  };
  const mark = async (status) => { try { await rpc(supabase, "chat_admin_mark", { _cid: row.conversation_id, _status: status }); onChanged(); toast.success(status === "closed" ? L("বন্ধ করা হয়েছে", "Closed") : L("খোলা হয়েছে", "Reopened")); } catch (err) { toast.error(err.message); } };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-slate-200 px-2 py-2 dark:border-slate-700">
        <button type="button" className="btn btn-ghost btn-sm btn-circle md:hidden" onClick={onBack} aria-label={L("ফিরে যান", "Back")}><FaArrowLeft /></button>
        <Avatar name={row.full_name} path={row.avatar_url} />
        <div className="min-w-0 flex-1"><p className="truncate font-semibold">{row.full_name || row.member_id}</p>
          <p className="truncate text-xs text-slate-500"><span className="font-mono">{prettyId(row.member_id)}</span>{row.email ? ` · ${row.email}` : ""}</p></div>
        {row.support_status === "open"
          ? <button type="button" className="btn btn-sm gap-1" onClick={() => mark("closed")}><FaCheck /> {L("সমাধান হয়েছে", "Resolve")}</button>
          : <button type="button" className="btn btn-sm" onClick={() => mark("open")}>{L("আবার খুলুন", "Reopen")}</button>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-[#efeae2] px-3 py-3 dark:bg-slate-950">
        {!msgs && <div className="py-10 text-center"><span className="loading loading-dots loading-md text-brand-600" /></div>}
        {(msgs || []).map((m) => (
          <div key={m.id}>
            {m.sender_kind === "admin" && m.admin_name && <p className="text-end text-[10px] text-slate-500">{m.admin_name}</p>}
            <Bubble m={{ ...m, reactions: [] }} mine={m.sender_kind !== "user"} me="__admin__" tick="sent" onMenu={() => {}} onReact={() => {}}
              onView={(v) => window.open(v.url, "_blank", "noopener")} onRetry={() => {}} onJump={() => {}} L={L} lang={lang} />
          </div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={send} className="flex items-end gap-2 border-t border-slate-200 p-2 dark:border-slate-700">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4000} placeholder={L("HAFIZUL WAQT হিসেবে উত্তর লিখুন…", "Reply as HAFIZUL WAQT…")}
          className="textarea textarea-bordered flex-1 bg-white dark:border-slate-600 dark:bg-slate-800" />
        <button type="submit" className="btn btn-circle border-0 bg-brand-600 text-white" disabled={busy || !text.trim()} aria-label={L("পাঠান", "Send")}><FaPaperPlane /></button>
      </form>
    </div>
  );
}

function Reports({ L, lang }) {
  const { supabase } = useNamaz();
  const [status, setStatus] = useState("open");
  const [rows, setRows] = useState(null);
  const load = useCallback(() => rpc(supabase, "chat_admin_reports", { _status: status, _limit: 200 }).then(setRows).catch((e) => { toast.error(e.message); setRows([]); }), [supabase, status]);
  useEffect(() => { load(); }, [load]);
  const resolve = async (id, s) => { try { await rpc(supabase, "chat_admin_resolve_report", { _id: id, _status: s }); load(); } catch (e) { toast.error(e.message); } };
  return (
    <div className="flex-1 overflow-y-auto p-4">
      <div className="mb-3 flex gap-2">{[["open", L("খোলা", "Open")], ["reviewed", L("দেখা হয়েছে", "Reviewed")], ["dismissed", L("বাতিল", "Dismissed")], ["all", L("সব", "All")]].map(([k, l]) => (
        <button key={k} type="button" onClick={() => setStatus(k)} className={`btn btn-xs ${status === k ? "border-0 bg-brand-600 text-white" : ""}`}>{l}</button>))}</div>
      {rows && !rows.length && <p className="text-sm text-slate-500">{L("কোনো রিপোর্ট নেই।", "No reports.")}</p>}
      <ul className="space-y-2">
        {(rows || []).map((r) => (
          <li key={r.id} className="rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
            <p><span className="badge badge-sm border-0 bg-red-100 text-red-700">{r.reason}</span> <span className="text-xs text-slate-500">{messageTime(r.created_at, lang)}</span></p>
            <p className="mt-1">{L("রিপোর্টকারী", "Reporter")}: {r.reporter_name} <span className="font-mono text-xs">{prettyId(r.reporter_member_id)}</span></p>
            {r.reported_member_id && <p>{L("যাঁর বিরুদ্ধে", "Reported")}: {r.reported_name} <span className="font-mono text-xs">{prettyId(r.reported_member_id)}</span></p>}
            {r.message_body && <p className="mt-1 rounded bg-slate-100 p-2 text-xs dark:bg-slate-800">“{r.message_body}”</p>}
            {r.details && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{r.details}</p>}
            {r.status === "open" && <div className="mt-2 flex gap-2">
              <button type="button" className="btn btn-xs" onClick={() => resolve(r.id, "reviewed")}>{L("ব্যবস্থা নেওয়া হয়েছে", "Mark reviewed")}</button>
              <button type="button" className="btn btn-xs btn-ghost" onClick={() => resolve(r.id, "dismissed")}>{L("বাতিল", "Dismiss")}</button></div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Delivery({ L, lang }) {
  const { supabase } = useNamaz();
  const [d, setD] = useState(null);
  const load = useCallback(() => rpc(supabase, "chat_admin_delivery").then(setD).catch((e) => toast.error(e.message)), [supabase]);
  useEffect(() => { load(); }, [load]);
  const retry = async () => { try { const n = await rpc(supabase, "chat_admin_retry_failed"); toast.success(L(`${num(n, lang)}টি আবার পাঠানো হচ্ছে`, `${n} queued again`)); load(); } catch (e) { toast.error(e.message); } };
  const mode = async (m) => { try { await rpc(supabase, "chat_admin_set_delivery", { _mode: m }); load(); } catch (e) { toast.error(e.message); } };
  if (!d) return <div className="flex-1 py-10 text-center"><span className="loading loading-dots loading-md text-brand-600" /></div>;
  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
      <p>{L("সব পোর্টাল নোটিফিকেশন (নামাজ, রুটিন, রিমাইন্ডার, ঘোষণা) Message পোর্টালের নোটিফিকেশন সেন্টারে জমা থাকে। নিচের সুইচ চালু করলে প্রতিটির একটি কপি ব্যবহারকারীর HAFIZUL WAQT অফিসিয়াল চ্যাটেও (০৯০০০০০০০০০) যায়; বন্ধ রাখলে একই নোটিফিকেশন দুই জায়গায় দেখা যায় না।", "Every portal notification (prayer, routine, reminders, notices) is kept in the Message portal Notification Center. Turning this on also copies each one into the user's official HAFIZUL WAQT chat (09000000000); keep it off to avoid seeing the same notification twice.")}</p>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-brand-50 p-3 dark:bg-slate-800"><p className="text-2xl font-bold">{num(d.last_24h?.delivered || 0, lang)}</p><p className="text-xs">{L("২৪ ঘণ্টায় পৌঁছেছে", "Delivered 24h")}</p></div>
        <div className="rounded-xl bg-amber-50 p-3 dark:bg-slate-800"><p className="text-2xl font-bold">{num(d.pending, lang)}</p><p className="text-xs">{L("অপেক্ষমাণ", "Pending")}</p></div>
        <div className="rounded-xl bg-red-50 p-3 dark:bg-slate-800"><p className="text-2xl font-bold">{num(d.failed, lang)}</p><p className="text-xs">{L("ব্যর্থ", "Failed")}</p></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span>{L("চ্যাটে কপি", "Copy to chat")}: <b>{d.mode === "off" ? L("বন্ধ", "Off") : L("চালু", "On")}</b></span>
        <button type="button" className="btn btn-xs" onClick={() => mode(d.mode === "off" ? "mirror" : "off")}>{d.mode === "off" ? L("চালু করুন", "Turn on") : L("বন্ধ করুন", "Turn off")}</button>
        {d.failed > 0 && <button type="button" className="btn btn-xs gap-1" onClick={retry}><FaRedo /> {L("ব্যর্থগুলো আবার পাঠান", "Retry failed")}</button>}
      </div>
      {d.recent_failures?.length > 0 && (
        <ul className="space-y-1">{d.recent_failures.map((f) => (
          <li key={f.id} className="rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700"><b>{f.title || f.source_kind}</b> · <span className="font-mono">{prettyId(f.member_id)}</span> · {L("চেষ্টা", "attempts")} {num(f.attempts, lang)}<br /><span className="text-red-600">{f.last_error}</span></li>))}</ul>
      )}
    </div>
  );
}

export default function SupportInbox() {
  const { supabase } = useNamaz();
  const { L, lang } = useMessengerL();
  const [tab, setTab] = useState("support");
  const [status, setStatus] = useState("open");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await rpc(supabase, "chat_admin_inbox", { _status: status, _search: q.trim() || null, _limit: 200 }) || []); }
    catch (e) { if (/forbidden|অনুমতি|42501/i.test(e.message)) setForbidden(true); else toast.error(e.message); setRows([]); }
  }, [supabase, status, q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => {
    const ch = supabase.channel("support-inbox").on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, load]);

  if (forbidden) return <div className="py-16 text-center"><p className="font-semibold">{L("শুধু অ্যাডমিনদের জন্য", "Admins only")}</p><Link to="/messages" className="btn btn-ghost btn-sm mt-2">{L("মেসেঞ্জারে ফিরুন", "Back to Messenger")}</Link></div>;
  const tabs = [["support", <FaHeadset key="i" />, L("সাপোর্ট", "Support")], ["reports", <FaFlag key="i" />, L("রিপোর্ট", "Reports")], ["delivery", <FaServer key="i" />, L("ডেলিভারি", "Delivery")]];
  return (
    <div className="h-full">
      <div className="flex h-full flex-col overflow-hidden bg-white shadow-sm md:rounded-3xl md:border sm:border-slate-200 dark:bg-slate-900">
        <header className="flex items-center gap-2 bg-gradient-to-r from-brand-700 to-brand-700 px-3 py-2.5 text-white">
          <Link to="/messages" className="btn btn-ghost btn-sm btn-circle text-white" aria-label={L("মেসেঞ্জার", "Messenger")}><FaArrowLeft /></Link>
          <h1 className="flex-1 font-bold">{L("HAFIZUL WAQT সাপোর্ট ইনবক্স", "HAFIZUL WAQT support inbox")}</h1>
          {tabs.map(([k, icon, label]) => (
            <button key={k} type="button" onClick={() => setTab(k)} className={`btn btn-sm gap-1 border-0 ${tab === k ? "bg-white text-brand-800" : "btn-ghost text-white"}`}>{icon}<span className="hidden sm:inline">{label}</span></button>
          ))}
        </header>
        {tab === "reports" && <Reports L={L} lang={lang} />}
        {tab === "delivery" && <Delivery L={L} lang={lang} />}
        {tab === "support" && (
          <div className="flex min-h-0 flex-1">
            <aside className={`flex w-full flex-col border-e border-slate-200 md:w-[340px] dark:border-slate-700 ${open ? "hidden md:flex" : "flex"}`}>
              <div className="space-y-2 p-2">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("আইডি, নাম বা ইমেইল", "ID, name or email")} className="input input-bordered input-sm w-full bg-white dark:border-slate-600 dark:bg-slate-800" />
                <div className="flex gap-1">{[["open", L("খোলা", "Open")], ["closed", L("সমাধান হয়েছে", "Resolved")], ["all", L("সব", "All")]].map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setStatus(k)} className={`btn btn-xs ${status === k ? "border-0 bg-brand-600 text-white" : ""}`}>{l}</button>))}</div>
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto">
                {rows && !rows.length && <p className="p-6 text-center text-sm text-slate-500">{L("কোনো কথোপকথন নেই।", "No conversations.")}</p>}
                {(rows || []).map((r) => (
                  <li key={r.conversation_id}>
                    <button type="button" onClick={() => setOpen(r)} className={`flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800 ${open?.conversation_id === r.conversation_id ? "bg-brand-50 dark:bg-slate-800" : ""}`}>
                      <Avatar name={r.full_name} path={r.avatar_url} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2"><span className={`truncate ${r.unread > 0 ? "font-bold" : "font-semibold"}`}>{r.full_name || r.member_id}</span>
                          <span className="ms-auto shrink-0 text-[11px] text-slate-500">{messageTime(r.last_user_message_at, lang)}</span></span>
                        <span className="flex items-center gap-1"><span className="truncate text-sm text-slate-500">{r.last_message_preview || previewText("text", "", lang)}</span>
                          {r.unread > 0 && <span className="ms-auto rounded-full bg-brand-600 px-1.5 text-[11px] font-bold text-white">{num(r.unread, lang)}</span>}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </aside>
            <section className={`min-w-0 flex-1 ${open ? "flex" : "hidden md:flex"}`}>
              {open ? <Conversation key={open.conversation_id} row={open} onBack={() => setOpen(null)} onChanged={load} L={L} lang={lang} />
                : <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-slate-500">{L("বাঁ দিক থেকে একটি কথোপকথন খুলুন। আপনার উত্তর ব্যবহারকারী HAFIZUL WAQT অফিসিয়াল অ্যাকাউন্ট থেকে পাবেন।", "Open a conversation. Users receive your reply from the official HAFIZUL WAQT account.")}</div>}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
