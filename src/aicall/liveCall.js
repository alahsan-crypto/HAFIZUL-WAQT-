// Browser side of the HAFIZUL WAQT AI interactive voice call (Gemini Live over WebSocket).
// The server hands out a one-use, short-lived token locked to this call's AI setup; the API key
// never reaches the browser. Two-way audio: microphone -> 16 kHz PCM16, AI voice <- 24 kHz PCM16.
//
// - prewarm(): connects while the phone is still ringing, so the AI speaks ~1 s after "Answer".
// - The call lasts until the user hangs up (safety cap: maxSeconds, 15 min). The AI saving the
//   outcome (finish_call) does NOT hang up; only finish_call with end_call = true does.
// - If the line drops (network change, server GoAway every ~10 min) the call reconnects by itself:
//   first by resuming the same session (keeps the conversation), else with a fresh token.
// - Barge-in: when the user talks over the AI, queued AI audio stops at once.
import { addTranscript, base64ToBytes, bytesToBase64, floatToPcm16, pcm16ToFloat, resample } from "./pcm";

const WORKLET = `
class Cap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) { this.buf.push(new Float32Array(ch)); this.n += ch.length;
      if (this.n >= 1600) { const out = new Float32Array(this.n); let o = 0; for (const b of this.buf) { out.set(b, o); o += b.length; }
        this.port.postMessage(out, [out.buffer]); this.buf = []; this.n = 0; } }
    return true;
  }
}
registerProcessor("hw-cap", Cap);`;

export const MAX_RECONNECTS = 5;
/** Lead time before the first AI audio chunk plays: absorbs network jitter (no crackle). */
export const PLAY_LEAD_SECONDS = 0.12;

/** Setup message for (re)connecting: the locked setup, plus the resumption handle when resuming. */
export function setupMessage(setup, handle) {
  if (!handle) return { setup };
  return { setup: { ...setup, sessionResumption: { handle } } };
}

/** What the client should do with a finish_call tool call. */
export function finishIntent(args) {
  const a = args && typeof args === "object" ? args : {};
  return { outcome: a, hangup: a.end_call === true };
}

export class LiveCall {
  constructor({ session, onState, onTranscript, onFinish, onError, onReconnect, onTool, maxSeconds = 900 }) {
    this.session = session;
    this.onState = onState || (() => {});
    this.onTranscript = onTranscript || (() => {});
    this.onFinish = onFinish || (() => {});
    this.onError = onError || (() => {});
    this.onReconnect = onReconnect || null; // async () => fresh session (server "reconnect")
    this.onTool = onTool || null; // async (name, args) => result: the assistant's actions, run on the server
    this.maxSeconds = maxSeconds;
    this.transcript = [];
    this.outcome = null;
    this.endRequested = false;
    this.muted = false;
    this.closed = false;
    this.answered = false;
    this.handle = null;
    this.reconnects = 0;
    this.playAt = 0;
    this.sources = new Set();
  }

  /** Opens the AI connection (no microphone yet). Safe to call while ringing. */
  prewarm() {
    if (!this.warm) this.warm = this.connect(null).catch((e) => { this.warm = null; throw e; });
    return this.warm;
  }

  /** The user answered: microphone on, AI greets. */
  async start() {
    this.onState("connecting");
    this.answered = true;
    const [mic] = await Promise.all([this.openAudio(), this.prewarm()]);
    void mic;
    if (this.closed) return;
    this.sendText(this.session.opening);
    this.onState("talking");
    this.limit = setTimeout(() => this.hangup("time limit"), this.maxSeconds * 1000);
  }

