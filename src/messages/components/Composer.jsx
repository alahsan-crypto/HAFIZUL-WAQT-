/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { FaCamera, FaMicrophone, FaPaperclip, FaPaperPlane, FaPen, FaReply, FaTimes, FaTrash } from "react-icons/fa";
import { formatDuration, pickAudioMime } from "../lib";

/**
 * Message box: text (Enter sends), attach photos/videos/files, camera, voice message
 * (tap the mic to record, tap send), reply/edit bar. Calls back with what to send.
 */
export default function Composer({ disabled, disabledText, reply, editing, onCancel, onSendText, onSendFiles, onSendVoice, onTyping, L, lang }) {
  const [text, setText] = useState("");
  const [rec, setRec] = useState(null);       // { recorder, start, chunks, stream }
  const [secs, setSecs] = useState(0);
  const fileRef = useRef(null);
  const camRef = useRef(null);
  const taRef = useRef(null);
  const lastTyping = useRef(0);

  useEffect(() => { if (editing) { setText(editing.body || ""); taRef.current?.focus(); } }, [editing]);
  useEffect(() => { if (reply) taRef.current?.focus(); }, [reply]);
  useEffect(() => {
    if (!rec) return undefined;
    const t = setInterval(() => setSecs(Math.round((Date.now() - rec.start) / 1000)), 250);
    return () => clearInterval(t);
  }, [rec]);
  useEffect(() => () => rec?.stream.getTracks().forEach((t) => t.stop()), [rec]);

  const submit = (e) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    onSendText(body);
    setText("");
    taRef.current?.focus();
  };
  const change = (v) => {
    setText(v);
    if (Date.now() - lastTyping.current > 2500 && v) { lastTyping.current = Date.now(); onTyping?.(); }
  };
  const pickFiles = (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    if (files.length) onSendFiles(files, text.trim());
    if (files.length) setText("");
  };

  const startRec = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast.error(L("এই ব্রাউজারে ভয়েস রেকর্ড করা যায় না", "Voice recording is not supported in this browser")); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = pickAudioMime();
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
      const chunks = [];
      recorder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      recorder.start(250);
      setSecs(0);
      setRec({ recorder, start: Date.now(), chunks, stream });
    } catch (err) {
      toast.error(err?.name === "NotAllowedError" ? L("মাইক্রোফোনের অনুমতি দিন (ঠিকানা বারের লক আইকন)", "Allow the microphone (lock icon in the address bar)") : L("মাইক্রোফোন পাওয়া যায়নি", "No microphone found"));
    }
  };
  const stopRec = (send) => {
    if (!rec) return;
    const { recorder, chunks, stream, start } = rec;
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const duration = (Date.now() - start) / 1000;
      if (send && duration >= 1) {
        const type = (recorder.mimeType || "audio/webm").split(";")[0];
        onSendVoice(new Blob(chunks, { type }), duration);
      } else if (send) toast(L("ভয়েস মেসেজ খুব ছোট", "Voice message too short"));
    };
    recorder.stop();
    setRec(null);
  };

  if (disabled) {
    return <p className="border-t border-slate-200 bg-slate-50 p-3 text-center text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">{disabledText}</p>;
  }
  return (
    <div className="border-t border-slate-200 bg-slate-50 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 dark:border-slate-700 dark:bg-slate-900">
      {(reply || editing) && (
        <div className="mb-1.5 flex items-center gap-2 rounded-xl border-s-4 border-emerald-500 bg-white px-3 py-1.5 text-sm dark:bg-slate-800">
          {editing ? <FaPen className="text-emerald-600" /> : <FaReply className="text-emerald-600" />}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{editing ? L("মেসেজ এডিট করছেন", "Editing message") : `${L("উত্তর দিচ্ছেন", "Replying to")} ${reply.senderName || ""}`}</p>
            <p className="truncate text-xs text-slate-500">{(editing || reply).preview}</p>
          </div>
          <button type="button" className="btn btn-ghost btn-xs btn-circle" onClick={() => { onCancel(); if (editing) setText(""); }} aria-label={L("বাতিল", "Cancel")}><FaTimes /></button>
        </div>
      )}
      {rec ? (
        <div className="flex items-center gap-2 py-1">
          <button type="button" className="btn btn-ghost btn-circle text-red-600" onClick={() => stopRec(false)} aria-label={L("বাতিল", "Discard")}><FaTrash /></button>
          <span className="flex flex-1 items-center gap-2 text-sm"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
            {L("রেকর্ড হচ্ছে", "Recording")} {formatDuration(secs, lang)}</span>
          <button type="button" className="btn btn-circle border-0 bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => stopRec(true)} aria-label={L("ভয়েস মেসেজ পাঠান", "Send voice message")}><FaPaperPlane /></button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex items-end gap-1.5">
          {!editing && (
            <>
              <button type="button" className="btn btn-ghost btn-circle btn-sm mb-1" onClick={() => fileRef.current?.click()} aria-label={L("ফাইল/ছবি পাঠান", "Attach file or photo")}><FaPaperclip /></button>
              <button type="button" className="btn btn-ghost btn-circle btn-sm mb-1" onClick={() => camRef.current?.click()} aria-label={L("ক্যামেরা", "Camera")}><FaCamera /></button>
              <input ref={fileRef} type="file" multiple className="hidden" onChange={pickFiles}
                accept="image/*,video/*,audio/*,application/pdf,application/zip,application/msword,application/vnd.openxmlformats-officedocument.*,application/vnd.ms-excel,application/vnd.ms-powerpoint,text/plain,text/csv" />
              <input ref={camRef} type="file" accept="image/*,video/*" capture="environment" className="hidden" onChange={pickFiles} />
            </>
          )}
          <label className="sr-only" htmlFor="chat-text">{L("মেসেজ লিখুন", "Write a message")}</label>
          <textarea id="chat-text" ref={taRef} rows={1} value={text} maxLength={4000} onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); submit(); } if (e.key === "Escape") onCancel(); }}
            placeholder={L("মেসেজ লিখুন…", "Type a message…")}
            className="max-h-36 min-h-[2.6rem] flex-1 resize-none rounded-3xl border border-slate-200 bg-white px-4 py-2 text-[15px] leading-snug outline-none focus:border-emerald-500 dark:border-slate-600 dark:bg-slate-800"
            style={{ height: `${Math.min(144, 42 + (text.split("\n").length - 1) * 20)}px` }} />
          {text.trim() || editing ? (
            <button type="submit" className="btn btn-circle mb-0.5 border-0 bg-emerald-600 text-white hover:bg-emerald-700" aria-label={editing ? L("সংরক্ষণ", "Save") : L("পাঠান", "Send")}><FaPaperPlane /></button>
          ) : (
            <button type="button" className="btn btn-circle mb-0.5 border-0 bg-emerald-600 text-white hover:bg-emerald-700" onClick={startRec} aria-label={L("ভয়েস মেসেজ রেকর্ড করুন", "Record voice message")}><FaMicrophone /></button>
          )}
        </form>
      )}
    </div>
  );
}
