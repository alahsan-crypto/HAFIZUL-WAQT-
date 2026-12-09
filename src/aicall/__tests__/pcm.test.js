import { describe, expect, it } from "vitest";
import { addTranscript, base64ToBytes, bytesToBase64, floatToPcm16, pcm16ToFloat, resample } from "../pcm";

describe("AI call audio helpers", () => {
  it("PCM16 round trip keeps the signal", () => {
    const f = Float32Array.from([0, 0.5, -0.5, 1, -1]);
    const back = pcm16ToFloat(floatToPcm16(f));
    back.forEach((v, i) => expect(v).toBeCloseTo(f[i], 3));
  });
  it("PCM16 is little-endian and clipped", () => {
    const b = floatToPcm16(Float32Array.from([2]));
    expect([...b]).toEqual([0xff, 0x7f]);
  });
  it("downsamples 48 kHz to 16 kHz", () => {
    const f = new Float32Array(4800).fill(0.25);
    const out = resample(f, 48000, 16000);
    expect(out.length).toBe(1600);
    expect(out[10]).toBeCloseTo(0.25, 5);
  });
  it("upsamples by interpolation", () => {
    const out = resample(Float32Array.from([0, 1]), 1, 2);
    expect(out.length).toBe(4);
    expect(out[1]).toBeCloseTo(0.5, 5);
  });
  it("base64 round trip", () => {
    const b = Uint8Array.from([0, 1, 2, 250, 255]);
    expect([...base64ToBytes(bytesToBase64(b))]).toEqual([...b]);
  });
  it("merges transcript pieces per speaker", () => {
    let t = [];
    t = addTranscript(t, "ai", "Assalamu ");
    t = addTranscript(t, "ai", "Alaikum!");
    t = addTranscript(t, "user", " Yes, I am ready ");
    t = addTranscript(t, "user", "   ");
    expect(t).toEqual([{ role: "ai", text: "Assalamu Alaikum!" }, { role: "user", text: "Yes, I am ready " }]);
  });
});
