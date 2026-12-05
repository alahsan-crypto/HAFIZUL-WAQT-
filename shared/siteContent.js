/**
 * Single source of truth for the public site content (home page, about,
 * contact, footer, menu labels) of HAFIZUL WAQT (حَافِظُ الْوَقْتِ).
 *
 * Used by BOTH the browser (src/context/BrandingContext.jsx) and the API
 * (api/lib/handler.js), so the defaults and the clean-up rules can never drift
 * apart again. Plain JavaScript with no imports so Vite, Vercel and Netlify can
 * all bundle it.
 */

import { BRAND, LEGACY_PRIMARY, isLegacyName } from "./brand.js";

export const SITE_URL = BRAND.url;
export const FOUNDATION_URL = "https://alahsanfoundation.site";
export const DEFAULT_LOGO = BRAND.logo;
export const DEFAULT_PRIMARY = BRAND.primary;

const MOSQUE_ABU_DHABI = "https://images.unsplash.com/photo-1584551246679-0daf3d275d0f?auto=format&fit=crop&w=1600&q=80";
const MOSQUE_MADINAH = "https://images.unsplash.com/photo-1591604129939-f1efa4d9f7fa?auto=format&fit=crop&w=1600&q=80";
const MOSQUE_KAABA = "https://images.unsplash.com/photo-1564769625905-50e93615e769?auto=format&fit=crop&w=1600&q=80";
export const DEFAULT_OVERVIEW_IMAGE = "https://images.unsplash.com/photo-1584551246679-0daf3d275d0f?auto=format&fit=crop&w=1200&q=80";

const FOUNDATION = "আল আহসান ফাউন্ডেশন বাংলাদেশ";
const PORTAL = BRAND.name;

export const DEFAULT_SLIDES = [
  {
    id: 1,
    image: MOSQUE_KAABA,
    foundationName: FOUNDATION,
    heading: PORTAL,
    description: "দৈনন্দিন ৫ ওয়াক্ত নামাজের নির্ভুল সময়সূচি, জামাতের ক্যালেন্ডার, ট্র্যাকার ও ওয়াক্তের রিমাইন্ডার।",
    buttonLabel: "আজকের নামাজের সময়সূচি",
    buttonLink: "/namaz",
  },
  {
    id: 2,
    image: MOSQUE_ABU_DHABI,
    foundationName: FOUNDATION,
    heading: "মসজিদের জামাতের ক্যালেন্ডার",
    description: "ওয়াক্ত শুরুর পর আপনার মসজিদে কখন জামাত, তা তারিখ অনুযায়ী এক জায়গায় দেখুন।",
    buttonLabel: "জামাতের সময় দেখুন",
    buttonLink: "/namaz/jamaat",
  },
  {
    id: 3,
    image: MOSQUE_MADINAH,
    foundationName: FOUNDATION,
    heading: "ব্যক্তিগত নামাজ ট্র্যাকার ও রিমাইন্ডার",
    description: "দৈনন্দিন নামাজ আদায়ের হিসাব রাখুন এবং সময়মতো নোটিফিকেশন পেয়ে জামাতে নামাজ আদায় করুন।",
    buttonLabel: "নামাজ ট্র্যাকার ব্যবহার করুন",
    buttonLink: "/namaz/tracker",
  },
];

// No made-up people by default: the admin adds the real committee from the admin panel.
export const DEFAULT_TEAM = [];

const MISSION_TEXT = "আল-আহসান নামাজ পোর্টাল হলো একটি সমন্বিত ও নির্ভরযোগ্য ডিজিটাল ইসলামিক প্ল্যাটফর্ম, যার মূল লক্ষ্য মুসলিমদের দৈনন্দিন ইবাদত ও নামাজের সময়নিষ্ঠতা সহজতর করা।\n\n• নির্ভুল নামাজের সময়সূচি: জেলা ও ভৌগোলিক অবস্থানের ভিত্তিতে বাংলাদেশের যেকোনো প্রান্তের নামাজের সুনির্দিষ্ট সময় প্রদান।\n• জামাতের ক্যালেন্ডার: মসজিদের তারিখভিত্তিক জামাতের সময়, অ্যাডমিন প্যানেল থেকে নিয়ন্ত্রিত।\n• ব্যক্তিগত নামাজ ট্র্যাকার ও রিপোর্ট: ৫ ওয়াক্ত নামাজ আদায়ের হিসাব এবং সাপ্তাহিক, মাসিক ও বার্ষিক রিপোর্ট।\n• ওয়াক্তের রিমাইন্ডার ও নোটিফিকেশন: ওয়াক্তে আজান, জামাত পর্যন্ত রিমাইন্ডার, পুশ নোটিফিকেশন ও ইমেইল।";

