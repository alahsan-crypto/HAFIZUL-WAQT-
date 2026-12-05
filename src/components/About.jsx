import { Link } from "react-router-dom";
import { useBranding } from "../context/BrandingContext";
import {
  isPunctuationOnly,
  formatMissionContent,
} from "../utils/textFormatters";
import "../index.css";

const DEFAULT_OVERVIEW_IMAGE = "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80";

const About = () => {
  const { settings } = useBranding();
  const about = settings.about || {};

  // 1. Title
  const rawTitle = settings.overviewTitle;
  const title =
    !rawTitle || isPunctuationOnly(rawTitle)
      ? about.missionTitle || "আল আহসান ফাউন্ডেশন ও নামাজ পোর্টাল পরিচিতি"
      : rawTitle;

  // 2. Button text & link
  const buttonText = settings.overviewButtonText || "নামাজের সময়সূচি দেখুন";
  const buttonLink = settings.overviewButtonLink || "/namaz";

  // 3. Text content
  let rawText = settings.overview;
  if (!rawText || isPunctuationOnly(rawText)) {
    rawText = about.missionText1 || "";
  }
  if (!rawText || isPunctuationOnly(rawText) || rawText.includes("অসহায়দের খাদ্য ও শীতবস্ত্র")) {
    rawText =
      "আল-আহসান নামাজ পোর্টাল হলো আল আহসান ফাউন্ডেশন বাংলাদেশ-এর একটি দ্বীনি ও জনকল্যাণমূলক উদ্যোগ। এর মূল লক্ষ্য মুসলিম উম্মাহর দৈনন্দিন ৫ ওয়াক্ত নামাজের সময়নিষ্ঠতা, জামাতে নামাজ আদায় এবং সহজ ব্যক্তিগত নামাজ ট্র্যাকিং নিশ্চিত করা।\n\n• নির্ভুল নামাজের সময়সূচি: জিপিএস ও ভৌগোলিক অবস্থানের ভিত্তিতে বাংলাদেশসহ সারা বিশ্বের যেকোনো প্রান্তের নামাজের সুনির্দিষ্ট সময় প্রদান।\n• জামাতের ক্যালেন্ডার: মসজিদের তারিখভিত্তিক জামাতের সময়, অ্যাডমিন প্যানেল থেকে নিয়ন্ত্রিত।\n• ব্যক্তিগত নামাজ ট্র্যাকার: ৫ ওয়াক্ত নামাজ আদায়ের সঠিক হিসাব ও সাপ্তাহিক ইবাদত পর্যালোচনার সুবিধা।\n• ওয়াক্তের রিমাইন্ডার ও নোটিফিকেশন: প্রতিটি ওয়াক্তের আগে পুশ নোটিফিকেশন ও অ্যালার্টের মাধ্যমে সময়মতো জামাতে নামাজ আদায়ে সহায়তা।";
  }

  const { intro, items } = formatMissionContent(rawText);
  const mosqueImage = settings.overviewImage || DEFAULT_OVERVIEW_IMAGE;

  return (
    <div
      className="card my-12 bg-white rounded-3xl p-6 sm:p-9 lg:p-12 border border-gray-100 shadow-sm transition-all duration-300"
      data-aos="fade-up"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center max-w-6xl mx-auto w-full">
        {/* Left Column: Information & Features */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          <div>
            <span className="inline-block px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-primary bg-primary/10 rounded-full mb-3">
              আমাদের লক্ষ্য ও পরিচিতি
            </span>
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-gray-900 leading-tight">
              {title}
            </h2>
          </div>

          {intro && (
            <p className="text-gray-700 leading-relaxed text-sm sm:text-base whitespace-pre-line bg-slate-50 p-4 sm:p-5 rounded-2xl border border-gray-200/70">
              {intro}
            </p>
          )}

          {items.length > 0 && (
            <div className="grid gap-3 my-1">
              {items.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 p-3 sm:p-3.5 rounded-xl bg-slate-50/70 border border-gray-100 transition-all hover:border-primary/40"
                >
                  <span className="mt-1.5 h-2 w-2 rounded-full bg-primary shrink-0 ring-4 ring-primary/20" />
                  <p className="text-gray-700 text-xs sm:text-sm leading-relaxed">
                    {item.title && (
                      <strong className="text-gray-900 font-semibold">
                        {item.title}:{" "}
                      </strong>
                    )}
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="card-actions pt-2">
            <Link
              to={buttonLink}
              className="btn bg-primary hover:bg-emerald-600 text-white shadow-sm border-none px-7 text-sm sm:text-base font-semibold rounded-xl transition"
            >
              {buttonText}
            </Link>
          </div>
        </div>

        {/* Right Column: Mosque Overview Image */}
        <div className="lg:col-span-5 w-full flex items-center justify-center">
          <div className="w-full relative rounded-2xl overflow-hidden shadow-md border border-gray-100 group">
            <img
              src={mosqueImage}
              alt={title}
              className="w-full h-72 sm:h-96 lg:h-[420px] object-cover group-hover:scale-105 transition-transform duration-500"
              loading="lazy"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent pointer-events-none" />
            <div className="absolute bottom-3 left-4 right-4 text-white text-xs font-medium drop-shadow bg-black/40 backdrop-blur-xs py-1 px-3 rounded-lg">
              {settings.foundationName || "আল আহসান ফাউন্ডেশন বাংলাদেশ"} · আল-আহসান নামাজ পোর্টাল
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default About;
