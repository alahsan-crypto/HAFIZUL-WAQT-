// =====================================================================
// Builds the RFC 2822 message that the Gmail API sends (pure JavaScript,
// shared by the Edge Functions and the unit tests). UTF-8 subjects and
// bodies are base64-encoded so Bengali text arrives intact.
// =====================================================================
const encoder = new TextEncoder();

const base64 = (text) => {
  let binary = "";
  for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const wrap76 = (text) => text.match(/.{1,76}/g)?.join("\r\n") ?? "";

/** Header values must stay on one line; non-ASCII values use RFC 2047 encoded words. */
export const encodeHeaderValue = (value) => {
  const clean = String(value ?? "").replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${base64(clean)}?=`;
};

/**
 * "Display Name <address>" with only the name encoded (a Bengali site name
 * must not swallow the address). Characters that would break the header are dropped.
 */
export const formatFrom = (name, address) => {
  const n = String(name ?? "").replace(/[\r\n"<>\\]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!n) return address;
  return /^[\x20-\x7e]*$/.test(n) ? `"${n}" <${address}>` : `=?UTF-8?B?${base64(n)}?= <${address}>`;
};

const base64Url = (text) => base64(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * @param {{ from: string, to: string, subject: string, html?: string, text?: string, headers?: Record<string, string> }} message
 * @returns {string} base64url string, the `raw` field the Gmail API expects
 */
export function buildRawMessage({ from, to, subject, html = "", text = "", headers = {} }) {
  const boundary = `alt_${crypto.randomUUID().replace(/-/g, "")}`;
  const plain = text || html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const extra = Object.entries(headers).map(([k, v]) => `${k}: ${encodeHeaderValue(v)}`);
  const lines = [
    `From: ${encodeHeaderValue(from)}`,
    `To: ${encodeHeaderValue(to)}`,
    `Subject: ${encodeHeaderValue(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    ...extra,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(base64(plain)),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(base64(html || `<p>${plain}</p>`)),
    `--${boundary}--`,
    "",
  ];
  return base64Url(lines.join("\r\n"));
}
