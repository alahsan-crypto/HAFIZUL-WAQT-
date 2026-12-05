// One branded layout for every Gmail message (rule messages, announcements,
// welcome / thanks emails). Branding comes from the website's own settings
// (site name, foundation name, logo, primary colour from the admin's
// "Branding" page) with the HAFIZUL WAQT emerald and gold, so an
// email looks like the site the user signed up on.
// Shared by the Edge Functions and the admin preview (same code, same look).

export const DEFAULT_EMAIL_BRAND = Object.freeze({
  siteName: "HAFIZUL WAQT – حَافِظُ الْوَقْتِ",
  foundationName: "আল আহসান ফাউন্ডেশন বাংলাদেশ",
  logoUrl: "",
  primary: "#0B6B57",
  accent: "#D99A2B",
  siteUrl: "",
});

const FALLBACK_LOGO = "/hw-icon-192.png";
// Names and colours saved by the earlier version show the HAFIZUL WAQT identity.
const LEGACY_NAME = /আহসান|ahsan|নামাজ পোর্টাল|namaz portal/i;
const LEGACY_COLORS = ["#4a90e2", "#1e5faf"];
const brandName = (v) => (v && !LEGACY_NAME.test(v) ? v : "");
const brandColor = (v) => (HEX.test(v) && !LEGACY_COLORS.includes(v.toLowerCase()) ? v : "");
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const clean = (v, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * Logo address an email client can load. Mail clients block inline
 * (data:) images, so an uploaded logo stored as data falls back to the
 * portal icon on the site.
 */
export function emailLogoUrl(logo, siteUrl = "") {
  const base = clean(siteUrl, 300).replace(/\/$/, "");
  const l = clean(logo, 2000);
  if (/^https:\/\//i.test(l)) return l;
  if (l.startsWith("/") && !l.startsWith("//") && base) return `${base}${l}`;
  return base ? `${base}${FALLBACK_LOGO}` : "";
}

/**
 * site: the website settings ("settings" row: siteName, foundationName, logo, primaryColor).
 * platform: the Namaz "branding" platform setting (portal_name_bn, accent).
 */
export function emailBrand({ site = {}, platform = {}, siteUrl = "" } = {}) {
  const s = site || {}; const p = platform || {};
  const base = clean(siteUrl, 300).replace(/\/$/, "");
  return {
    siteName: brandName(clean(s.siteName)) || brandName(clean(p.portal_name_bn)) || DEFAULT_EMAIL_BRAND.siteName,
    foundationName: clean(s.foundationName) || DEFAULT_EMAIL_BRAND.foundationName,
    logoUrl: emailLogoUrl(s.logo, base),
    primary: brandColor(clean(s.primaryColor, 7)) || DEFAULT_EMAIL_BRAND.primary,
    accent: brandColor(clean(p.accent, 7)) || DEFAULT_EMAIL_BRAND.accent,
    siteUrl: base,
  };
}

/** Marker so a message is never wrapped twice. */
export const BRAND_MARK = "data-brand-shell";

/**
 * Full email document: brand header (logo + site name + foundation),
 * the message, and a footer with the site link and the given links.
 * contentHtml must already be escaped.
 * links: [{ label, href }] shown under the message (unsubscribe, settings).
 * @param {Record<string, any> | null | undefined} brandIn
 * @param {{ contentHtml?: string, links?: Array<{ label: string, href: string } | null>, lang?: string }} [options]
 */
export function brandedEmailHtml(brandIn, { contentHtml = "", links = [], lang = "bn" } = {}) {
  const b = { ...DEFAULT_EMAIL_BRAND, ...(brandIn || {}) };
  const logo = b.logoUrl
    ? `<td width="44" style="padding-right:12px;vertical-align:middle"><img src="${escHtml(b.logoUrl)}" width="40" height="40" alt="" style="display:block;width:40px;height:40px;border-radius:8px;background:#ffffff"></td>`
    : "";
  const site = b.siteUrl
    ? `<a href="${escHtml(b.siteUrl)}" style="color:${b.primary};text-decoration:none">${escHtml(b.siteUrl.replace(/^https?:\/\//, ""))}</a>`
    : "";
  const linkHtml = links.filter((l) => l && l.href).map((l) => `<a href="${escHtml(l.href)}" style="color:#6b7280;text-decoration:underline">${escHtml(l.label)}</a>`).join(" &middot; ");
  return `<!doctype html><html lang="${lang === "en" ? "en" : "bn"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body ${BRAND_MARK}="1" style="margin:0;padding:0;background:#eef2f7;font-family:'Noto Sans Bengali','Hind Siliguri',Arial,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="background:${b.primary};border-radius:12px 12px 0 0;padding:16px 20px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${logo}<td style="vertical-align:middle">
<div style="color:#ffffff;font-size:18px;font-weight:700;line-height:1.3">${escHtml(b.siteName)}</div>
<div style="color:#ffffff;opacity:0.9;font-size:12px;line-height:1.4">${escHtml(b.foundationName)}</div>
</td></tr></table></td></tr>
<tr><td style="height:4px;background:${b.accent};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="background:#ffffff;border-radius:0 0 12px 12px;padding:22px 20px">${contentHtml}</td></tr>
<tr><td style="padding:14px 8px;text-align:center;font-size:12px;line-height:1.7;color:#6b7280">
<div style="font-weight:600;color:#374151">${escHtml(b.foundationName)}</div>
${site ? `<div>${site}</div>` : ""}${linkHtml ? `<div>${linkHtml}</div>` : ""}
</td></tr>
</table></td></tr></table></body></html>`;
}

/**
 * Brand an email that came from an older stored template (an HTML fragment)
 * or from plain text. Already-branded messages are returned unchanged.
 * @param {Record<string, any> | null | undefined} brand
 * @param {{ html?: string, text?: string, subject?: string, links?: Array<{ label: string, href: string } | null>, lang?: string }} [options]
 */
export function brandEmail(brand, { html = "", text = "", subject = "", links = [], lang = "bn" } = {}) {
  if (html && html.includes(BRAND_MARK)) return html;
  const content = html
    ? (/<body[\s>]/i.test(html) ? (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] || html) : html)
    : `${subject ? `<h2 style="margin:0 0 10px;font-size:20px;color:#111827">${escHtml(subject)}</h2>` : ""}<p style="margin:0;font-size:15px;line-height:1.7">${escHtml(text).replace(/\n/g, "<br>")}</p>`;
  return brandedEmailHtml(brand, { contentHtml: content, links, lang });
}
