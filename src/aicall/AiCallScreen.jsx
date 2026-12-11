/* eslint-disable react/prop-types */
// HAFIZUL WAQT voice call screen (/call/ai/:id).
// Opened by the incoming-call watcher (portal open), by the call push (?answer=1 / ?decline=1),
// or from the official chat. Answer -> real two-way voice conversation with the AI (Gemini Live).
// /call/ai/new (headset button): the user calls HAFIZUL WAQT support at once; the assistant can act
// in the app (attendance, reminders, call back, reports, request to the team) through the server.
import { useCallback, useEffect, useRef, useState } from "react";
import { FaMicrophone, FaMicrophoneSlash, FaPhone, FaPhoneSlash, FaUserCircle } from "react-icons/fa";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useNamazOptional } from "../namaz/context/NamazContext";
import { startRingtone } from "../messages/calls/rtc";
import { voiceCall } from "./api";
import { LiveCall } from "./liveCall";

const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const bnDigits = (s) => String(s).replace(/[0-9]/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

export default function AiCallScreen() {
  const { id: routeId } = useParams();
  const direct = routeId === "new";
  const [id, setId] = useState(direct ? null : routeId);
  const idRef = useRef(id);
  idRef.current = id;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const ctx = useNamazOptional();
  const supabase = ctx?.supabase;
  const user = ctx?.user;
  const en = ctx?.lang === "en";
  const L = useCallback((bn, e) => (en ? e : bn), [en]);
  const [call, setCall] = useState(null);
  const [phase, setPhase] = useState("loading"); // loading | ringing | connecting | talking | reconnecting | saving | ended | over | error
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState([]);
  const [muted, setMuted] = useState(false);
  const [secs, setSecs] = useState(0);
  const [result, setResult] = useState(null);
  const live = useRef(null);
  const ring = useRef(null);
  const started = useRef(false);
  const warm = useRef(null); // LiveCall connected while ringing (prepare)
  const cancelled = useRef(false); // the user hung up while a headset call was still connecting

  const stopRing = () => { ring.current?.(); ring.current = null; };

  const load = useCallback(async () => {
    const r = await voiceCall(supabase, "status", { call_id: idRef.current });
    if (!r.ok) { setError(r.error || "not found"); setPhase("error"); return null; }
    setCall(r.call);
    return r.call;
  }, [supabase]);

  const finish = useCallback(async ({ reason, outcome, transcript: tr }) => {
    setPhase("saving");
    const r = await voiceCall(supabase, "finish", { call_id: idRef.current, reason, outcome, transcript: tr });
    setResult(r?.ok ? r.call : null);
    const fresh = await load();
    if (fresh) setResult(fresh);
    setPhase("ended");
  }, [supabase, load]);

  const makeLive = useCallback((session, maxSeconds) => new LiveCall({
    session, maxSeconds: maxSeconds || 120,
    onState: (st) => { if (st === "talking") setPhase("talking"); else if (st === "reconnecting") setPhase("reconnecting"); },
    onTranscript: (t) => setTranscript(t),
    onFinish: finish,
    onReconnect: async () => { const r = await voiceCall(supabase, "reconnect", { call_id: idRef.current }); return r.ok ? r.session : null; },
    onTool: async (name, args) => {
      const r = await voiceCall(supabase, "tool", { call_id: idRef.current, name, args });
      return r?.result ?? { ok: false, error: r?.error || "the server did not answer" };
    },
  }), [supabase, finish]);

  // While the phone rings: get the AI session ready, so it speaks ~1 s after "Answer".
  const prepare = useCallback(async () => {
    if (warm.current || started.current) return;
    const r = await voiceCall(supabase, "prepare", { call_id: id });
    if (!r.ok || started.current) return;
    const lc = makeLive(r.session, r.max_seconds);
    warm.current = lc;
    lc.prewarm().catch(() => { if (warm.current === lc) warm.current = null; });
  }, [supabase, id, makeLive]);

  const answer = useCallback(async () => {
    if (started.current) return;
    started.current = true;
    stopRing();
    setPhase("connecting");
    let lc = warm.current;
    const r = await voiceCall(supabase, "answer", { call_id: id, have_session: !!lc });
    if (!r.ok) { setError(r.error || L("কল ধরা যায়নি", "Could not answer")); setPhase("error"); warm.current?.dispose(); await load(); return; }
    if (!lc) lc = makeLive(r.session, r.max_seconds);
    live.current = lc;
    try {
      try {
        await lc.start();
      } catch (e) {
        if (e?.name === "NotAllowedError") throw e;
        // The warm/first session failed: one fresh session (the fallback voice model) for the same call.
        lc.dispose();
        const again = await voiceCall(supabase, "reconnect", { call_id: id, fallback: true });
        if (!again.ok) throw e;
        lc = makeLive(again.session, r.max_seconds);
        live.current = lc;
        await lc.start();
      }
    } catch (e) {
      lc.closed = true;
      for (const t of lc.stream?.getTracks() || []) t.stop();
      const msg = e?.name === "NotAllowedError" ? L("মাইক্রোফোনের অনুমতি দিন, তারপর আবার চেষ্টা করুন।", "Allow the microphone and try again.") : (e?.message || String(e));
      await voiceCall(supabase, "fail", { call_id: id, error: msg });
      setError(msg); setPhase("error");
    }
  }, [supabase, id, L, load, makeLive]);

  // Headset button: the user calls; the line connects (outgoing tone) and the assistant greets.
  const callNow = useCallback(async () => {
    if (started.current) return;
    started.current = true;
    setPhase("connecting");
    ring.current = startRingtone({ outgoing: true });
    // ?admin=1 (Intelligence Center): the server checks the admin role and adds the Central Engine tools.
    const r = await voiceCall(supabase, "assistant_start", params.get("admin") === "1" ? { admin: true } : {});
    if (!r.ok) { stopRing(); setError(r.error || L("কল করা যায়নি", "Could not call")); setPhase("error"); return; }
    if (cancelled.current) { await voiceCall(supabase, "finish", { call_id: r.call.id, reason: "user cancelled", transcript: [] }); return; }
    idRef.current = r.call.id;
    setId(r.call.id);
    setCall(r.call);
    window.history.replaceState(window.history.state, "", `/call/ai/${r.call.id}`);
    let lc = makeLive(r.session, r.max_seconds);
    live.current = lc;
    try {
      try {
        await lc.start();
      } catch (e) {
        if (e?.name === "NotAllowedError") throw e;
        lc.dispose();
        const again = await voiceCall(supabase, "reconnect", { call_id: r.call.id, fallback: true });
        if (!again.ok) throw e;
        lc = makeLive(again.session, r.max_seconds);
        live.current = lc;
        await lc.start();
      }
      stopRing();
      if (cancelled.current) lc.hangup("user cancelled");
    } catch (e) {
      stopRing();
      lc.closed = true;
      for (const t of lc.stream?.getTracks() || []) t.stop();
      const msg = e?.name === "NotAllowedError" ? L("মাইক্রোফোনের অনুমতি দিন, তারপর আবার চেষ্টা করুন।", "Allow the microphone and try again.") : (e?.message || String(e));
      await voiceCall(supabase, "fail", { call_id: r.call.id, error: msg });
      setError(msg); setPhase("error");
    }
  }, [supabase, L, makeLive, params]);

  const decline = useCallback(async () => {
    stopRing();
    warm.current?.dispose();
    await voiceCall(supabase, "decline", { call_id: id });
    await load();
    setPhase("over");
  }, [supabase, id, load]);

  // First load: ringing -> show Answer/Decline (or act on the notification button).
  useEffect(() => {
    if (!supabase || !user) return;
    if (direct) { callNow(); return () => { stopRing(); }; }
    if (!id) return;
    let alive = true;
    (async () => {
      const c = await load();
      if (!alive || !c) return;
      if (c.status === "ringing") {
        if (params.get("decline") === "1") { decline(); return; }
        if (params.get("answer") === "1") { answer(); return; }
        setPhase("ringing");
        ring.current = startRingtone();
        prepare();
      } else {
        setResult(c);
        setPhase("over");
      }
    })();
    return () => { alive = false; stopRing(); if (!started.current) warm.current?.dispose(); };
  }, [supabase, user, routeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ringing ends after 60 s (the server marks it missed).
  useEffect(() => {
    if (phase !== "ringing" || !call?.ring_expires_at) return;
    const left = new Date(call.ring_expires_at).getTime() - Date.now();
    const t = setTimeout(async () => { stopRing(); warm.current?.dispose(); await load(); setPhase("over"); }, Math.max(0, left) + 1500);
    return () => clearTimeout(t);
  }, [phase, call?.ring_expires_at, load]);

  useEffect(() => {
    if (phase !== "talking" && phase !== "reconnecting") return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  useEffect(() => () => { live.current?.hangup("page closed"); }, []);

  const statusText = {
    completed: L("কল শেষ হয়েছে", "Call finished"), declined: L("কলটি কেটে দেওয়া হয়েছে", "Call declined"),
    missed: L("মিসড কল", "Missed call"), cancelled: L("কলটি আর প্রয়োজন নেই", "Call no longer needed"),
    expired: L("সময় পেরিয়ে গেছে", "Call time has passed"), failed: L("কল সংযোগ করা যায়নি", "Call could not connect"),
    scheduled: L("কলটি এখনো আসেনি", "This call has not started yet"), answered: L("অন্য ডিভাইসে কথা চলছে", "Answered on another device"),
  };
  const shown = result || call;
  const taskLate = Math.round((Date.now() - new Date(shown?.planned_start || Date.now()).getTime()) / 60000);
  const taskMinutes = Math.max(1, Math.round((new Date(shown?.planned_start || Date.now()).getTime() - Date.now()) / 60000));

  if (!user) return <div className="p-10 text-center">{L("আগে লগইন করুন।", "Please sign in first.")}</div>;
  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur" role="dialog" aria-modal="true" aria-label={L("ভয়েস কল", "Voice call")}>
      <div className="flex max-h-full w-full max-w-sm flex-col rounded-3xl bg-gradient-to-b from-brand-800 to-brand-950 p-6 text-center text-white shadow-2xl">
        <p className="text-xs uppercase tracking-widest text-brand-200">{L("অফিসিয়াল সিস্টেম অ্যাকাউন্ট", "Official system account")}</p>
        <div className="mt-5 flex justify-center">
          <span className="relative flex h-24 w-24 items-center justify-center rounded-full bg-white/10 text-4xl">
            {(phase === "ringing" || phase === "talking") && <span className="absolute inset-0 animate-ping rounded-full bg-brand-400/30" />}
            <FaUserCircle />
          </span>
        </div>
        <h2 className="mt-4 text-2xl font-bold">HAFIZUL WAQT</h2>
        <p className="font-mono text-sm text-brand-200">09000000000</p>
        {shown?.title && <p className="mt-2 text-brand-50">{shown.title}</p>}

        {phase === "loading" && <p className="mt-6 text-brand-100">{L("কল আসছে…", "Incoming call…")}</p>}
        {phase === "ringing" && (
          <>
            <p className="mt-2 text-brand-100">{shown?.call_kind === "assistant"
              ? L("ভয়েস কল আসছে — আপনি আবার কল করতে বলেছিলেন", "Incoming call — the call back you asked for")
              : shown?.call_kind === "prayer"
              ? L(`ভয়েস কল আসছে — ${String(shown.minutes_before || 15).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d])} মিনিট পর নামাজের ওয়াক্ত`, `Incoming call — prayer time in ${shown.minutes_before || 15} minutes`)
              : taskLate > 0
                ? L(`কাজ শুরুর ${bnDigits(taskLate)} মিনিট পর খোঁজ নেওয়া হচ্ছে`, `Checking in ${taskLate} minutes after the task start`)
                : L(`ভয়েস কল আসছে — কাজ ${bnDigits(taskMinutes)} মিনিট পর শুরু`, `Incoming call — your task starts in ${taskMinutes} minutes`)}</p>
            <div className="mt-8 flex items-center justify-around">
              <button type="button" onClick={decline} className="flex flex-col items-center gap-2" aria-label={L("কেটে দিন", "Decline")}>
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-2xl shadow-lg hover:bg-red-500"><FaPhoneSlash /></span>
                <span className="text-sm">{L("কেটে দিন", "Decline")}</span>
              </button>
              <button type="button" onClick={answer} autoFocus className="flex flex-col items-center gap-2" aria-label={L("ধরুন", "Answer")}>
                <span className="flex h-16 w-16 animate-bounce items-center justify-center rounded-full bg-green-500 text-2xl shadow-lg hover:bg-green-400"><FaPhone /></span>
                <span className="text-sm">{L("ধরুন", "Answer")}</span>
              </button>
            </div>
          </>
        )}
        {phase === "connecting" && direct && !call?.answered_at && <p className="mt-6 text-brand-100">{L("কল হচ্ছে…", "Calling…")}</p>}
        {phase === "connecting" && direct && (
          <div className="mt-8 flex justify-center">
            <button type="button" onClick={() => { cancelled.current = true; stopRing(); if (live.current && live.current.answered) live.current.hangup("user cancelled"); else navigate(-1); }} className="flex flex-col items-center gap-2" aria-label={L("কল কেটে দিন", "Cancel call")}>
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-2xl shadow-lg hover:bg-red-500"><FaPhoneSlash /></span>
              <span className="text-sm">{L("কেটে দিন", "Cancel")}</span>
            </button>
          </div>
        )}
        {phase === "reconnecting" && <p className="mt-6 text-brand-100">{L("লাইন কেটে গেছে — আবার যুক্ত হচ্ছে…", "Line dropped — reconnecting…")}</p>}
        {phase === "talking" && (
          <>
            <p className="mt-2 font-mono text-brand-100">{fmt(secs)}</p>
            <div className="mt-4 max-h-48 overflow-y-auto rounded-xl bg-black/20 p-3 text-left text-sm" aria-live="polite">
              {transcript.length === 0 && <p className="text-brand-200">{L("সংযুক্ত — কথা শুনুন…", "Connected — listening…")}</p>}
              {transcript.slice(-8).map((t, i) => (
                <p key={i} className={t.role === "user" ? "text-right text-green-200" : "text-brand-50"}>{t.text}</p>
              ))}
            </div>
            <div className="mt-6 flex items-center justify-around">
              <button type="button" onClick={() => { const m = !muted; setMuted(m); live.current?.setMuted(m); }} className="flex flex-col items-center gap-2" aria-pressed={muted}>
                <span className={`flex h-14 w-14 items-center justify-center rounded-full text-xl ${muted ? "bg-white text-brand-900" : "bg-white/15"}`}>{muted ? <FaMicrophoneSlash /> : <FaMicrophone />}</span>
                <span className="text-xs">{muted ? L("মাইক বন্ধ", "Muted") : L("মাইক", "Mic")}</span>
              </button>
              <button type="button" onClick={() => live.current?.hangup("user ended")} className="flex flex-col items-center gap-2" aria-label={L("কল শেষ করুন", "End call")}>
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-2xl shadow-lg hover:bg-red-500"><FaPhoneSlash /></span>
                <span className="text-sm">{L("শেষ করুন", "End")}</span>
              </button>
            </div>
          </>
        )}
        {phase === "saving" && <p className="mt-6 text-brand-100">{L("কথোপকথন সংরক্ষণ হচ্ছে…", "Saving the conversation…")}</p>}
        {(phase === "ended" || phase === "over" || phase === "error") && (
          <>
            <p className="mt-4 font-semibold">{phase === "error" ? L("সমস্যা হয়েছে", "Something went wrong") : statusText[shown?.status] || L("কল শেষ", "Call ended")}</p>
            {error && <p className="mt-2 text-sm text-red-200">{error}</p>}
            {shown?.summary && <p className="mt-3 rounded-xl bg-black/20 p-3 text-left text-sm">{shown.summary}</p>}
            <div className="mt-6 flex justify-center gap-3">
              <Link to="/messages" className="rounded-full bg-white/15 px-4 py-2 text-sm hover:bg-white/25">{L("HAFIZUL WAQT চ্যাট", "HAFIZUL WAQT chat")}</Link>
              <button type="button" onClick={() => navigate("/routine")} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-900">{L("ঠিক আছে", "OK")}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
