/* eslint-disable react/prop-types, react-refresh/only-export-components */
// Al Ahsan Messenger calls for the whole site: rings on any page while the site is open
// (Realtime), and through Web Push when it is closed (the service worker opens
// /messages/call/<id>). One call at a time.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useNamazOptional } from "../../namaz/context/NamazContext";
import { iceServers, pushNow, rpc } from "../api";
import { CallMesh, getMedia, startRingtone } from "./rtc";
import CallScreen from "./CallScreen";
import IncomingCall from "./IncomingCall";

const CallCtx = createContext(null);
export const useCalls = () => useContext(CallCtx);

const RING_TIMEOUT_MS = 45000;

export function CallProvider({ children }) {
  const ctx = useNamazOptional();
  const supabase = ctx?.supabase;
  const user = ctx?.user;
  const en = ctx?.lang === "en";
  const L = useCallback((bn, e) => (en ? e : bn), [en]);

  const [incoming, setIncoming] = useState(null);      // call-history row of a ringing call
  const [active, setActive] = useState(null);          // { call, info, kind, outgoing }
  const [local, setLocal] = useState(null);
  const [peers, setPeers] = useState(new Map());
  const [members, setMembers] = useState([]);          // chat_call_participants of the active call
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [turn, setTurn] = useState(true);
  const mesh = useRef(null);
  const seen = useRef(new Set());
  const stopRing = useRef(null);
  const timeout = useRef(null);
  const facing = useRef("user");
  const activeRef = useRef(null);
  activeRef.current = active;

  const ring = (on, outgoing) => {
    stopRing.current?.(); stopRing.current = null;
    if (on) stopRing.current = startRingtone({ outgoing });
  };

  const sendSignal = useCallback(async (to, kind, payload) => {
    const callId = activeRef.current?.call?.id;
    if (!callId) return;
    const { error } = await supabase.rpc("chat_call_signal", { _call: callId, _to: to, _kind: kind, _payload: payload || {} });
    if (error && kind !== "ice") console.warn("signal", error.message);
  }, [supabase]);

  const cleanup = useCallback(() => {
    ring(false);
    clearTimeout(timeout.current);
    mesh.current?.close();
    mesh.current = null;
    seen.current = new Set();
    setLocal(null); setPeers(new Map()); setMembers([]); setActive(null);
    setMuted(false); setCameraOff(false);
  }, []);

  const loadMembers = useCallback(async (callId) => {
    const { data } = await supabase.from("chat_call_participants").select("user_id,status,muted,camera_off,joined_at").eq("call_id", callId);
    setMembers(data || []);
    return data || [];
  }, [supabase]);

  const processSignals = useCallback(async (rows) => {
    for (const s of rows.sort((a, b) => a.id - b.id)) {
      if (seen.current.has(s.id) || !mesh.current || s.call_id !== activeRef.current?.call?.id) continue;
      seen.current.add(s.id);
      try { await mesh.current.handle(s); } catch (e) { console.warn("rtc", e); }
    }
  }, []);

  /** Open mic/camera, connect to everyone already in the call. */
  const enterCall = useCallback(async (call, info, outgoing) => {
    let stream;
    try { stream = await getMedia(call.kind, facing.current); }
    catch (e) {
      toast.error(e.message === "blocked"
        ? L("মাইক্রোফোন/ক্যামেরার অনুমতি দিন: ঠিকানা বারের লক আইকন → Allow", "Allow microphone/camera from the lock icon in the address bar")
        : L("মাইক্রোফোন বা ক্যামেরা পাওয়া যায়নি", "No microphone or camera found"));
      throw e;
    }
    const ice = await iceServers(supabase);
    setTurn(Boolean(ice.turn));
    setLocal(stream);
    setActive({ call, info, kind: call.kind, outgoing });
    activeRef.current = { call, info, kind: call.kind, outgoing };
    mesh.current = new CallMesh({ me: user.id, iceServers: ice.iceServers, localStream: stream, sendSignal, onPeers: setPeers });
    // Signals that arrived before we were listening.
    const { data: early } = await supabase.from("chat_call_signals").select("*").eq("call_id", call.id).eq("to_user", user.id).order("id");
    await processSignals(early || []);
    const list = await loadMembers(call.id);
    if (!outgoing) {
      for (const m of list) if (m.user_id !== user.id && m.status === "joined") mesh.current.offer(m.user_id).catch((e) => console.warn(e));
    }
  }, [supabase, user, sendSignal, processSignals, loadMembers, L]);

  // ---------- public actions ----------
  const startCall = useCallback(async (conversationId, kind, info = {}) => {
    if (activeRef.current) { toast(L("একটি কল ইতিমধ্যে চলছে", "You are already in a call")); return; }
    try {
      const call = await rpc(supabase, "chat_call_start", { _cid: conversationId, _kind: kind });
      if (call.status === "failed") { toast.error(L("কল করার মতো কেউ নেই", "Nobody to call")); return; }
      // A new call comes back "ringing"; a call already going on in this chat comes back "active" (we joined it).
      const joinedExisting = call.status !== "ringing";
      await enterCall(call, { ...info, conversation_id: conversationId }, !joinedExisting);
      if (!joinedExisting) {
        pushNow(supabase);
        ring(true, true);
        timeout.current = setTimeout(async () => {
          const ms = await loadMembers(call.id);
          if (!ms.some((m) => m.user_id !== user.id && m.status === "joined")) {
            await supabase.rpc("chat_call_leave", { _call: call.id });
            toast(L("কেউ ধরেননি", "No answer"));
            cleanup();
          }
        }, RING_TIMEOUT_MS);
      }
    } catch (e) {
      if (!["blocked", "no-device", "no-media", "media"].includes(e.message)) toast.error(e.message);
      if (activeRef.current) cleanup();
    }
  }, [supabase, user, enterCall, loadMembers, cleanup, L]);

  const accept = useCallback(async (callId) => {
    const id = callId || incoming?.call_id;
    if (!id) return;
    if (activeRef.current?.call?.id === id) return;
    ring(false);
    const info = incoming && incoming.call_id === id ? incoming : null;
    setIncoming(null);
    try {
      const call = await rpc(supabase, "chat_call_join", { _call: id });
      if (!["active", "ringing"].includes(call.status)) { toast(L("কলটি শেষ হয়ে গেছে", "The call has ended")); return; }
      await enterCall(call, info || { conversation_id: call.conversation_id }, false);
    } catch (e) {
      if (!["blocked", "no-device", "no-media", "media"].includes(e.message)) toast.error(e.message);
      supabase.rpc("chat_call_decline", { _call: id });
      cleanup();
    }
  }, [supabase, incoming, enterCall, cleanup, L]);

  const decline = useCallback(async (callId) => {
    const id = callId || incoming?.call_id;
    ring(false);
    setIncoming(null);
    if (id) await supabase.rpc("chat_call_decline", { _call: id });
  }, [supabase, incoming]);

  const hangup = useCallback(async () => {
    const id = activeRef.current?.call?.id;
    cleanup();
    if (id) await supabase.rpc("chat_call_leave", { _call: id });
  }, [supabase, cleanup]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    local?.getAudioTracks().forEach((t) => { t.enabled = !next; });
    setMuted(next);
    if (activeRef.current) supabase.rpc("chat_call_update_state", { _call: activeRef.current.call.id, _muted: next, _camera_off: null });
  }, [muted, local, supabase]);

  const toggleCamera = useCallback(() => {
    const next = !cameraOff;
    local?.getVideoTracks().forEach((t) => { t.enabled = !next; });
    setCameraOff(next);
    if (activeRef.current) supabase.rpc("chat_call_update_state", { _call: activeRef.current.call.id, _muted: null, _camera_off: next });
  }, [cameraOff, local, supabase]);

  const switchCamera = useCallback(async () => {
    if (!local?.getVideoTracks().length) return;
    facing.current = facing.current === "user" ? "environment" : "user";
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing.current } });
      const track = s.getVideoTracks()[0];
      const old = local.getVideoTracks()[0];
      await mesh.current?.replaceVideo(track);
      local.removeTrack(old); old.stop(); local.addTrack(track);
      setLocal(new MediaStream(local.getTracks()));
    } catch { toast(L("অন্য ক্যামেরা পাওয়া যায়নি", "No other camera")); }
  }, [local, L]);

  // ---------- Realtime: ringing calls, signals, people joining/leaving ----------
  useEffect(() => {
    if (!supabase || !user) { cleanup(); setIncoming(null); return undefined; }
    const showIncoming = async (callId) => {
      if (activeRef.current) return;
      const rows = await rpc(supabase, "chat_call_history", { _limit: 10 }).catch(() => []);
      const row = (rows || []).find((r) => r.call_id === callId);
      if (!row || row.my_status !== "ringing" || !["ringing", "active"].includes(row.status)) return;
      setIncoming(row);
      ring(true, false);
    };
    const ch = supabase.channel(`calls-${user.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_call_participants", filter: `user_id=eq.${user.id}` }, (p) => {
        if (p.new?.status === "ringing") showIncoming(p.new.call_id);
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_call_signals", filter: `to_user=eq.${user.id}` }, (p) => {
        if (p.new) processSignals([p.new]);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_call_participants" }, (p) => {
        const row = p.new;
        if (!row) return;
        // My ringing stopped elsewhere (answered on another device, call ended).
        if (row.user_id === user.id && row.status !== "ringing") {
          setIncoming((cur) => {
            if (cur?.call_id === row.call_id) { ring(false); return null; }
            return cur;
          });
        }
        if (row.call_id === activeRef.current?.call?.id) {
          setMembers((list) => [...list.filter((m) => m.user_id !== row.user_id), row]);
          if (row.user_id !== user.id && row.status === "joined") { ring(false); clearTimeout(timeout.current); }
          if (row.user_id !== user.id && ["left", "declined", "missed"].includes(row.status)) mesh.current?.drop(row.user_id);
        }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_calls" }, (p) => {
        const c = p.new;
        if (!c) return;
        if (["ended", "missed", "declined", "failed"].includes(c.status)) {
          setIncoming((cur) => { if (cur?.call_id === c.id) { ring(false); return null; } return cur; });
          if (activeRef.current?.call?.id === c.id) {
            toast(c.status === "declined" ? L("কল প্রত্যাখ্যাত", "Call declined") : L("কল শেষ", "Call ended"));
            cleanup();
          }
        }
      })
      .subscribe();
    // Calls already ringing when the page opened (e.g. opened from the notification).
    (async () => {
      const rows = await rpc(supabase, "chat_call_history", { _limit: 5 }).catch(() => []);
      const r = (rows || []).find((x) => x.my_status === "ringing" && ["ringing", "active"].includes(x.status) && Date.now() - new Date(x.started_at) < RING_TIMEOUT_MS);
      if (r && !activeRef.current) { setIncoming(r); ring(true, false); }
    })();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, user, processSignals, cleanup, L]);

  // Leaving the page ends my part of the call.
  useEffect(() => {
    const bye = () => {
      const id = activeRef.current?.call?.id;
      if (id) supabase?.rpc("chat_call_leave", { _call: id });
    };
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [supabase]);

  const value = useMemo(() => ({ startCall, accept, decline, hangup, incoming, active, available: Boolean(user) }),
    [startCall, accept, decline, hangup, incoming, active, user]);

  return (
    <CallCtx.Provider value={value}>
      {children}
      {incoming && !active && <IncomingCall row={incoming} onAccept={() => accept(incoming.call_id)} onDecline={() => decline(incoming.call_id)} L={L} />}
      {active && (
        <CallScreen active={active} local={local} peers={peers} members={members} me={user?.id} muted={muted} cameraOff={cameraOff} turn={turn}
          onMute={toggleMute} onCamera={toggleCamera} onSwitch={switchCamera} onHangup={hangup} L={L} supabase={supabase} />
      )}
    </CallCtx.Provider>
  );
}
