// Al Ahsan Messenger: talking to Supabase (RPCs, private media, instant push).
import { safeFileName } from "./lib";

const BUCKET = "chat-media";

/** Throws the server's message (already in Bangla) on error. */
export async function rpc(supabase, fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message || "error");
  return data;
}

/** Upload one file into the chat's private folder: "<chat>/<me>/<name>". */
export async function uploadMedia(supabase, cid, uid, file, name) {
  const path = `${cid}/${uid}/${safeFileName(name || file.name || "file")}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
  if (error) throw new Error(error.message);
  return path;
}

// Signed links last an hour; cached so scrolling does not ask again.
const signed = new Map();
export async function mediaUrl(supabase, path) {
  if (!path) return null;
  if (/^(https?:|\/)/.test(path)) return path;   // profile pictures and the HAFIZUL WAQT logo
  const hit = signed.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  signed.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60 * 1000 });
  return data.signedUrl;
}

/** Send the notifications this user just created right away (falls back to the 10-second dispatcher). */
export function pushNow(supabase) {
  supabase.functions.invoke("messenger", { body: { action: "push" } }).catch(() => {});
}

/** STUN/TURN servers for calls (TURN credentials are created on the server). */
export async function iceServers(supabase) {
  try {
    const { data, error } = await supabase.functions.invoke("messenger", { body: { action: "ice" } });
    if (!error && Array.isArray(data?.iceServers)) return data;
  } catch { /* offline or not deployed: STUN only */ }
  return { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }], turn: false };
}

export const newClientId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