const OVERVIEW_TEXT = "আল-আহসান নামাজ পোর্টাল হলো আল আহসান ফাউন্ডেশন বাংলাদেশ-এর একটি দ্বীনি ও জনকল্যাণমূলক উদ্যোগ। এর মূল লক্ষ্য মুসলিম উম্মাহর দৈনন্দিন ৫ ওয়াক্ত নামাজের সময়নিষ্ঠতা, জামাতে নামাজ আদায় এবং সহজ ব্যক্তিগত নামাজ ট্র্যাকিং নিশ্চিত করা।\n\n• নির্ভুল নামাজের সময়সূচি: জেলা ও ভৌগোলিক অবস্থানের ভিত্তিতে বাংলাদেশের যেকোনো প্রান্তের নামাজের সুনির্দিষ্ট সময় প্রদান।\n• জামাতের ক্যালেন্ডার: মসজিদের তারিখভিত্তিক জামাতের সময়, অ্যাডমিন প্যানেল থেকে নিয়ন্ত্রিত।\n• ব্যক্তিগত নামাজ ট্র্যাকার: ৫ ওয়াক্ত নামাজ আদায়ের সঠিক হিসাব ও সাপ্তাহিক ইবাদত পর্যালোচনার সুবিধা।\n• ওয়াক্তের রিমাইন্ডার ও নোটিফিকেশন: প্রতিটি ওয়াক্তে আজান ও জামাত পর্যন্ত রিমাইন্ডারের মাধ্যমে সময়মতো জামাতে নামাজ আদায়ে সহায়তা।";

export const DEFAULT_ABOUT = {
  headerTitle: "আমাদের সম্পর্কে",
  headerSubtitle: "আল-আহসান নামাজ পোর্টালের লক্ষ্য, সেবা ও এর পেছনের উদ্দেশ্য সম্পর্কে জানুন।",
  missionTitle: "আমাদের লক্ষ্য ও বৈশিষ্ট্য",
  missionText1: MISSION_TEXT,
  missionText2: "আমরা বিশ্বাস করি, আধুনিক প্রযুক্তির সঠিক ব্যবহারে দৈনন্দিন ইবাদতের ব্যবস্থাপনা আরও সহজ, সুশৃঙ্খল ও সুন্দর করা সম্ভব।",
  missionImage: MOSQUE_MADINAH,
  visionTitle: "আমাদের স্বপ্ন",
  visionText: "এমন একটি সমন্বিত প্ল্যাটফর্ম যা প্রতিটি মুসলিমের দৈনন্দিন সঙ্গী হয়ে উঠবে এবং ইবাদতের সময়নিষ্ঠতা রক্ষায় ডিজিটাল মাধ্যম হিসেবে নির্ভরযোগ্য ভূমিকা পালন করবে।",
  ctaTitle: "আজই নামাজ পোর্টালে যুক্ত হোন",
  ctaSubtitle: "সময়মতো নামাজ আদায় ও ইবাদতের ধারাবাহিকতা রক্ষা করতে আমাদের বিভিন্ন সেবা ব্যবহার করুন।",
  ctaButtonText: "নামাজ পোর্টাল দেখুন",
  ctaButtonLink: "/namaz",
  teamSectionTitle: "আমাদের দলের সঙ্গে পরিচিত হোন",
  teamMembers: DEFAULT_TEAM,
};

