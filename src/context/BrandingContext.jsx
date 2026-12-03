/* eslint-disable react/prop-types, react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import localforage from "localforage";
import { getApiUrl } from "../utils/apiConfig";

export const DEFAULT_SLIDES = [
  {
    id: 1,
    image: "https://images.unsplash.com/photo-1564769625905-50e93615e769?auto=format&fit=crop&w=1600&q=80",
    foundationName: "আল আহসান ফাউন্ডেশন বাংলাদেশ",
    heading: "আল-আহসান নামাজ পোর্টাল",
    description: "দৈনন্দিন ৫ ওয়াক্ত নামাজের নির্ভুল সময়সূচি, জামাতের ক্যালেন্ডার, ট্র্যাকার ও ওয়াক্তের রিমাইন্ডার।",
    buttonLabel: "আজকের নামাজের সময়সূচি",
    buttonLink: "/namaz",
  },
  {
    id: 2,
    image: "https://images.unsplash.com/photo-1584551246679-0daf3d275d0f?auto=format&fit=crop&w=1600&q=80",
    foundationName: "আল আহসান ফাউন্ডーション বাংলাদেশ",
    heading: "মসজিদের জামাতের ক্যালেন্ডার",
    description: "ওয়াক্ত শুরুর পর আপনার মসজিদে কখন জামাত, তা তারিখ অনুযায়ী এক জায়গায় দেখুন।",
    buttonLabel: "জামাতের সময় দেখুন",
    buttonLink: "/namaz/jamaat",
  },
  {
    id: 3,
    image: "https://images.unsplash.com/photo-1591604129939-f1efa4d9f7fa?auto=format&fit=crop&w=1600&q=80",
    foundationName: "আল আহসান ফাউন্ডেশন বাংলাদেশ",
    heading: "ব্যক্তিগত নামাজ ট্র্যাকার ও রিমাইন্ডার",
    description: "দৈনন্দিন নামাজ আদায়ের হিসাব রাখুন এবং সময়মতো নোটিফিকেশন পেয়ে জামাতে নামাজ আদায় করুন।",
    buttonLabel: "নামাজ ট্র্যাকার ব্যবহার করুন",
    buttonLink: "/namaz/tracker",
  },
];

export const DEFAULT_TEAM = [
  {
    id: 1,
    name: "আব্দুল জব্বার আল নাহিদ",
    role: "প্রতিষ্ঠাতা ও নির্বাহী পরিচালক",
    image: "https://i.ibb.co.com/XZdP5hF/2023-05-15-1.jpg",
    bio: "আল আহসান ফাউন্ডেশনের প্রতিষ্ঠাতা ও প্রধান নির্বাহী।",
  },
];

export const DEFAULT_ABOUT = {
  headerTitle: "আমাদের সম্পর্কে",
  headerSubtitle: "আল-আহসান নামাজ পোর্টালের লক্ষ্য, সেবা ও এর পেছনের উদ্দেশ্য সম্পর্কে জানুন।",
  missionTitle: "আমাদের লক্ষ্য ও বৈশিষ্ট্য",
  missionText1: "আল-আহসান নামাজ পোর্টাল হলো একটি সমন্বিত ও নির্ভরযোগ্য ডিজিটাল ইসলামিক প্ল্যাটফর্ম, যার মূল লক্ষ্য মুসলিমদের দৈনন্দিন ইবাদত ও নামাজের সময়নিষ্ঠতা সহজতর করা।\n\n• নির্ভুল নামাজের সময়সূচি: জিপিএস ও ভৌগোলিক অবস্থানের ভিত্তিতে বাংলাদেশসহ সারা বিশ্বের যেকোনো প্রান্তের নামাজের সুনির্দিষ্ট সময় প্রদান।\n• আধুনিক টুলস ও ট্র্যাকার: জামাতের ক্যালেন্ডার, মাসিক নামাজের ক্যালেন্ডার এবং ব্যক্তিগত নামাজ ট্র্যাকিং ও সাপ্তাহিক বিশ্লেষণ সুবিধা।\n• ওয়াক্তের রিমাইন্ডার ও নোটিফিকেশন: প্রতিটি ওয়াক্তের আগে পুশ নোটিফিকেশন ও ইমেইল অ্যালার্টের মাধ্যমে সময়মতো জামাত ও নামাজ আদায়ে সহায়তা করা।\n• ধর্মীয় জ্ঞান ও ক্যালেন্ডার: হিজরি তারিখ সমন্বয়, সেহরি ও ইফতারের সময়সূচি এবং ইসলামিক গুরুত্বপূর্ণ দিনসমূহের তথ্য।",
  missionText2: "আমরা বিশ্বাস করি, আধুনিক প্রযুক্তির সঠিক ব্যবহারে দৈনন্দিন ইবাদতের ব্যবস্থাপনা আরও সহজ, সুশৃঙ্খল ও সুন্দর করা সম্ভব।",
  missionImage: "https://i.ibb.co.com/hFKT7MM/pexels-photo-6995106.webp",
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
    {
      id: 1,
      stepNumber: "১",
      title: "অবস্থান নির্ধারণ",
      description: "জিপিএস অথবা শহরের নাম নির্বাচন করে আপনার সঠিক অবস্থান সেট করুন।",
    },
    {
      id: 2,
      stepNumber: "২",
      title: "নির্ভুল সময়সূচি",
      description: "ফজর, জোহর, আসর, মাগরিব ও এশার ওয়াক্ত এবং সাহরি-ইফতারের সময় জানুন।",
    },
    {
      id: 3,
      stepNumber: "৩",
      title: "জামাতের ক্যালেন্ডার",
      description: "অ্যাডমিনের ঠিক করা তারিখভিত্তিক জামাতের সময় দেখুন, ওয়াক্ত থেকে জামাত পর্যন্ত রিমাইন্ডার পান।",
    },
    {
      id: 4,
      stepNumber: "৪",
      title: "ট্র্যাকার ও রিমাইন্ডার",
      description: "প্রতি ওয়াক্তের আগে নোটিফিকেশন পান এবং ব্যক্তিগত ট্র্যাকিং সংরক্ষণ করুন।",
    },
  ],
  divisionsTitle: "সমগ্র বাংলাদেশে সেবা",
  divisionsSubtitle: "দেশের সকল বিভাগ ও জেলায় সুনির্দিষ্ট স্থানীয় সময়সূচি:",
  divisions: "ঢাকা, চট্টগ্রাম, সিলেট, খুলনা, রাজশাহী, বরিশাল, রংপুর, ময়মনসিংহ",
  flowchartImage: "/flowchart-bangla.svg",
};

export const DEFAULT_TESTIMONIALS = {
  title: "ব্যবহারকারীদের অভিজ্ঞতা",
  items: [
    {
      id: 1,
      name: "মুহাম্মদ আব্দুল্লাহ",
      role: "নিয়মিত ব্যবহারকারী",
      image: "https://i.ibb.co.com/XZdP5hF/2023-05-15-1.jpg",
      message:
        "আল-আহসান নামাজ পোর্টালের জামাতের ক্যালেন্ডার এবং নির্ভুল ওয়াক্তের সময়সূচি আমার দৈনন্দিন কাজে দারুণ সহায়ক হয়েছে। বিশেষ করে ট্র্যাকার ফিচারটি চমৎকার।",
      location: "ঢাকা",
      title: "নির্ভুল সময় ও চমৎকার ট্র্যাকার",
    },
    {
      id: 2,
      name: "তানভীর হাসান",
      role: "ব্যবহারকারী",
      image: "https://i.ibb.co.com/931fDV3/pexels-photo-749091.webp",
      message:
        "ভ্রমণের সময়ও স্থানীয় নামাজের সময়সূচি জানার জন্য এই পোর্টালটি অত্যন্ত নির্ভরযোগ্য। নোটিফিকেশন সিস্টেমটিও নিখুঁত।",
      location: "সিলেট",
      title: "ভ্রমণে সময়সূচির নির্ভরতা",
    },
    {
      id: 3,
      name: "মাহমুদুল হক",
      role: "ব্যবহারকারী",
      image: "https://i.ibb.co.com/B67Ggd1/pexels-photo-7562076.webp",
      message:
        "মাসিক নামাজের ক্যালেন্ডার এবং প্রিন্ট সুবিধাটি আমাদের স্থানীয় মসজিদের মুসল্লিদের সাথে শেয়ার করতে খুব সাহায্য করে।",
      location: "চট্টগ্রাম",
      title: "মাসিক ক্যালেন্ডারের সহজ প্রিন্ট",
    },
    {
      id: 4,
      name: "শফিকুল ইসলাম",
      role: "ব্যবহারকারী",
      image: "https://i.ibb.co.com/tZc6dPW/pexels-1844773-3426975.webp",
      message:
        "হানাফি ও শাফেয়ি আসরের ওয়াক্ত নির্ধারণের সুযোগ থাকায় যেকেউ নিজের পদ্ধতি অনুযায়ী সঠিক সময়ে নামাজ আদায় করতে পারে।",
      location: "রাজশাহী",
      title: "সহজ সেটিংস ও পদ্ধতি নির্বাচন",
    },
  ],
};

export const DEFAULT_FAQS = {
  title: "সাধারণ জিজ্ঞাসা",
  items: [
    {
      id: 1,
      question: "নামাজের সময়সূচি কীভাবে হিসাব করা হয়?",
      answer: "নামাজের সময়সূচি আন্তর্জাতিকভাবে স্বীকৃত adhan জ্যোতির্বিজ্ঞান লাইব্রেরি ও ইসলামিক ফাউন্ডেশন বাংলাদেশের হিসাবপদ্ধতি সমন্বয় করে সূক্ষ্মভাবে গণনা করা হয়।",
    },
    {
      id: 2,
      question: "জামাতের সময় কে ঠিক করেন?",
      answer: "মসজিদের জামাতের সময় ও তারিখভিত্তিক পরিবর্তন অ্যাডমিন প্যানেল থেকে ঠিক করা হয়। আপনি শুধু রিমাইন্ডারের অনুমতি দিন, বাকিটা নিজে থেকে চলবে।",
    },
    {
      id: 3,
      question: "নামাজ ট্র্যাকার ব্যবহার করতে কি অ্যাকাউন্ট খোলা বাধ্যতামূলক?",
      answer: "গেস্ট হিসেবে আপনি নামাজের সময় ও জামাতের ক্যালেন্ডার দেখতে পারবেন। তবে ট্র্যাকিং ডাটা ও ব্যক্তিগত স্ট্রিক সংরক্ষণ করতে বিনামূল্যে নিবন্ধন করতে পারেন।",
    },
    {
      id: 4,
      question: "ওয়াক্তের রিমাইন্ডার বা নোটিফিকেশন কীভাবে চালু করব?",
      answer: "রিমাইন্ডার পাতা থেকে ব্রাউজার পুশ নোটিফিকেশন অথবা ইমেইল রিমাইন্ডার চালু করতে পারেন। ওয়াক্তের কত মিনিট আগে নোটিফিকেশন চান তাও নির্ধারণ করা যায়।",
    },
    {
      id: 5,
      question: "হানাফি ও শাফেয়ি আসরের ওয়াক্ত পরিবর্তন করা যায় কি?",
      answer: "হ্যাঁ, সেটিংস ও লোকেশন পাতা থেকে আসরের হিসাব পদ্ধতি (হানাফি অথবা শাফেয়ি) খুব সহজেই পছন্দ অনুযায়ী পরিবর্তন করা যায়।",
    },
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
  facebookUrl: "https://www.facebook.com/abnahidagency",
  twitterUrl: "https://twitter.com/xahid_420",
  instagramUrl: "https://www.instagram.com/abnahidseo",
  youtubeUrl: "",
  linkedinUrl: "",
  footerDescription: "আল-আহসান নামাজ পোর্টাল — দৈনন্দিন নামাজের নির্ভুল সময়সূচি, জামাতের ক্যালেন্ডার, নামাজ ট্র্যাকার ও ওয়াক্তের রিমাইন্ডার সুবিধা।",
  quickLinksTitle: "দ্রুত লিংক",
  contactInfoTitle: "যোগাযোগের ঠিকানা",
  helplineLabel: "হেল্পলাইন",
  copyrightText: "কপিরাইট © 2026 · সর্বস্বত্ব সংরক্ষিত — আল-আহসান নামাজ পোর্টাল",
};

export const DEFAULT_BRANDING = {
  siteName: "আল-আহসান নামাজ পোর্টাল",
  foundationName: "আল আহসান ফাউন্ডেশন বাংলাদেশ",
  logo: "/namaz-icon-192.png",
  primaryColor: "#4A90E2",
  overviewTitle: "আল আহসান ফাউন্ডেশন ও নামাজ পোর্টাল পরিচিতি",
  overview: "আল-আহসান নামাজ পোর্টাল হলো আল আহসান ফাউন্ডেশন বাংলাদেশ-এর একটি দ্বীনি ও জনকল্যাণমূলক উদ্যোগ। এর মূল লক্ষ্য মুসলিম উম্মাহর দৈনন্দিন ৫ ওয়াক্ত নামাজের সময়নিষ্ঠতা, জামাতে নামাজ আদায় এবং সহজ ব্যক্তিগত নামাজ ট্র্যাকিং নিশ্চিত করা।\n\n• নির্ভুল নামাজের সময়সূচি: জিপিএস ও ভৌগোলিক অবস্থানের ভিত্তিতে বাংলাদেশসহ সারা বিশ্বের যেকোনো প্রান্তের নামাজের সুনির্দিষ্ট সময় প্রদান।\n• জামাতের ক্যালেন্ডার: মসজিদের তারিখভিত্তিক জামাতের সময়, অ্যাডমিন প্যানেল থেকে নিয়ন্ত্রিত।\n• ব্যক্তিগত নামাজ ট্র্যাকার: ৫ ওয়াক্ত নামাজ আদায়ের সঠিক হিসাব ও সাপ্তাহিক ইবাদত পর্যালোচনার সুবিধা।\n• ওয়াক্তের রিমাইন্ডার ও নোটিফিকেশন: প্রতিটি ওয়াক্তের আগে পুশ নোটিফিকেশন ও অ্যালার্টের মাধ্যমে সময়মতো জামাতে নামাজ আদায়ে সহায়তা।",
  overviewImage: "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80",
  overviewButtonText: "নামাজের সময়সূচি দেখুন",
  overviewButtonLink: "/namaz",
  navHomeText: "হোম",
  navNamazText: "আজকের সময়",
  navCalendarText: "ক্যালেন্ডার",
  navJamaatText: "জামাতের ক্যালেন্ডার",
  navTrackerText: "ট্র্যাকার",
  navRemindersText: "রিমাইন্ডার",
  navSettingsText: "লোকেশন ও সেটিংস",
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

export const STORAGE_KEYS = {
  SETTINGS: "alahsan-branding-settings",
};

const isPunctuationOnly = (str) => typeof str === "string" && /^[\s,.'"\-_।]*$/.test(str);
const isTextScreenshotData = (str) =>
  typeof str === "string" &&
  (str.startsWith("data:image/webp;base64,UklGRtaeAQB") ||
   str.startsWith("data:image/webp;base64,UklGRnC/AQB"));

export const hasDonationContent = (str) => {
  if (!str || typeof str !== "string") return false;
  return /অনুদান|শীতবস্ত্র|কম্বল|তহবিল|সাহায্য\s*করুন|donation|donate|campaign/i.test(str);
};

const mergeWithDefaults = (parsed) => {
  if (!parsed || typeof parsed !== "object") return DEFAULT_BRANDING;

  const rawOverviewTitle = parsed.overviewTitle;
  const safeOverviewTitle =
    !rawOverviewTitle || isPunctuationOnly(rawOverviewTitle) || hasDonationContent(rawOverviewTitle)
      ? DEFAULT_BRANDING.overviewTitle
      : rawOverviewTitle;

  const rawOverview = parsed.overview;
  const safeOverview =
    !rawOverview || isPunctuationOnly(rawOverview) || hasDonationContent(rawOverview)
      ? DEFAULT_BRANDING.overview
      : rawOverview;

  const safeOverviewImage = (!parsed.overviewImage || isTextScreenshotData(parsed.overviewImage))
    ? DEFAULT_BRANDING.overviewImage
    : parsed.overviewImage;

  const safeMissionImage = (!parsed.about?.missionImage || isTextScreenshotData(parsed.about?.missionImage))
    ? DEFAULT_ABOUT.missionImage
    : parsed.about.missionImage;

  const safeSiteName =
    !parsed.siteName || (parsed.siteName.includes("ফাউন্ডেশন") && !parsed.siteName.includes("নামাজ"))
      ? DEFAULT_BRANDING.siteName
      : parsed.siteName;

  const safeFoundationName = parsed.foundationName || DEFAULT_BRANDING.foundationName;

  // Hero slides check
  let safeSlides = DEFAULT_SLIDES;
  if (Array.isArray(parsed.heroSlides) && parsed.heroSlides.length > 0) {
    const hasDonation = parsed.heroSlides.some((s) =>
      hasDonationContent(s.heading) || hasDonationContent(s.description) || s.buttonLink?.includes("donate")
    );
    if (!hasDonation) {
      safeSlides = parsed.heroSlides.map((s, idx) => ({
        ...s,
        image: s.image || DEFAULT_SLIDES[idx % DEFAULT_SLIDES.length].image,
        foundationName: s.foundationName || safeFoundationName,
      }));
    }
  }

  // HowItWorks steps check
  let safeHowItWorks = DEFAULT_HOW_IT_WORKS;
  if (parsed.howItWorks && typeof parsed.howItWorks === "object") {
    let steps = DEFAULT_HOW_IT_WORKS.steps;
    if (Array.isArray(parsed.howItWorks.steps) && parsed.howItWorks.steps.length > 0) {
      const hasDonation = parsed.howItWorks.steps.some((st) =>
        hasDonationContent(st.title) || hasDonationContent(st.description)
      );
      if (!hasDonation) {
        steps = parsed.howItWorks.steps;
      }
    }
    safeHowItWorks = {
      ...DEFAULT_HOW_IT_WORKS,
      ...parsed.howItWorks,
      title: (!parsed.howItWorks.title || hasDonationContent(parsed.howItWorks.title)) ? DEFAULT_HOW_IT_WORKS.title : parsed.howItWorks.title,
      steps,
    };
  }

  // Testimonials check
  let safeTestimonials = DEFAULT_TESTIMONIALS;
  if (parsed.testimonials && typeof parsed.testimonials === "object") {
    let items = DEFAULT_TESTIMONIALS.items;
    if (Array.isArray(parsed.testimonials.items) && parsed.testimonials.items.length > 0) {
      const hasDonation = parsed.testimonials.items.some((it) =>
        hasDonationContent(it.message) || hasDonationContent(it.title)
      );
      if (!hasDonation) items = parsed.testimonials.items;
    }
    safeTestimonials = {
      ...DEFAULT_TESTIMONIALS,
      ...parsed.testimonials,
      title: parsed.testimonials.title || DEFAULT_TESTIMONIALS.title,
      items,
    };
  }

  // FAQs check
  let safeFaqs = DEFAULT_FAQS;
  if (parsed.faqs && typeof parsed.faqs === "object") {
    let items = DEFAULT_FAQS.items;
    if (Array.isArray(parsed.faqs.items) && parsed.faqs.items.length > 0) {
      const hasDonation = parsed.faqs.items.some((it) =>
        hasDonationContent(it.question) || hasDonationContent(it.answer)
      );
      if (!hasDonation) items = parsed.faqs.items;
    }
    safeFaqs = {
      ...DEFAULT_FAQS,
      ...parsed.faqs,
      title: parsed.faqs.title || DEFAULT_FAQS.title,
      items,
    };
  }

  return {
    ...DEFAULT_BRANDING,
    ...parsed,
    siteName: safeSiteName,
    foundationName: safeFoundationName,
    overviewTitle: safeOverviewTitle,
    overview: safeOverview,
    overviewImage: safeOverviewImage,
    overviewButtonText: parsed.overviewButtonText || DEFAULT_BRANDING.overviewButtonText,
    overviewButtonLink: parsed.overviewButtonLink || DEFAULT_BRANDING.overviewButtonLink,
    heroSlides: safeSlides,
    about: {
      ...DEFAULT_ABOUT,
      ...(parsed.about || {}),
      missionTitle: (!parsed.about?.missionTitle || isPunctuationOnly(parsed.about?.missionTitle) || hasDonationContent(parsed.about?.missionTitle)) ? DEFAULT_ABOUT.missionTitle : parsed.about.missionTitle,
      missionText1: (!parsed.about?.missionText1 || isPunctuationOnly(parsed.about?.missionText1) || hasDonationContent(parsed.about?.missionText1)) ? DEFAULT_ABOUT.missionText1 : parsed.about.missionText1,
      missionImage: safeMissionImage,
      teamMembers: Array.isArray(parsed.about?.teamMembers)
        ? parsed.about.teamMembers
        : (Array.isArray(parsed.teamMembers) ? parsed.teamMembers : DEFAULT_TEAM),
    },
    howItWorks: safeHowItWorks,
    testimonials: safeTestimonials,
    faqs: safeFaqs,
    contact: {
      ...DEFAULT_CONTACT,
      ...(parsed.contact || {}),
    },
  };
};

const hasCachedSettings = () => {
  if (typeof window === "undefined") return true;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    return Boolean(raw && raw.length > 10);
  } catch {
    return true;
  }
};

const loadInitialSettings = () => {
  if (typeof window === "undefined") return DEFAULT_BRANDING;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (raw) {
      const parsed = JSON.parse(raw);
      return mergeWithDefaults(parsed);
    }
  } catch (e) {
    console.warn("Failed reading saved settings from storage:", e);
  }
  return DEFAULT_BRANDING;
};

const BrandingContext = createContext(null);

export function BrandingProvider({ children }) {
  const [settings, setSettings] = useState(loadInitialSettings);
  const [isInitialLoading, setIsInitialLoading] = useState(() => !hasCachedSettings());

  useEffect(() => {
    let active = true;
    let serverSettingsLoaded = false;

    const safetyTimer = setTimeout(() => {
      if (active) setIsInitialLoading(false);
    }, 2500);

    localforage.getItem(STORAGE_KEYS.SETTINGS).then((saved) => {
      if (active && !serverSettingsLoaded && saved && typeof saved === "object") {
        setSettings(mergeWithDefaults(saved));
      }
    }).catch(() => {});

    fetch(getApiUrl("public-settings"), { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => {
        if (active && value && typeof value === "object" && Object.keys(value).length > 0) {
          serverSettingsLoaded = true;
          const next = mergeWithDefaults(value);
          setSettings(next);
          try { localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(next)); } catch { /* ignore */ }
          localforage.setItem(STORAGE_KEYS.SETTINGS, next).catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsInitialLoading(false);
      });

    return () => {
      active = false;
      clearTimeout(safetyTimer);
    };
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty("--site-primary", settings.primaryColor || "#4A90E2");
    document.documentElement.lang = "bn";
    document.title = settings.siteName || "আল-আহসান নামাজ পোর্টাল";
  }, [settings.primaryColor, settings.siteName]);

  const saveSettings = async (next) => {
    const merged = mergeWithDefaults(next);

    setSettings(merged);
    try { localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(merged)); } catch (e) {
      console.warn("localStorage quota exceeded or error:", e);
    }
    try { await localforage.setItem(STORAGE_KEYS.SETTINGS, merged); } catch (e) {
      console.warn("IndexedDB save failed:", e);
    }

    try {
      let token = "";
      let adminEmail = "alahsanfoundationbangladesh@gmail.com";
      try {
        const sessionRaw = localStorage.getItem("ahf_user_session");
        if (sessionRaw) {
          const sessionObj = JSON.parse(sessionRaw);
          if (sessionObj?.token) token = sessionObj.token;
          if (sessionObj?.email) adminEmail = sessionObj.email;
        }
      } catch { /* ignore */ }

      const headers = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      if (adminEmail) headers["x-admin-email"] = adminEmail;

      const res = await fetch(getApiUrl("save-content"), {
        method: "POST",
        headers,
        body: JSON.stringify({
          key: "settings",
          content: merged,
          adminEmail,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error || `Server save failed with HTTP ${res.status}`);
      }

      const verifyRes = await fetch(getApiUrl("public-settings"), { cache: "no-store" });
      if (verifyRes.ok) {
        const canonical = await verifyRes.json();
        if (canonical && typeof canonical === "object") {
          const finalMerged = mergeWithDefaults(canonical);
          setSettings(finalMerged);
          try { localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(finalMerged)); } catch { /* ignore */ }
          localforage.setItem(STORAGE_KEYS.SETTINGS, finalMerged).catch(() => {});
        }
      }
    } catch (err) {
      console.error("Critical: Could not sync settings to server:", err);
      throw err;
    }
  };

  const value = useMemo(
    () => ({
      settings,
      saveSettings,
      isInitialLoading,
    }),
    [settings, isInitialLoading]
  );

  if (isInitialLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 text-gray-800">
        <div className="flex flex-col items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-[#1da1f2] to-[#0e71c8] flex items-center justify-center shadow-lg text-white">
            <svg className="w-8 h-8 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
            </svg>
          </div>
          <div className="text-center">
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">আল-আহসান নামাজ পোর্টাল</h2>
            <p className="text-xs text-gray-500 mt-1">তথ্য লোড হচ্ছে...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <BrandingContext.Provider value={value}>
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding() {
  const ctx = useContext(BrandingContext);
  if (!ctx) {
    throw new Error("useBranding must be used within BrandingProvider");
  }
  return ctx;
}
