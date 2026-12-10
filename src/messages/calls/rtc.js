// WebRTC mesh for Al Ahsan Messenger calls (one connection per other person, up to ~8 people).
// Signaling (offer / answer / ICE / bye) goes through public.chat_call_signal + Realtime.
// Rule: whoever joins sends offers to everyone already in the call; if two people join at the
// same moment, the one with the smaller user id gives way ("polite peer").

export class CallMesh {
  constructor({ me, iceServers, localStream, sendSignal, onPeers }) {
    this.me = me;
    this.iceServers = iceServers;
    this.local = localStream;
    this.sendSignal = sendSignal;
    this.onPeers = onPeers;
    this.peers = new Map(); // userId -> { pc, stream, state, pendingIce: [], makingOffer }
    this.closed = false;
  }

  emit() { if (!this.closed) this.onPeers(new Map([...this.peers].map(([k, v]) => [k, { stream: v.stream, state: v.state }]))); }

  peer(userId) {
    let p = this.peers.get(userId);
    if (p) return p;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: "max-bundle" });
    p = { pc, stream: new MediaStream(), state: "connecting", pendingIce: [], makingOffer: false, restarts: 0 };
    this.peers.set(userId, p);
    for (const track of this.local?.getTracks() || []) pc.addTrack(track, this.local);
    pc.ontrack = (e) => {
      const s = e.streams?.[0];
      if (s) p.stream = s; else p.stream.addTrack(e.track);
      this.emit();
    };
    pc.onicecandidate = (e) => { if (e.candidate) this.sendSignal(userId, "ice", { candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      p.state = s === "connected" ? "connected" : s === "failed" ? "failed" : s === "disconnected" ? "reconnecting" : s === "closed" ? "closed" : "connecting";
      // Network changed (Wi-Fi <-> mobile data): try an ICE restart once or twice.
      if (s === "failed" && p.restarts < 2 && !this.closed) { p.restarts += 1; this.offer(userId, true).catch(() => {}); }
      this.emit();
    };
    this.emit();
    return p;
  }

  async offer(userId, iceRestart = false) {
    const p = this.peer(userId);
    try {
      p.makingOffer = true;
      const offer = await p.pc.createOffer({ iceRestart });
      await p.pc.setLocalDescription(offer);
      await this.sendSignal(userId, "offer", { sdp: p.pc.localDescription.toJSON() });
    } finally { p.makingOffer = false; }
  }

  async handle(signal) {
    if (this.closed) return;
    const from = signal.from_user;
    if (signal.kind === "bye") { this.drop(from); return; }
    const p = this.peer(from);
    const pc = p.pc;
    if (signal.kind === "offer") {
      const collision = p.makingOffer || pc.signalingState !== "stable";
      const polite = this.me < from;
      if (collision && !polite) return; // the other side gives way
      await pc.setRemoteDescription(signal.payload.sdp);
      await this.flushIce(p);
      await pc.setLocalDescription(await pc.createAnswer());
      await this.sendSignal(from, "answer", { sdp: pc.localDescription.toJSON() });
    } else if (signal.kind === "answer") {
      if (pc.signalingState !== "have-local-offer") return;
      await pc.setRemoteDescription(signal.payload.sdp);
      await this.flushIce(p);
    } else if (signal.kind === "ice") {
      const c = signal.payload?.candidate;
      if (!c) return;
      if (!pc.remoteDescription) p.pendingIce.push(c);
      else await pc.addIceCandidate(c).catch(() => {});
    }
  }

  async flushIce(p) {
    const list = p.pendingIce.splice(0);
    for (const c of list) await p.pc.addIceCandidate(c).catch(() => {});
  }

  /** Replace the camera track (switch front/back) or add/remove video on every connection. */
  async replaceVideo(track) {
    for (const p of this.peers.values()) {
      const sender = p.pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(track).catch(() => {});
    }
  }

  drop(userId) {
    const p = this.peers.get(userId);
    if (!p) return;
    try { p.pc.close(); } catch { /* already closed */ }
    this.peers.delete(userId);
    this.emit();
  }

  close() {
    this.closed = true;
    for (const id of [...this.peers.keys()]) this.drop(id);
    for (const t of this.local?.getTracks() || []) t.stop();
  }
}

/** Short ringing tone made in the browser (no audio file needed). */
export function startRingtone({ outgoing = false } = {}) {
  // The user switched the call ringtone off (Messenger settings): vibrate only.
  let muted = false;
  try { muted = !outgoing && localStorage.getItem("hw-sound-call") === "0"; } catch { /* private mode */ }
  if (muted) { try { navigator.vibrate?.([800, 400, 800]); } catch { /* not supported */ } return () => {}; }
  let ctx, timer, stopped = false;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      if (stopped) return;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = outgoing ? 425 : 660;
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(outgoing ? 0.08 : 0.2, ctx.currentTime + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (outgoing ? 1.0 : 0.8));
      o.connect(g).connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 1.05);
      if (!outgoing && navigator.vibrate) navigator.vibrate([600, 300, 600]);
    };
    beep();
    timer = setInterval(beep, outgoing ? 3000 : 2000);
  } catch { /* audio blocked until the user taps the page */ }
  return () => { stopped = true; clearInterval(timer); try { ctx?.close(); } catch { /* closed */ } if (navigator.vibrate) navigator.vibrate(0); };
}

/** Microphone (+ camera for video calls). Throws a readable message when blocked. */
export async function getMedia(kind, facingMode = "user") {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("no-media");
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: kind === "video" ? { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    });
  } catch (e) {
    if (kind === "video" && (e?.name === "NotFoundError" || e?.name === "OverconstrainedError")) {
      return navigator.mediaDevices.getUserMedia({ audio: true, video: false });   // no camera: audio only
    }
    throw new Error(e?.name === "NotAllowedError" ? "blocked" : e?.name === "NotFoundError" ? "no-device" : (e?.message || "media"));
  }
}

/**
 * Real TURN relay test (not a STUN check): two connections in this browser are forced to
 * use relay candidates only (iceTransportPolicy "relay"), connect through the TURN server
 * and exchange a message over a data channel. Succeeds only when the relay really carries
 * traffic. Resolves { ok, relay, protocols, ms, error }.
 */
export async function testTurnRelay(iceServers, timeoutMs = 15000) {
  const t0 = Date.now();
  const cfg = { iceServers, iceTransportPolicy: "relay" };
  let a, b;
  const protocols = new Set();
  try {
    a = new RTCPeerConnection(cfg);
    b = new RTCPeerConnection(cfg);
    a.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.candidate || "";
      if (/ typ relay/.test(c)) protocols.add((e.candidate.protocol || (c.includes(" tcp ") ? "tcp" : "udp")).toLowerCase());
      b.addIceCandidate(e.candidate).catch(() => {});
    };
    b.onicecandidate = (e) => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => {}); };
    const got = new Promise((resolve, reject) => {
      b.ondatachannel = (ev) => { ev.channel.onmessage = (m) => (m.data === "hw-turn-ping" ? resolve() : null); };
      setTimeout(() => reject(new Error("timeout")), timeoutMs);
    });
    const dc = a.createDataChannel("turn-test");
    dc.onopen = () => dc.send("hw-turn-ping");
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);
    await got;
    return { ok: true, relay: true, protocols: [...protocols], ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, relay: protocols.size > 0, protocols: [...protocols], ms: Date.now() - t0, error: e?.message || String(e) };
  } finally {
    try { a?.close(); } catch { /* closed */ }
    try { b?.close(); } catch { /* closed */ }
  }
}
