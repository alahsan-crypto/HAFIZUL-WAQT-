/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from "react";
import { FaBan, FaCheck, FaCheckDouble, FaClock, FaDownload, FaExclamationCircle, FaFileAlt, FaPhoneAlt, FaReply, FaShare, FaSmile, FaVideo } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { mediaUrl } from "../api";
import { clockTime, formatBytes, formatDuration, groupReactions, linkify } from "../lib";

function useMedia(att) {
  const { supabase } = useNamaz();
  const [url, setUrl] = useState(att?.local || null);
  useEffect(() => {
    let alive = true;
    if (att?.local) { setUrl(att.local); return undefined; }
    if (att?.path) mediaUrl(supabase, att.path).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [att?.path, att?.local, supabase]);
  return url;
}

function Text({ body }) {
  if (!body) return null;
  return (
    <p className="whitespace-pre-wrap break-words text-[15px] leading-snug">
      {linkify(body).map((p, i) => p.t === "link"
        ? <a key={i} href={p.v} target="_blank" rel="noopener noreferrer nofollow" className="underline decoration-1 underline-offset-2">{p.v}</a>
        : <span key={i}>{p.v}</span>)}
    </p>
  );
}

function Attachment({ m, onView, L, lang }) {
  const att = m.attachment;
  const url = useMedia(att);
  if (!att) return null;
  if (m.kind === "image") {
    return (
      <button type="button" onClick={() => url && onView({ type: "image", url, name: att.name })} className="-mx-1 -mt-0.5 mb-1 block overflow-hidden rounded-xl"
        aria-label={L("ছবি বড় করে দেখুন", "View photo")}>
        {url ? <img src={url} alt={m.body || att.name || ""} loading="lazy" className="max-h-80 w-full min-w-[12rem] object-cover" />
          : <div className="h-48 w-56 animate-pulse bg-black/10" />}
      </button>
    );
  }
  if (m.kind === "video") {
    return url ? <video src={url} controls playsInline preload="metadata" className="-mx-1 -mt-0.5 mb-1 max-h-80 w-full min-w-[12rem] rounded-xl bg-black" />
      : <div className="mb-1 h-48 w-56 animate-pulse rounded-xl bg-black/10" />;
  }
  if (m.kind === "voice" || m.kind === "audio") {
    return (
      <div className="flex min-w-[14rem] items-center gap-2 py-1">
        {url ? <audio src={url} controls preload="metadata" className="h-10 w-full max-w-[16rem]" /> : <span className="loading loading-spinner loading-sm" />}
        {att.duration ? <span className="text-xs opacity-75">{formatDuration(att.duration, lang)}</span> : null}
      </div>
    );
  }
  return (
    <a href={url || undefined} target="_blank" rel="noopener noreferrer" download={att.name || true}
      className="mb-1 flex min-w-[14rem] items-center gap-3 rounded-xl bg-black/5 p-2 dark:bg-white/10">
      <FaFileAlt className="shrink-0 text-2xl opacity-80" />
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{att.name || L("ফাইল", "File")}</span>
        <span className="text-xs opacity-70">{formatBytes(att.size, lang)}</span></span>
      <FaDownload className="shrink-0 opacity-70" aria-label={L("ডাউনলোড", "Download")} />
    </a>
  );
}

function Tick({ state, L }) {
  if (state === "pending") return <FaClock aria-label={L("পাঠানো হচ্ছে", "Sending")} />;
  if (state === "failed") return <FaExclamationCircle className="text-red-500" aria-label={L("পাঠানো যায়নি", "Not sent")} />;
  if (state === "read") return <FaCheckDouble className="text-sky-400" aria-label={L("পড়েছেন", "Read")} />;
  if (state === "delivered") return <FaCheckDouble aria-label={L("পৌঁছেছে", "Delivered")} />;
  return <FaCheck aria-label={L("পাঠানো হয়েছে", "Sent")} />;
}

/** One message: text / media / voice / file / call record / official message, with menu. */
export default function Bubble({ m, mine, me, senderName, replyName, showSender, tick, onMenu, onReact, onView, onRetry, onJump, L, lang }) {
  const press = useRef(null);
  // Notices ("X added Y") sit in the middle.
  if (m.kind === "notice") {
    return <div className="my-1 text-center"><span className="rounded-lg bg-amber-50 px-3 py-1 text-xs text-amber-900 shadow-sm dark:bg-slate-800 dark:text-amber-200">{m.body}</span></div>;
  }
  if (m.kind === "call") {
    const video = m.meta?.call_kind === "video";
    const missed = ["missed", "declined"].includes(m.meta?.status);
    return (
      <div className={`my-1 flex ${mine ? "justify-end" : "justify-start"}`}>
        <div className={`flex items-center gap-2 rounded-2xl px-3 py-2 text-sm shadow-sm ${mine ? "bg-emerald-100 dark:bg-emerald-900" : "bg-white dark:bg-slate-800"}`}>
          <span className={`flex h-8 w-8 items-center justify-center rounded-full ${missed ? "bg-red-100 text-red-600" : "bg-emerald-200 text-emerald-800"}`}>{video ? <FaVideo /> : <FaPhoneAlt />}</span>
          <span>{m.body}</span><span className="text-[10px] opacity-60">{clockTime(m.created_at, lang)}</span>
        </div>
      </div>
    );
  }
  const official = m.sender_kind === "system" || m.sender_kind === "admin";
  const actions = Array.isArray(m.meta?.actions) ? m.meta.actions.filter((a) => a?.label && /^(https?:\/\/|\/)/.test(a.url || "")) : [];
  const link = m.meta?.link && /^\//.test(m.meta.link) ? m.meta.link : null;
  const reactions = groupReactions(m.reactions, me);
  const title = official && m.meta?.title ? String(m.meta.title) : null;
  const bodyText = title && String(m.body || "").startsWith(title) ? String(m.body).slice(title.length).trim() : m.body;

  return (
    <div className={`group my-0.5 flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`relative max-w-[85%] sm:max-w-[70%] ${reactions.length ? "mb-3" : ""}`}>
        <div onContextMenu={(e) => { e.preventDefault(); onMenu(m); }}
          onTouchStart={() => { press.current = setTimeout(() => onMenu(m), 500); }}
          onTouchEnd={() => clearTimeout(press.current)} onTouchMove={() => clearTimeout(press.current)}
          className={`rounded-2xl px-3 py-1.5 shadow-sm ${mine ? "rounded-tr-sm bg-emerald-100 text-slate-900 dark:bg-emerald-800 dark:text-white"
            : official ? "rounded-tl-sm border border-emerald-200 bg-white text-slate-900 dark:border-emerald-800 dark:bg-slate-800 dark:text-slate-100"
            : "rounded-tl-sm bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100"}`}>
          {showSender && !mine && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{senderName}</p>}
          {official && <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">HAFIZUL WAQT{m.sender_kind === "admin" ? ` · ${L("সাপোর্ট", "Support")}` : ""} ✓</p>}
          {m.forwarded && <p className="flex items-center gap-1 text-[11px] italic opacity-60"><FaShare /> {L("ফরোয়ার্ড করা", "Forwarded")}</p>}
          {m.reply && (
            <button type="button" onClick={() => onJump(m.reply.id)} className="mb-1 block w-full rounded-lg border-s-4 border-emerald-500 bg-black/5 px-2 py-1 text-start text-xs dark:bg-white/10">
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">{m.reply.sender_id === me ? L("আপনি", "You") : m.reply.sender_kind !== "user" ? "HAFIZUL WAQT" : replyName || L("উত্তর", "Reply")}</span>
              <span className="block truncate opacity-80">{m.reply.preview || L("মুছে ফেলা মেসেজ", "Deleted message")}</span>
            </button>
          )}
          {m.deleted_at ? (
            <p className="flex items-center gap-1 text-sm italic opacity-60"><FaBan /> {L("এই মেসেজটি মুছে ফেলা হয়েছে", "This message was deleted")}</p>
          ) : (
            <>
              <Attachment m={m} onView={onView} L={L} lang={lang} />
              {title && <p className="font-semibold">{title}</p>}
              <Text body={bodyText} />
              {(actions.length > 0 || link) && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {link && <a href={link} className="btn btn-xs border-0 bg-emerald-600 text-white hover:bg-emerald-700">{L("খুলুন", "Open")}</a>}
                  {actions.map((a, i) => (
                    <a key={i} href={a.url} target={a.url.startsWith("/") ? undefined : "_blank"} rel="noopener noreferrer"
                      className="btn btn-xs btn-outline border-emerald-600 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300">{a.label}</a>
                  ))}
                </div>
              )}
            </>
          )}
          <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-slate-500 dark:text-slate-300">
            {m.edited_at && !m.deleted_at && <span className="italic">{L("এডিট করা", "edited")}</span>}
            <span>{clockTime(m.created_at, lang)}</span>
            {mine && !m.deleted_at && <Tick state={tick} L={L} />}
          </div>
          {m.failed && (
            <button type="button" className="mt-1 text-xs font-semibold text-red-600 underline" onClick={() => onRetry(m)}>{L("আবার পাঠান", "Retry")}</button>
          )}
        </div>
        {reactions.length > 0 && (
          <div className={`absolute -bottom-3 ${mine ? "end-2" : "start-2"} flex gap-0.5 rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-xs shadow-sm dark:border-slate-700 dark:bg-slate-800`}>
            {reactions.map((r) => (
              <button key={r.emoji} type="button" onClick={() => onReact(m, r.mine ? "" : r.emoji)} className={r.mine ? "font-bold" : ""}
                aria-label={`${r.emoji} ${r.count}`}>{r.emoji}{r.count > 1 ? r.count : ""}</button>
            ))}
          </div>
        )}
        {!m.deleted_at && !m.pending && (
          <div className={`absolute top-1 ${mine ? "-start-16" : "-end-16"} hidden gap-1 group-hover:flex`}>
            <button type="button" className="btn btn-ghost btn-xs btn-circle bg-white/80 dark:bg-slate-800" onClick={() => onMenu(m, "react")} aria-label={L("রিঅ্যাক্ট", "React")}><FaSmile /></button>
            <button type="button" className="btn btn-ghost btn-xs btn-circle bg-white/80 dark:bg-slate-800" onClick={() => onMenu(m, "reply")} aria-label={L("উত্তর দিন", "Reply")}><FaReply /></button>
          </div>
        )}
      </div>
    </div>
  );
}