export const DEFAULT_HOW_IT_WORKS = {
  title: "পোর্টালের প্রধান বৈশিষ্ট্যসমূহ",
  steps: [
    { id: 1, stepNumber: "১", title: "জেলা ও মসজিদ নির্বাচন", description: "রিমাইন্ডার পাতা থেকে আপনার জেলা ও মসজিদ বেছে নিন; সময়সূচি সেই অনুযায়ী দেখাবে।" },
    { id: 2, stepNumber: "২", title: "নির্ভুল সময়সূচি", description: "ফজর, জোহর, আসর, মাগরিব ও এশার ওয়াক্ত এবং সাহরি-ইফতারের সময় জানুন।" },
    { id: 3, stepNumber: "৩", title: "জামাতের ক্যালেন্ডার", description: "অ্যাডমিনের ঠিক করা তারিখভিত্তিক জামাতের সময় দেখুন, ওয়াক্ত থেকে জামাত পর্যন্ত রিমাইন্ডার পান।" },
    { id: 4, stepNumber: "৪", title: "ট্র্যাকার ও রিপোর্ট", description: "এক ট্যাপে নামাজের হিসাব রাখুন এবং সাপ্তাহিক, মাসিক ও বার্ষিক রিপোর্ট দেখুন।" },
  ],
  divisionsTitle: "সমগ্র বাংলাদেশে সেবা",
  divisionsSubtitle: "দেশের সকল বিভাগ ও জেলায় সুনির্দিষ্ট স্থানীয় সময়সূচি:",
  divisions: "ঢাকা, চট্টগ্রাম, সিলেট, খুলনা, রাজশাহী, বরিশাল, রংপুর, ময়মনসিংহ",
  flowchartImage: "",
};

// Sample reviews: replace them with real ones from the admin panel (section 7).
export const DEFAULT_TESTIMONIALS = {
  title: "ব্যবহারকারীদের অভিজ্ঞতা",
  items: [
    { id: 1, name: "মুহাম্মদ আব্দুল্লাহ", role: "নিয়মিত ব্যবহারকারী", image: "", location: "ঢাকা", title: "নির্ভুল সময় ও চমৎকার ট্র্যাকার",
      message: "আল-আহসান নামাজ পোর্টালের জামাতের ক্যালেন্ডার এবং নির্ভুল ওয়াক্তের সময়সূচি আমার দৈনন্দিন কাজে দারুণ সহায়ক হয়েছে। বিশেষ করে ট্র্যাকার ফিচারটি চমৎকার।" },
    { id: 2, name: "তানভীর হাসান", role: "ব্যবহারকারী", image: "", location: "সিলেট", title: "জামাতের আগে সময়মতো রিমাইন্ডার",
      message: "ওয়াক্ত শুরু হলে আজান আর জামাত পর্যন্ত রিমাইন্ডার পাওয়ায় মসজিদে জামাত ধরা অনেক সহজ হয়েছে।" },
    { id: 3, name: "মাহমুদুল হক", role: "ব্যবহারকারী", image: "", location: "চট্টগ্রাম", title: "মাসিক ক্যালেন্ডারের সহজ প্রিন্ট",
      message: "মাসিক নামাজের ক্যালেন্ডার এবং প্রিন্ট সুবিধাটি আমাদের স্থানীয় মসজিদের মুসল্লিদের সাথে শেয়ার করতে খুব সাহায্য করে।" },
  ],
};

export const DEFAULT_FAQS = {
  title: "সাধারণ জিজ্ঞাসা",
  items: [
    { id: 1, question: "নামাজের সময়সূচি কীভাবে হিসাব করা হয়?",
      answer: "নামাজের সময়সূচি আন্তর্জাতিকভাবে স্বীকৃত adhan জ্যোতির্বিজ্ঞান লাইব্রেরি ও ইসলামিক ফাউন্ডেশন বাংলাদেশের হিসাবপদ্ধতি সমন্বয় করে গণনা করা হয়। প্রয়োজনে অ্যাডমিন ওয়াক্তের সময় সংশোধন করতে পারেন।" },
    { id: 2, question: "জামাতের সময় কে ঠিক করেন?",
      answer: "মসজিদের জামাতের সময় ও তারিখভিত্তিক পরিবর্তন অ্যাডমিন প্যানেল থেকে ঠিক করা হয়। আপনি শুধু রিমাইন্ডারের অনুমতি দিন, বাকিটা নিজে থেকে চলবে।" },
    { id: 3, question: "নামাজ ট্র্যাকার ব্যবহার করতে কি অ্যাকাউন্ট খোলা বাধ্যতামূলক?",
      answer: "গেস্ট হিসেবে আপনি নামাজের সময় ও জামাতের ক্যালেন্ডার দেখতে পারবেন। তবে ট্র্যাকিং ডাটা, রিপোর্ট ও ইমেইল রিমাইন্ডারের জন্য বিনামূল্যে নিবন্ধন করুন।" },
    { id: 4, question: "ওয়াক্তের রিমাইন্ডার বা নোটিফিকেশন কীভাবে চালু করব?",
      answer: "মেনুর ‘রিমাইন্ডার’ পাতায় জেলা ও মসজিদ বেছে নিয়ে নোটিফিকেশনের অনুমতি দিন। ওয়াক্তে আজান ও জামাত পর্যন্ত রিমাইন্ডার নিজে থেকেই আসবে।" },
    { id: 5, question: "হানাফি না শাফেয়ি — আসরের হিসাব কোনটি?",
      answer: "আসরের হিসাব পদ্ধতি (হানাফি অথবা শাফেয়ি) অ্যাডমিন প্যানেল থেকে পুরো পোর্টালের জন্য নির্ধারণ করা হয়; ডিফল্ট হানাফি।" },
    { id: 6, question: "আল-আহসান নামাজ পোর্টাল ব্যবহারের জন্য কি কোনো ফি আছে?",
      answer: "না, আল আহসান ফাউন্ডেশন বাংলাদেশ-এর এই সেবাটি সম্পূর্ণ বিনামূল্যে এবং সবার জন্য উন্মুক্ত।" },
  ],
};

