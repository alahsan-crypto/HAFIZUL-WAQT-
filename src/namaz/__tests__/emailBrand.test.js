import { describe, expect, it } from "vitest";
import { BRAND_MARK, DEFAULT_EMAIL_BRAND, brandEmail, brandedEmailHtml, emailBrand, emailLogoUrl } from "../../../supabase/functions/_shared/emailBrand.js";
import { buildRawMessage, formatFrom } from "../../../supabase/functions/_shared/gmailMime.js";
import { renderRuleMessage } from "../lib/rules";

const site = { siteName: "আমার সময় কেন্দ্র", foundationName: "আল আহসান ফাউন্ডেশন বাংলাদেশ", logo: "/Warm-Hearts-Initiative.png", primaryColor: "#0F7A61" };

describe("email branding", () => {
  it("takes name, foundation, logo and colours from the website settings", () => {
    const b = emailBrand({ site, platform: { accent: "#C9A227" }, siteUrl: "https://portal.example/" });
    expect(b).toMatchObject({ siteName: site.siteName, foundationName: site.foundationName, primary: "#0F7A61", accent: "#C9A227", siteUrl: "https://portal.example" });
    expect(b.logoUrl).toBe("https://portal.example/Warm-Hearts-Initiative.png");
  });
  it("falls back to safe defaults for missing or bad values", () => {
    const b = emailBrand({ site: { primaryColor: "red; background:url(x)" }, platform: { accent: "nope" } });
    expect(b.siteName).toBe(DEFAULT_EMAIL_BRAND.siteName);
    expect(b.primary).toBe(DEFAULT_EMAIL_BRAND.primary);
    expect(b.accent).toBe(DEFAULT_EMAIL_BRAND.accent);
  });
  it("never puts an inline (data:) or insecure logo into an email", () => {
    expect(emailLogoUrl("data:image/png;base64,AAAA", "https://p.example")).toBe("https://p.example/hw-icon-192.png");
    expect(emailLogoUrl("http://insecure.example/l.png", "https://p.example")).toBe("https://p.example/hw-icon-192.png");
    expect(emailLogoUrl("https://cdn.example/l.png", "")).toBe("https://cdn.example/l.png");
    expect(emailLogoUrl("//evil.example/l.png", "https://p.example")).toBe("https://p.example/hw-icon-192.png");
  });
  it("shows the HAFIZUL WAQT identity instead of the earlier name and blue", () => {
    const b = emailBrand({ site: { siteName: "আল আহসান নামাজ পোর্টাল", primaryColor: "#4A90E2" }, platform: { accent: "#1E5FAF" } });
    expect(b.siteName).toBe(DEFAULT_EMAIL_BRAND.siteName);
    expect(b.siteName).toContain("HAFIZUL WAQT");
    expect(b.primary).toBe("#0B6B57");
    expect(b.accent).toBe("#D99A2B");
  });
  it("escapes the brand text", () => {
    const html = brandedEmailHtml(emailBrand({ site: { siteName: "<b>x</b>" } }), { contentHtml: "<p>hi</p>" });
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("<p>hi</p>");
  });
  it("wraps older template emails and plain text once, never twice", () => {
    const b = emailBrand({ site, siteUrl: "https://p.example" });
    const once = brandEmail(b, { html: "<div>পুরনো টেমপ্লেট</div>" });
    expect(once).toContain(BRAND_MARK);
    expect(once).toContain("পুরনো টেমপ্লেট");
    expect(once).toContain(site.foundationName);
    expect(brandEmail(b, { html: once })).toBe(once);
    const plain = brandEmail(b, { text: "লাইন ১\n<লাইন ২>", subject: "বিষয়" });
    expect(plain).toContain("লাইন ১<br>&lt;লাইন ২&gt;");
    expect(plain).toContain("বিষয়");
  });
});

describe("rule email uses the branded layout", () => {
  const rule = { id: "r1", prayer: "dhuhr", rule_type: "waqt", channels: ["email"], offset_minutes: 0, repeat_count: 1, repeat_interval_minutes: 5,
    title: "{{prayer}}-এর সময়", body: "সময় {{time}}", nasihat: "নসিহত", buttons: [{ label: "পড়েছি", action: "prayed" }] };
  const payload = { prayer: "dhuhr", prayer_key: "dhuhr", prayer_time: "2026-12-04T06:00:00Z", timezone: "Asia/Dhaka", minutes: 0, language: "bn" };
  it("shows the site name, foundation and logo with no decorative emoji added", () => {
    const brand = emailBrand({ site, siteUrl: "https://p.example" });
    const m = renderRuleMessage(rule, payload, { siteUrl: "https://p.example", actionUrls: { prayed: "https://p.example/a" }, unsubscribeUrl: "https://p.example/u", manageUrl: "https://p.example/m", brand });
    expect(m.html).toContain(site.siteName);
    expect(m.html).toContain(site.foundationName);
    expect(m.html).toContain("https://p.example/Warm-Hearts-Initiative.png");
    expect(m.html).toContain("background:#0F7A61");
    expect(m.html).not.toMatch(/[\u{1F54C}\u{1F4D6}]/u);
    expect(m.html).toContain("ইমেইল বন্ধ করুন");
    expect(m.html).toContain("রিমাইন্ডার সেটিংস");
  });
  it("still renders with default branding when none is passed", () => {
    const m = renderRuleMessage(rule, payload, {});
    expect(m.html).toContain(DEFAULT_EMAIL_BRAND.siteName);
  });
});

describe("sender name", () => {
  it("encodes only a Bengali display name and keeps the address readable", () => {
    const from = formatFrom("আল আহসান নামাজ পোর্টাল", "info@example.com");
    expect(from).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= <info@example\.com>$/);
    const raw = atob(buildRawMessage({ from, to: "a@b.c", subject: "s", text: "t" }).replace(/-/g, "+").replace(/_/g, "/"));
    expect(raw).toContain("<info@example.com>");
    expect(formatFrom('Bad "Name" <x>', "a@b.c")).toBe('"Bad Name x" <a@b.c>');
    expect(formatFrom("", "a@b.c")).toBe("a@b.c");
  });
});
