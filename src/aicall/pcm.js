// Audio helpers for the AI voice call: 16 kHz PCM16 up to Gemini, 24 kHz PCM16 back.

/** Float32 samples at `from` Hz -> Float32 at `to` Hz (simple averaging / linear interpolation). */
export function resample(input, from, to) {
  if (!input?.length || from === to) return input ? Float32Array.from(input) : new Float32Array(0);
  const ratio = from / to;
  const out = new Float32Array(Math.max(1, Math.floor(input.length / ratio)));
  for (let i = 0; i < out.length; i++) {
    const start = i * ratio;
    if (ratio > 1) {
      // Downsampling: average the source samples this output sample covers (cheap low-pass).
      const a = Math.floor(start), b = Math.min(input.length, Math.floor(start + ratio));
      let sum = 0, n = 0;
      for (let j = a; j < b; j++) { sum += input[j]; n++; }
      out[i] = n ? sum / n : input[Math.min(a, input.length - 1)];
    } else {
      const a = Math.floor(start), t = start - a;
      const x = input[a] ?? 0, y = input[a + 1] ?? x;
      out[i] = x + (y - x) * t;
    }
  }
  return out;
}

/** Float32 [-1, 1] -> little-endian PCM16 bytes. */
export function floatToPcm16(f32) {
  const buf = new ArrayBuffer(f32.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < f32.length; i++) {
    const s = Math.max(-1, Math.min(1, f32[i] || 0));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

/** Little-endian PCM16 bytes -> Float32 [-1, 1]. */
export function pcm16ToFloat(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
  return out;
}

export function bytesToBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ToBytes(b64) {
  const s = atob(b64 || "");
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Appends live transcription pieces to a transcript, merging consecutive pieces of the same speaker. */
export function addTranscript(list, role, text) {
  const t = String(text || "");
  if (!t.trim()) return list;
  const last = list[list.length - 1];
  if (last && last.role === role) return [...list.slice(0, -1), { role, text: (last.text + t).replace(/\s+/g, " ") }];
  return [...list, { role, text: t.replace(/^\s+/, "") }];
}
