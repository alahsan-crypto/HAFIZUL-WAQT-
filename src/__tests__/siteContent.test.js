import { describe, expect, it } from "vitest";
import { DEFAULT_BRANDING, FOUNDATION_URL, SITE_URL, sanitizeSiteSettings } from "../../shared/siteContent.js";

describe("site content sanitizer", () => {
  it("shows HAFIZUL WAQT instead of the earlier name, logo and blue", () => {
    const s = sanitizeSiteSettings({ siteName: "আল-আহসান নামাজ পোর্টাল", primaryColor: "#4A90E2", logo: "/namaz-icon-192.png" });
    expect(s.siteName).toBe("HAFIZUL WAQT");
    expect(s.primaryColor).toBe("#0B6B57");
    expect(s.logo).toBe("/hw-icon-192.png");
  });
  it("uses the live site and the foundation website", () => {
    expect(SITE_URL).toBe("https://hafizul-waqt.vercel.app");
    expect(FOUNDATION_URL).toBe("https://alahsanfoundation.site");
  });

  it("returns complete defaults for empty or broken input", () => {
    for (const bad of [null, undefined, "x", 42, []]) {
      const s = sanitizeSiteSettings(bad);
      expect(s.siteName).toBe(DEFAULT_BRANDING.siteName);
      expect(s.heroSlides.length).toBeGreaterThan(0);
      expect(s.faqs.items.length).toBeGreaterThan(0);
    }
  });

  it("replaces leftover donation text and links", () => {
    const s = sanitizeSiteSettings({
      overview: "শীতবস্ত্র অনুদান দিন",
      heroSlides: [{ id: 1, heading: "এখনই অনুদান দিন", description: "x", buttonLabel: "অনুদান", buttonLink: "/donate", image: "" }],
      contact: { ctaButtonLink: "/campaigns" },
    });
    expect(s.overview).not.toMatch(/অনুদান|শীতবস্ত্র/);
    expect(JSON.stringify(s.heroSlides)).not.toMatch(/donate|অনুদান/);
    expect(s.contact.ctaButtonLink).not.toBe("/campaigns");
  });

  it("keeps what the admin wrote", () => {
    const s = sanitizeSiteSettings({ siteName: "আমার পোর্টাল", overview: "নামাজের সময়সূচি", primaryColor: "#2255aa" });
    expect(s.siteName).toBe("আমার পোর্টাল");
    expect(s.overview).toBe("নামাজের সময়সূচি");
    expect(s.primaryColor).toBe("#2255aa");
  });

  it("blocks unsafe links and images", () => {
    const s = sanitizeSiteSettings({
      overviewImage: "javascript:alert(1)",
      heroSlides: [{ id: 1, heading: "শিরোনাম", description: "বিবরণ", buttonLabel: "যান", buttonLink: "javascript:alert(1)", image: "http://insecure.example/a.jpg" }],
    });
    expect(s.overviewImage).not.toMatch(/javascript/);
    expect(s.heroSlides[0].buttonLink).not.toMatch(/javascript/);
    expect(s.heroSlides[0].image).not.toMatch(/^http:/);
  });

  it("drops blank reviews and questions the admin added but never filled", () => {
    const s = sanitizeSiteSettings({
      testimonials: { items: [{ id: 1, name: "রহিম", message: "খুব উপকারী" }, { id: 2, name: "", message: "" }] },
      faqs: { items: [{ id: 1, question: "প্রশ্ন?", answer: "উত্তর" }, { id: 2, question: "", answer: "" }] },
    });
    expect(s.testimonials.items).toHaveLength(1);
    expect(s.faqs.items).toHaveLength(1);
  });

  it("keeps team members with a name and lets the admin remove all of them", () => {
    expect(sanitizeSiteSettings({ about: { teamMembers: [] } }).about.teamMembers).toEqual([]);
    const s = sanitizeSiteSettings({ about: { teamMembers: [{ id: 1, name: "করিম", role: "সমন্বয়ক" }, { id: 2, name: "" }] } });
    expect(s.about.teamMembers.map((m) => m.name)).toEqual(["করিম"]);
  });

  it("fixes the stored foundation-name typo", () => {
    expect(sanitizeSiteSettings({ foundationName: "আল আহসান ফাউন্ডーション বাংলাদেশ" }).foundationName).toBe("আল আহসান ফাউন্ডেশন বাংলাদেশ");
  });
});