export const DEFAULT_CONTACT = {
  headerTitle: "যোগাযোগ",
  headerSubtitle: "আপনার যেকোনো প্রশ্ন, পরামর্শ বা মতামত জানাতে আমাদের সঙ্গে যোগাযোগ করুন।",
  formTitle: "যোগাযোগ করুন",
  formSubtitle: "নিচের ফর্মে আপনার বার্তা লিখুন, আমরা দ্রুত যোগাযোগ করার চেষ্টা করব।",
  phone: "+৮৮০ ১৩১২৫১৫৬৪৩",
  email: "alahsanfoundationbangladesh@gmail.com",
  address: "বাংলাদেশ",
  ctaTitle: "আজই নামাজ পোর্টালে যুক্ত হোন",
  ctaSubtitle: "সময়মতো নামাজ আদায় ও ইবাদতের ধারাবাহিকতা রক্ষা করতে আমাদের টুলস ব্যবহার করুন।",
  ctaButtonText: "নামাজ পোর্টাল দেখুন",
  ctaButtonLink: "/namaz",
  // Social links stay empty until the admin adds the foundation's real pages.
  facebookUrl: "",
  twitterUrl: "",
  instagramUrl: "",
  youtubeUrl: "",
  linkedinUrl: "",
  footerDescription: "আল-আহসান নামাজ পোর্টাল — দৈনন্দিন নামাজের নির্ভুল সময়সূচি, জামাতের ক্যালেন্ডার, নামাজ ট্র্যাকার ও ওয়াক্তের রিমাইন্ডার সুবিধা।",
  quickLinksTitle: "নামাজ পোর্টাল",
  contactInfoTitle: "যোগাযোগের ঠিকানা",
  helplineLabel: "হেল্পলাইন",
  copyrightText: "কপিরাইট © 2026 · সর্বস্বত্ব সংরক্ষিত — আল-আহসান নামাজ পোর্টাল",
};

export const NAV_LABEL_KEYS = [
  "navHomeText", "navNamazText", "navCalendarText", "navJamaatText", "navTrackerText",
  "navReportText", "navRemindersText", "navFoundationText", "navAboutText", "navContactText",
];

export const DEFAULT_BRANDING = {
  siteName: PORTAL,
  foundationName: FOUNDATION,
  logo: DEFAULT_LOGO,
  primaryColor: DEFAULT_PRIMARY,
  overviewTitle: "আল আহসান ফাউন্ডেশন ও নামাজ পোর্টাল পরিচিতি",
  overview: OVERVIEW_TEXT,
  overviewImage: DEFAULT_OVERVIEW_IMAGE,
  overviewButtonText: "নামাজের সময়সূচি দেখুন",
  overviewButtonLink: "/namaz",
  navHomeText: "হোম",
  navNamazText: "আজকের সময়",
  navCalendarText: "ক্যালেন্ডার",
  navJamaatText: "জামাতের ক্যালেন্ডার",
  navTrackerText: "ট্র্যাকার",
  navReportText: "রিপোর্ট",
  navRemindersText: "রিমাইন্ডার",
  navFoundationText: "আমাদের ফাউন্ডেশন",
  navAboutText: "আমাদের সম্পর্কে",
  navContactText: "যোগাযোগ",
  sliderAutoplayDelay: 5,
  heroSlides: DEFAULT_SLIDES,
  about: DEFAULT_ABOUT,
  howItWorks: DEFAULT_HOW_IT_WORKS,
  testimonials: DEFAULT_TESTIMONIALS,
  faqs: DEFAULT_FAQS,
  contact: DEFAULT_CONTACT,
};

