/* eslint-disable react/prop-types */
import { useEffect, useMemo, useRef, useState } from "react";
import { FaCompress, FaExpand, FaMicrophone, FaMicrophoneSlash, FaPhoneSlash, FaSyncAlt, FaVideo, FaVideoSlash } from "react-icons/fa";
import Avatar from "../components/Avatar";
import { formatDuration } from "../lib";

function Media({ stream, muted = false, mirror = false, className = "" }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream || null; }, [stream]);
  const hasVideo = stream?.getVideoTracks().some((t) => t.enabled && t.readyState === "live");
  return <video ref={ref} autoPlay playsInline muted={muted} className={`${className} ${mirror ? "scale-x-[-1]" : ""} ${hasVideo ? "" : "opacity-0"}`} />;
}

/** The call in progress: video tiles (or avatars for voice), timer and controls. */
export default function CallScreen({ active, local, peers, members, me, muted, cameraOff, turn, onMute, onCamera, onSwitch, onHangup, L, supabase }) {
  const [names, setNames] = useState({});
  const [now, setNow] = useState(Date.now());
  const [small, setSmall] = useState(false);
  const video = active.kind === "video";
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const cid = active.call.conversation_id;
    supabase.rpc("chat_conversation_info", { _cid: cid }).then(({ data }) => {
      const map = {};
      for (const m of data?.members || []) map[m.user_id] = m;
      setNames(map);
    });
  }, [supabase, active.call.conversation_id]);

  const joined = members.filter((m) => m.user_id !== me && m.status === "joined");
  const ringing = members.filter((m) => m.user_id !== me && m.status === "ringing");
  const connected = [...peers.values()].some((p) => p.state === "connected");
  const startedAt = useMemo(() => {
    const t = joined.map((m) => new Date(m.joined_at).getTime()).filter(Boolean);
    return t.length ? Math.max(Math.min(...t), new Date(active.call.started_at).getTime()) : null;
  }, [joined, active.call.started_at]);
  const status = !joined.length
    ? (active.outgoing ? (ringing.length ? L("রিং হচ্ছে…", "Ringing…") : L("কল করা হচ্ছে…", "Calling…")) : L("সংযোগ হচ্ছে…", "Connecting…"))
    : connected ? formatDuration((now - startedAt) / 1000, L("bn", "en"))
    : [...peers.values()].some((p) => p.state === "reconnecting") ? L("আবার সংযোগ হচ্ছে…", "Reconnecting…") : L("সংযোগ হচ্ছে…", "Connecting…");
  const failed = [...peers.values()].some((p) => p.state === "failed");
  const title = active.info?.title || (joined[0] && names[joined[0].user_id]?.full_name) || L("কল", "Call");
  const tiles = joined.map((m) => ({ id: m.user_id, stream: peers.get(m.user_id)?.stream, member: names[m.user_id], state: m }));

  if (small) {
    return (
      <div className="fixed bottom-4 end-4 z-[999] flex items-center gap-3 rounded-2xl bg-emerald-900 p-3 text-white shadow-2xl">
        {tiles.map((t) => <Media key={t.id} stream={t.stream} className="hidden" />)}
        <button type="button" onClick={() => setSmall(false)} className="flex items-center gap-2" aria-label={L("কল বড় করুন", "Expand call")}>
          <FaExpand /><span className="max-w-[10rem] truncate text-sm font-semibold">{title}</span><span className="text-xs text-emerald-200">{status}</span>
        </button>
        <button type="button" onClick={onHangup} className="btn btn-circle btn-sm border-0 bg-red-600 text-white" aria-label={L("কল শেষ", "End call")}><FaPhoneSlash /></button>
      </div>
    );
  }

  const cols = tiles.length <= 1 ? "grid-cols-1" : tiles.length <= 4 ? "grid-cols-2" : "grid-cols-3";
  return (
    <div className="fixed inset-0 z-[999] flex flex-col bg-slate-950 text-white" role="dialog" aria-modal="true" aria-label={L("কল চলছে", "Call in progress")}>
      <header className="flex items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] uppercase tracking-widest text-emerald-300">Al Ahsan Messenger · {video ? L("ভিডিও কল", "Video call") : L("ভয়েস কল", "Voice call")}</p>
          <h2 className="truncate text-xl font-bold">{title}</h2>
          <p className="text-sm text-slate-300" aria-live="polite">{status}{tiles.length > 1 ? ` · ${tiles.length + 1} ${L("জন", "people")}` : ""}</p>
        </div>
        <button type="button" className="btn btn-ghost btn-circle text-white" onClick={() => setSmall(true)} aria-label={L("ছোট করুন", "Minimise")}><FaCompress /></button>
      </header>
      {failed && !turn && (
        <p className="mx-4 rounded-xl bg-amber-500/20 p-2 text-center text-xs text-amber-100">
          {L("সংযোগ হচ্ছে না: দুই ফোনের নেটওয়ার্ক সরাসরি যুক্ত হতে পারছে না। Wi-Fi ব্যবহার করুন; অ্যাডমিনকে TURN সার্ভার চালু করতে বলুন।",
            "Can't connect: the two networks can't reach each other directly. Try Wi-Fi; ask the admin to set up a TURN server.")}
        </p>
      )}
      <main className={`grid flex-1 gap-2 overflow-hidden p-2 ${cols}`}>
        {tiles.length === 0 && (
          <div className="flex flex-col items-center justify-center">
            <Avatar name={title} path={active.info?.avatar} size="h-32 w-32 text-4xl" />
          </div>
        )}
        {tiles.map((t) => (
          <div key={t.id} className="relative flex items-center justify-center overflow-hidden rounded-2xl bg-slate-800">
            <div className="absolute inset-0 flex items-center justify-center"><Avatar name={t.member?.full_name} path={t.member?.avatar_url} size="h-24 w-24 text-3xl" /></div>
            <Media stream={t.stream} className="relative h-full w-full object-cover" />
            <span className="absolute bottom-2 start-2 flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-xs">
              {t.state.muted && <FaMicrophoneSlash />}{t.member?.full_name || t.member?.member_id || ""}
            </span>
          </div>
        ))}
      </main>
      {video && local && (
        <div className="pointer-events-none absolute end-4 top-24 h-40 w-28 overflow-hidden rounded-xl border border-white/20 bg-slate-800 shadow-xl sm:h-48 sm:w-36">
          <Media stream={local} muted mirror className="h-full w-full object-cover" />
          {cameraOff && <div className="absolute inset-0 flex items-center justify-center text-slate-400"><FaVideoSlash /></div>}
        </div>
      )}
      <footer className="flex items-center justify-center gap-4 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <button type="button" onClick={onMute} className={`btn btn-circle btn-lg border-0 ${muted ? "bg-white text-slate-900" : "bg-white/15 text-white"}`}
          aria-pressed={muted} aria-label={muted ? L("মাইক চালু", "Unmute") : L("মাইক বন্ধ", "Mute")}>{muted ? <FaMicrophoneSlash /> : <FaMicrophone />}</button>
        {video && (
          <>
            <button type="button" onClick={onCamera} className={`btn btn-circle btn-lg border-0 ${cameraOff ? "bg-white text-slate-900" : "bg-white/15 text-white"}`}
              aria-pressed={cameraOff} aria-label={cameraOff ? L("ক্যামেরা চালু", "Camera on") : L("ক্যামেরা বন্ধ", "Camera off")}>{cameraOff ? <FaVideoSlash /> : <FaVideo />}</button>
            <button type="button" onClick={onSwitch} className="btn btn-circle btn-lg border-0 bg-white/15 text-white" aria-label={L("ক্যামেরা বদলান", "Switch camera")}><FaSyncAlt /></button>
          </>
        )}
        <button type="button" onClick={onHangup} className="btn btn-circle btn-lg border-0 bg-red-600 text-white hover:bg-red-500" aria-label={L("কল শেষ", "End call")}><FaPhoneSlash /></button>
      </footer>
    </div>
  );
}
