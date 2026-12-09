// Browser side of the HAFIZUL WAQT AI interactive voice call (Gemini Live over WebSocket).
// The server answers the call and hands out a one-use, short-lived token locked to this call's
// AI setup; the API key never reaches the browser. Two-way audio: microphone -> 16 kHz PCM16,
// AI voice <- 24 kHz PCM16. Barge-in: when the user talks over the AI, queued audio stops.
import { addTranscript, base64ToBytes, bytesToBase64, floatToPcm16, pcm16ToFloat, resample } from "./pcm";

const WORKLET = `
class Cap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) { this.buf.push(new Float32Array(ch)); this.n += ch.length;
      if (this.n >= 2048) { const out = new Float32Array(this.n); let o = 0; for (const b of this.buf) { out.set(b, o); o += b.length; }
        this.port.postMessage(out, [out.buffer]); this.buf = []; this.n = 0; } }
    return true;
  }
}
registerProcessor("hw-cap", Cap);`;

export class LiveCall {
  constructor({ session, onState, onTranscript, onFinish, onError, maxSeconds = 300 }) {
    this.session = session;
    this.onState = onState || (() => {});
    this.onTranscript = onTranscript || (() => {});
    this.onFinish = onFinish || (() => {});
    this.onError = onError || (() => {});
    this.maxSeconds = maxSeconds;
    this.transcript = [];
    this.outcome = null;
    this.muted = false;
    this.closed = false;
    this.playAt = 0;
    this.sources = new Set();
  }

  async start() {
    this.onState("connecting");
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    const AC = window.AudioContext || window.webkitAudioContext;
    this.mic = new AC();
    this.out = new AC({ sampleRate: this.session.output_rate || 24000 });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await this.mic.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const src = this.mic.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.mic, "hw-cap");
    src.connect(this.node);
    const rate = this.session.input_rate || 16000;
    this.node.port.onmessage = (e) => {
      if (this.closed || this.muted || this.ws?.readyState !== 1 || !this.ready) return;
      const pcm = floatToPcm16(resample(e.data, this.mic.sampleRate, rate));
      this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: bytesToBase64(pcm), mimeType: `audio/pcm;rate=${rate}` } } }));
    };

    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${this.session.ws_url}?access_token=${encodeURIComponent(this.session.token)}`);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error("AI did not answer in time")), 15000);
      ws.onopen = () => ws.send(JSON.stringify({ setup: this.session.setup }));
      ws.onmessage = async (ev) => {
        const text = typeof ev.data === "string" ? ev.data : await ev.data.text();
        let msg; try { msg = JSON.parse(text); } catch { return; }
        if (msg.setupComplete && !this.ready) {
          this.ready = true; clearTimeout(timer);
          ws.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: this.session.opening }] }], turnComplete: true } }));
          this.onState("talking");
          this.limit = setTimeout(() => this.hangup("time limit"), this.maxSeconds * 1000);
          resolve();
          return;
        }
        this.handle(msg);
      };
      ws.onerror = () => { clearTimeout(timer); if (!this.ready) reject(new Error("could not connect to the AI")); };
      ws.onclose = (ev) => {
        clearTimeout(timer);
        if (!this.ready) { reject(new Error(ev.reason || "could not connect to the AI")); return; }
        if (!this.closed) this.finish(this.outcome ? "ai ended" : `connection closed${ev.reason ? `: ${ev.reason}` : ""}`);
      };
    });
  }

  handle(msg) {
    const sc = msg.serverContent;
    if (sc) {
      if (sc.interrupted) this.stopAudio();
      for (const p of sc.modelTurn?.parts || []) {
        if (p.inlineData?.data && String(p.inlineData.mimeType || "").startsWith("audio/")) this.play(p.inlineData.data);
      }
      if (sc.inputTranscription?.text) this.addT("user", sc.inputTranscription.text);
      if (sc.outputTranscription?.text) this.addT("ai", sc.outputTranscription.text);
      if (sc.turnComplete && this.outcome) {
        // The AI said goodbye and recorded the outcome: hang up once its voice has finished.
        const left = Math.max(0, (this.playAt - this.out.currentTime) * 1000);
        setTimeout(() => this.hangup("ai ended"), left + 600);
      }
    }
    const calls = msg.toolCall?.functionCalls || [];
    for (const fc of calls) {
      if (fc.name === "finish_call") {
        this.outcome = fc.args || {};
        this.ws?.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: fc.id, name: fc.name, response: { result: "saved" } }] } }));
        // If the model sends no closing audio, still hang up.
        clearTimeout(this.byeTimer);
        this.byeTimer = setTimeout(() => this.hangup("ai ended"), 8000);
      }
    }
    if (msg.goAway) this.hangup("service ended the session");
  }

  addT(role, text) {
    this.transcript = addTranscript(this.transcript, role, text);
    this.onTranscript(this.transcript);
  }

  play(b64) {
    const f = pcm16ToFloat(base64ToBytes(b64));
    if (!f.length) return;
    const buf = this.out.createBuffer(1, f.length, this.out.sampleRate);
    buf.copyToChannel(f, 0);
    const s = this.out.createBufferSource();
    s.buffer = buf; s.connect(this.out.destination);
    const at = Math.max(this.out.currentTime + 0.02, this.playAt);
    s.start(at);
    this.playAt = at + buf.duration;
    this.sources.add(s);
    s.onended = () => this.sources.delete(s);
  }

  stopAudio() {
    for (const s of this.sources) { try { s.stop(); } catch { /* ended */ } }
    this.sources.clear();
    this.playAt = this.out?.currentTime || 0;
  }

  setMuted(m) { this.muted = Boolean(m); }

  hangup(reason = "user ended") {
    if (this.closed) return;
    this.finish(reason);
  }

  finish(reason) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.limit); clearTimeout(this.byeTimer);
    try { this.ws?.close(); } catch { /* closed */ }
    this.stopAudio();
    for (const t of this.stream?.getTracks() || []) t.stop();
    try { this.mic?.close(); } catch { /* closed */ }
    try { this.out?.close(); } catch { /* closed */ }
    this.onState("ended");
    this.onFinish({ reason, outcome: this.outcome, transcript: this.transcript });
  }
}