/* ------------------------------------------------------------------ */
/* Clean-up rules                                                      */
/* ------------------------------------------------------------------ */

// Text left over from the old donation / winter-clothes website.
const DONATION_RE = /অনুদান|শীতবস্ত্র|কম্বল|তহবিল|সাহায্য\s*করুন|মানবিক\s*সহায়তা|ভলান্টিয়ার|donation|donate|campaign|(^|[\s,।])দান([\s,।]|$)/i;
// Text about features that no longer exist (Qibla compass, the old settings page).
const REMOVED_FEATURE_RE = /কিবলা|qibla|কাবার\s*সরাসরি\s*দিক|\/namaz\/qibla|\/namaz\/settings|সেটিংস\s*ও\s*লোকেশন\s*পাতা/i;

export const hasDonationContent = (s) => typeof s === "string" && DONATION_RE.test(s);
export const hasRemovedFeature = (s) => typeof s === "string" && REMOVED_FEATURE_RE.test(s);
export const isStaleText = (s) => hasDonationContent(s) || hasRemovedFeature(s);
export const isPunctuationOnly = (s) => typeof s === "string" && /^[\s,.'"\-_।]*$/.test(s);

// Pictures of the old donation website (snowflake logo, winter volunteers, a grocery shelf).
const LEGACY_IMAGE_PARTS = [
  "Warm-Hearts-Initiative.png", "slide-1.webp", "flowchart-bangla.svg", "photo-1542838132-92c53300491e",
  "pexels-photo-6995106", "pexels-photo-6994891", "pexels-photo-6647010", "pexels-photo-14831638",
  "Downloader-La-", "DALL-E-2024-11-19",
  "data:image/webp;base64,UklGRtaeAQB", "data:image/webp;base64,UklGRnC/AQB",
];
// Avatars of the old template author used on the sample reviews.
const LEGACY_AVATAR_PARTS = ["2023-05-15-1.jpg", "pexels-photo-749091", "pexels-photo-7562076", "pexels-1844773-3426975"];

export const isLegacyImage = (src) => typeof src === "string" && LEGACY_IMAGE_PARTS.some((p) => src.includes(p));

const MAX_IMAGE = 3_000_000;
export const isValidImage = (value) => {
  if (!value) return true;
  if (typeof value !== "string" || value.length > MAX_IMAGE) return false;
  if (/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(value)) return true;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
};
const isSafeLink = (value) =>
  typeof value === "string" && ((value.startsWith("/") && !value.startsWith("//")) || /^https:\/\//i.test(value) || /^mailto:|^tel:/i.test(value));

const text = (v, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const keep = (v, fallback, max) => {
  const t = text(v, max);
  return t && !isPunctuationOnly(t) && !isStaleText(t) ? t : fallback;
};
const image = (v, fallback) => (v && isValidImage(v) && !isLegacyImage(v) ? v : fallback);
const link = (v, fallback) => {
  const t = text(v, 300);
  return t && isSafeLink(t) && !hasRemovedFeature(t) && !hasDonationContent(t) ? t : fallback;
};
// Fixes a typo that slipped into stored content: "ফাউন্ড" + Japanese katakana "ーション" instead of "েশন".
const fixTypos = (s) => (typeof s === "string" ? s.replace(/ফাউন্ড[\u3000-\u30ff\uff00-\uffef]+/g, "ফাউন্ডেশন") : s);

const list = (raw, defaults, mapItem, staleCheck) => {
  if (!Array.isArray(raw) || raw.length === 0) return defaults;
  return raw.slice(0, 30).map((item, i) => {
    const def = defaults[i % Math.max(defaults.length, 1)] || {};
    if (!item || typeof item !== "object") return def;
    if (staleCheck(item)) return { ...def, id: item.id || def.id || i + 1 };
    return mapItem(item, def, i);
  });
};

/**
 * Takes stored or submitted site settings and returns a complete, safe object:
 * every field present, nothing from the old donation site, no removed features,
 * only safe image and link values.
 */
export function sanitizeSiteSettings(input) {
  const val = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const d = DEFAULT_BRANDING;

  const siteNameRaw = fixTypos(text(val.siteName, 100));
  // The earlier product names now show the HAFIZUL WAQT identity.
  const siteName = !siteNameRaw || isLegacyName(siteNameRaw) || (siteNameRaw.includes("ফাউন্ডেশন") && !siteNameRaw.includes("নামাজ")) ? d.siteName : siteNameRaw;
  const foundationName = fixTypos(keep(val.foundationName, d.foundationName, 120));

  const out = {
    siteName,
    foundationName,
    logo: val.logo === "/namaz-icon-192.png" ? d.logo : image(val.logo, d.logo),
    primaryColor: /^#[0-9a-f]{6}$/i.test(val.primaryColor || "") && !LEGACY_PRIMARY.includes(String(val.primaryColor).toLowerCase()) ? val.primaryColor : d.primaryColor,
    overviewTitle: keep(val.overviewTitle, d.overviewTitle, 160),
    overview: keep(val.overview, d.overview, 4000),
    overviewImage: image(val.overviewImage, d.overviewImage),
    overviewButtonText: keep(val.overviewButtonText, d.overviewButtonText, 80),
    overviewButtonLink: link(val.overviewButtonLink, d.overviewButtonLink),
  };
  for (const k of NAV_LABEL_KEYS) out[k] = keep(val[k], d[k], 60);

  const delay = Number(val.sliderAutoplayDelay);
  out.sliderAutoplayDelay = Number.isFinite(delay) && delay >= 1 && delay <= 60 ? delay : 5;

  out.heroSlides = list(val.heroSlides, d.heroSlides, (s, def, i) => ({
    id: s.id || i + 1,
    image: image(s.image, def.image || MOSQUE_KAABA),
    foundationName: fixTypos(keep(s.foundationName, foundationName, 120)),
    heading: keep(s.heading, def.heading || PORTAL, 140),
    description: keep(s.description, def.description || "", 600),
    buttonLabel: keep(s.buttonLabel, def.buttonLabel || "নামাজের সময়সূচি", 80),
    buttonLink: link(s.buttonLink, def.buttonLink || "/namaz"),
  }), (s) => isStaleText(s.heading) || isStaleText(s.description) || isStaleText(s.buttonLabel) || isStaleText(s.buttonLink));

  const ra = val.about && typeof val.about === "object" ? val.about : {};
  const da = d.about;
  const rawTeam = Array.isArray(ra.teamMembers) ? ra.teamMembers : Array.isArray(val.teamMembers) ? val.teamMembers : da.teamMembers;
  out.about = {
    headerTitle: keep(ra.headerTitle, da.headerTitle, 140),
    headerSubtitle: keep(ra.headerSubtitle, da.headerSubtitle, 300),
    missionTitle: keep(ra.missionTitle, da.missionTitle, 160),
    missionText1: keep(ra.missionText1, da.missionText1, 4000),
    missionText2: keep(ra.missionText2, da.missionText2, 2000),
    missionImage: image(ra.missionImage, da.missionImage),
    visionTitle: keep(ra.visionTitle, da.visionTitle, 140),
    visionText: keep(ra.visionText, da.visionText, 2000),
    ctaTitle: keep(ra.ctaTitle, da.ctaTitle, 140),
    ctaSubtitle: keep(ra.ctaSubtitle, da.ctaSubtitle, 300),
    ctaButtonText: keep(ra.ctaButtonText, da.ctaButtonText, 80),
    ctaButtonLink: link(ra.ctaButtonLink, da.ctaButtonLink),
    teamSectionTitle: keep(ra.teamSectionTitle, da.teamSectionTitle, 140),
    teamMembers: rawTeam.slice(0, 30).filter((m) => m && typeof m === "object" && text(m.name, 100)).map((m, i) => ({
      id: m.id || i + 1,
      name: text(m.name, 100),
      role: text(m.role, 100),
      image: m.image && isValidImage(m.image) ? m.image : "",
      bio: hasDonationContent(m.bio) ? "" : text(m.bio, 600),
    })),
  };

  const rh = val.howItWorks && typeof val.howItWorks === "object" ? val.howItWorks : {};
  const dh = d.howItWorks;
  out.howItWorks = {
    title: keep(rh.title, dh.title, 140),
    steps: list(rh.steps, dh.steps, (s, def, i) => ({
      id: s.id || i + 1,
      stepNumber: text(s.stepNumber, 20) || def.stepNumber || String(i + 1),
      title: keep(s.title, def.title || "", 140),
      description: keep(s.description, def.description || "", 600),
    }), (s) => isStaleText(s.title) || isStaleText(s.description)),
    divisionsTitle: keep(rh.divisionsTitle, dh.divisionsTitle, 140),
    divisionsSubtitle: keep(rh.divisionsSubtitle, dh.divisionsSubtitle, 300),
    divisions: keep(rh.divisions, dh.divisions, 500),
    flowchartImage: image(rh.flowchartImage, dh.flowchartImage),
  };
  // "কার্যক্রমের বিভাগ / আমরা কাজ করছি" was the donation site's wording.
  if (/কার্যক্রম|কাজ\s*করছি/.test(out.howItWorks.divisionsTitle + out.howItWorks.divisionsSubtitle)) {
    out.howItWorks.divisionsTitle = dh.divisionsTitle;
    out.howItWorks.divisionsSubtitle = dh.divisionsSubtitle;
  }

  const rt = val.testimonials && typeof val.testimonials === "object" ? val.testimonials : {};
  out.testimonials = {
    title: keep(rt.title, d.testimonials.title, 140),
    items: list(rt.items, d.testimonials.items, (it, def, i) => ({
      id: it.id || i + 1,
      name: text(it.name, 100),
      role: text(it.role, 100),
      image: it.image && isValidImage(it.image) && !isLegacyImage(it.image) && !LEGACY_AVATAR_PARTS.some((p) => it.image.includes(p)) ? it.image : "",
      message: text(it.message, 1500),
      location: text(it.location, 80),
      title: text(it.title, 140),
    }), (it) => isStaleText(it.message) || isStaleText(it.title)).filter((it) => it.message && it.name),
  };
  if (!out.testimonials.items.length) out.testimonials.items = d.testimonials.items;

  const rf = val.faqs && typeof val.faqs === "object" ? val.faqs : {};
  out.faqs = {
    title: keep(rf.title, d.faqs.title, 140),
    items: list(rf.items, d.faqs.items, (it, def, i) => ({
      id: it.id || i + 1,
      question: text(it.question, 300),
      answer: text(it.answer, 2500),
    }), (it) => isStaleText(it.question) || isStaleText(it.answer)).filter((it) => it.question && it.answer),
  };
  if (!out.faqs.items.length) out.faqs.items = d.faqs.items;

  const rc = val.contact && typeof val.contact === "object" ? val.contact : {};
  const dc = d.contact;
  const social = (v) => (typeof v === "string" && /^https:\/\//i.test(v.trim()) && !/abnahid|xahid_420/i.test(v) ? v.trim().slice(0, 300) : "");
  out.contact = {
    headerTitle: keep(rc.headerTitle, dc.headerTitle, 140),
    headerSubtitle: keep(rc.headerSubtitle, dc.headerSubtitle, 300),
    formTitle: keep(rc.formTitle, dc.formTitle, 140),
    formSubtitle: keep(rc.formSubtitle, dc.formSubtitle, 300),
    phone: text(rc.phone, 40) || dc.phone,
    email: text(rc.email, 120) || dc.email,
    address: keep(rc.address, dc.address, 200),
    ctaTitle: keep(rc.ctaTitle, dc.ctaTitle, 140),
    ctaSubtitle: keep(rc.ctaSubtitle, dc.ctaSubtitle, 300),
    ctaButtonText: keep(rc.ctaButtonText, dc.ctaButtonText, 80),
    ctaButtonLink: link(rc.ctaButtonLink, dc.ctaButtonLink),
    facebookUrl: social(rc.facebookUrl),
    twitterUrl: social(rc.twitterUrl),
    instagramUrl: social(rc.instagramUrl),
    youtubeUrl: social(rc.youtubeUrl),
    linkedinUrl: social(rc.linkedinUrl),
    footerDescription: keep(rc.footerDescription, dc.footerDescription, 1000),
    quickLinksTitle: keep(rc.quickLinksTitle, dc.quickLinksTitle, 100),
    contactInfoTitle: keep(rc.contactInfoTitle, dc.contactInfoTitle, 100),
    helplineLabel: keep(rc.helplineLabel, dc.helplineLabel, 60),
    copyrightText: keep(rc.copyrightText, dc.copyrightText, 300),
    successMessage: keep(rc.successMessage, "আপনার বার্তা পাঠানো হয়েছে। ধন্যবাদ!", 200),
  };

  return out;
}