  async openAudio() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    const AC = window.AudioContext || window.webkitAudioContext;
    const rate = this.session.input_rate || 16000;
    // Capture straight at 16 kHz when the browser allows it (its resampler is much cleaner than ours).
    let src;
    try { this.mic = new AC({ sampleRate: rate }); src = this.mic.createMediaStreamSource(this.stream); } catch {
      try { this.mic?.close(); } catch { /* closed */ }
      this.mic = new AC(); src = this.mic.createMediaStreamSource(this.stream);
    }
    this.out = new AC({ sampleRate: this.session.output_rate || 24000 });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await this.mic.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.node = new AudioWorkletNode(this.mic, "hw-cap");
    src.connect(this.node);
    this.node.port.onmessage = (e) => {
      if (this.closed || this.muted || !this.answered || this.ws?.readyState !== 1 || !this.ready || this.toolPending) return;
      const pcm = floatToPcm16(resample(e.data, this.mic.sampleRate, rate));
      this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: bytesToBase64(pcm), mimeType: `audio/pcm;rate=${rate}` } } }));
    };
  }

  sendText(text) {
    if (text && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ realtimeInput: { text } }));
  }

  /** One WebSocket to Gemini Live. Resolves on setupComplete. */
  connect(handle) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${this.session.ws_url}?access_token=${encodeURIComponent(this.session.token)}`);
      this.ws = ws;
      this.ready = false;
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; try { ws.close(); } catch { /* closed */ } reject(new Error("AI did not answer in time")); } }, 12000);
      ws.onopen = () => ws.send(JSON.stringify(setupMessage(this.session.setup, handle)));
      ws.onmessage = async (ev) => {
        if (ws !== this.ws) return;
        const text = typeof ev.data === "string" ? ev.data : await ev.data.text();
        let msg; try { msg = JSON.parse(text); } catch { return; }
        if (msg.setupComplete && !this.ready) {
          this.ready = true; done = true; clearTimeout(timer);
          resolve();
          return;
        }
        this.handleMsg(msg);
      };
      ws.onerror = () => {};
      ws.onclose = (ev) => {
        clearTimeout(timer);
        if (ws !== this.ws) return;
        this.ready = false;
        if (!done) { done = true; reject(new Error(ev.reason || "could not connect to the AI")); return; }
        if (this.closed) return;
        if (this.endRequested) { this.hangup("ai ended"); return; }
        this.recover(ev.reason ? `connection closed: ${ev.reason}` : "connection closed");
      };
    });
  }

  /** The line dropped: resume the same conversation, or start a fresh session for the same call. */
  async recover(why) {
    if (this.closed || this.recovering) return;
    if (!this.answered) { this.warm = null; return; } // still ringing: start() will reconnect
    this.recovering = true;
    this.toolPending = false;
    this.stopAudio();
    this.onState("reconnecting");
    try {
      while (!this.closed && this.reconnects < MAX_RECONNECTS) {
        this.reconnects += 1;
        try {
          if (this.handle) {
            await this.connect(this.handle); // same conversation, same token
          } else {
            if (this.onReconnect) {
              const fresh = await this.onReconnect();
              if (fresh?.token) this.session = { ...this.session, ...fresh };
            }
            await this.connect(null);
            this.sendText(this.session.reconnect);
          }
          if (!this.closed) this.onState("talking");
          return;
        } catch {
          this.handle = null; // the old handle may be invalid: next try is a fresh session
          await new Promise((r) => setTimeout(r, Math.min(4000, 500 * this.reconnects)));
        }
      }
      if (!this.closed) this.finish(why);
    } finally {
      this.recovering = false;
    }
  }

  handleMsg(msg) {
    if (msg.sessionResumptionUpdate?.resumable && msg.sessionResumptionUpdate.newHandle) this.handle = msg.sessionResumptionUpdate.newHandle;
    if (msg.goAway) {
      // The server renews connections (about every 10 minutes): move to a new one, keep talking.
      const ws = this.ws;
      setTimeout(() => { if (ws === this.ws && !this.closed) { this.ws = null; try { ws.close(); } catch { /* closed */ } this.recover("goAway"); } }, 300);
    }
    const sc = msg.serverContent;
    if (sc) {
      if (sc.interrupted) this.stopAudio();
      for (const p of sc.modelTurn?.parts || []) {
        if (p.inlineData?.data && String(p.inlineData.mimeType || "").startsWith("audio/")) this.play(p.inlineData.data);
      }
      if (sc.inputTranscription?.text) this.addT("user", sc.inputTranscription.text);
      if (sc.outputTranscription?.text) this.addT("ai", sc.outputTranscription.text);
      if (sc.turnComplete && this.endRequested) {
        // The user asked to end and the AI said goodbye: hang up once its voice has finished.
        const left = Math.max(0, (this.playAt - (this.out?.currentTime || 0)) * 1000);
        clearTimeout(this.byeTimer);
        this.byeTimer = setTimeout(() => this.hangup("ai ended"), left + 600);
      }
    }
    const calls = msg.toolCall?.functionCalls || [];
    const actions = calls.filter((fc) => fc.name !== "finish_call");
    if (actions.length) this.runTools(actions);
    for (const fc of calls) {
      if (fc.name === "finish_call") {
        const { outcome, hangup } = finishIntent(fc.args);
        this.outcome = { ...(this.outcome || {}), ...outcome };
        delete this.outcome.end_call;
        this.ws?.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: fc.id, name: fc.name, response: { result: hangup ? "saved; the call will end after your goodbye" : "saved; stay on the call and keep talking with the user" } }] } }));
        if (hangup) {
          this.endRequested = true;
          clearTimeout(this.byeTimer);
          this.byeTimer = setTimeout(() => this.hangup("ai ended"), 10000);
        }
      }
    }
  }

  /** The AI asked for app actions: run them on the server and give the AI the honest results. */
  async runTools(actions) {
    this.toolPending = true;
    const ws = this.ws;
    const responses = await Promise.all(actions.map(async (fc) => {
      let result;
      if (!this.onTool) result = { ok: false, error: "actions are not available on this call" };
      else {
        try { result = await this.onTool(fc.name, fc.args || {}); } catch (e) { result = { ok: false, error: String(e?.message || e) }; }
      }
      return { id: fc.id, name: fc.name, response: { result: result ?? { ok: false, error: "no answer" } } };
    }));
    this.toolPending = false;
    if (!this.closed && ws === this.ws && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
  }

  addT(role, text) {
    this.transcript = addTranscript(this.transcript, role, text);
    this.onTranscript(this.transcript);
  }

  play(b64) {
    if (!this.out) return;
    const f = pcm16ToFloat(base64ToBytes(b64));
    if (!f.length) return;
    const buf = this.out.createBuffer(1, f.length, this.out.sampleRate);
    buf.copyToChannel(f, 0);
    const s = this.out.createBufferSource();
    s.buffer = buf; s.connect(this.out.destination);
    const now = this.out.currentTime;
    const at = this.playAt > now ? this.playAt : now + PLAY_LEAD_SECONDS;
    s.start(at);
    this.playAt = at + buf.duration;
    this.sources.add(s);
    s.onended = () => this.sources.delete(s);
  }

  stopAudio() {
    for (const s of this.sources) { try { s.stop(); } catch { /* ended */ } }
    this.sources.clear();
    this.playAt = 0;
  }

  setMuted(m) { this.muted = Boolean(m); }

  /** Drops a warm (never answered) connection silently: nothing is saved for the call. */
  dispose() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.limit); clearTimeout(this.byeTimer);
    const ws = this.ws; this.ws = null;
    try { ws?.close(); } catch { /* closed */ }
    for (const t of this.stream?.getTracks() || []) t.stop();
    try { this.mic?.close(); } catch { /* closed */ }
    try { this.out?.close(); } catch { /* closed */ }
  }

  hangup(reason = "user ended") {
    if (this.closed) return;
    this.finish(reason);
  }

  finish(reason) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.limit); clearTimeout(this.byeTimer);
    const ws = this.ws; this.ws = null;
    try { ws?.close(); } catch { /* closed */ }
    this.stopAudio();
    for (const t of this.stream?.getTracks() || []) t.stop();
    try { this.mic?.close(); } catch { /* closed */ }
    try { this.out?.close(); } catch { /* closed */ }
    this.onState("ended");
    this.onFinish({ reason, outcome: this.outcome, transcript: this.transcript });
  }
}
