import { useBranding } from "../context/BrandingContext";

const HowItWorks = () => {
  const { settings } = useBranding();
  const how = settings.howItWorks || {};
  const steps = Array.isArray(how.steps) && how.steps.length > 0 ? how.steps : [
    { id: 1, stepNumber: "১", title: "অবস্থান নির্ধারণ", description: "জিপিএস অথবা শহরের নাম নির্বাচন করে আপনার সঠিক অবস্থান সেট করুন।" },
    { id: 2, stepNumber: "২", title: "নির্ভুল সময়সূচি", description: "ফজর, জোহর, আসর, মাগরিব ও এশার ওয়াক্ত এবং সাহরি-ইফতারের সময় জানুন।" },
    { id: 3, stepNumber: "৩", title: "জামাতের ক্যালেন্ডার", description: "অ্যাডমিনের ঠিক করা তারিখভিত্তিক জামাতের সময় দেখুন, ওয়াক্ত থেকে জামাত পর্যন্ত রিমাইন্ডার পান।" },
    { id: 4, stepNumber: "৪", title: "ট্র্যাকার ও রিমাইন্ডার", description: "প্রতি ওয়াক্তের আগে নোটিফিকেশন পান এবং ব্যক্তিগত ট্র্যাকিং সংরক্ষণ করুন।" },
  ];

  const divisionsList = typeof how.divisions === "string"
    ? how.divisions.split(",").map((d) => d.trim()).filter(Boolean)
    : (Array.isArray(how.divisions) ? how.divisions : ["ঢাকা", "চট্টগ্রাম", "সিলেট", "খুলনা", "রাজশাহী", "বরিশাল", "রংপুর", "ময়মনসিংহ"]);

  return (
    <div
      className="bg-white my-16 rounded-3xl max-w-6xl mx-auto p-6 sm:p-9 border border-gray-100 shadow-sm"
      data-aos="fade-up"
    >
      {/* Heading */}
      <div className="text-center mb-10">
        <span className="inline-block px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-primary bg-primary/10 rounded-full mb-3">
          সহজ ব্যবহারের নির্দেশিকা
        </span>
        <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold text-gray-900">
          {how.title || "পোর্টালের প্রধান বৈশিষ্ট্যসমূহ"}
        </h2>
      </div>

      {/* 4 Steps Section (2-Color Theme: Blue & Slate/White) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-10">
        {steps.map((step, idx) => (
          <div
            key={step.id || idx}
            className="p-6 bg-slate-50 rounded-2xl border border-gray-100 text-center hover:border-primary/50 transition duration-200"
          >
            <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-primary/10 text-primary font-bold text-xl flex items-center justify-center">
              {step.stepNumber || (idx + 1)}
            </div>
            <h3 className="text-base sm:text-lg font-bold text-gray-800 mb-2">
              {step.title}
            </h3>
            <p className="text-gray-600 text-xs sm:text-sm leading-relaxed">
              {step.description}
            </p>
          </div>
        ))}
      </div>

      {/* Division Coverage Section (Clean 2-Color Design) */}
      <div className="bg-slate-50 p-6 sm:p-8 rounded-2xl border border-gray-100">
        <div className="max-w-2xl mb-5">
          <h3 className="text-lg sm:text-xl font-bold text-gray-900 mb-1">
            {how.divisionsTitle || "সমগ্র বাংলাদেশে সেবা"}
          </h3>
          <p className="text-gray-600 text-xs sm:text-sm">
            {how.divisionsSubtitle || "দেশের সকল বিভাগ ও জেলায় সুনির্দিষ্ট স্থানীয় সময়সূচি:"}
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-3 text-center">
          {divisionsList.map((div, i) => (
            <div
              key={i}
              className="py-3 px-2 bg-white rounded-xl border border-gray-200/80 shadow-xs hover:border-primary/60 hover:bg-emerald-50/20 transition font-medium text-gray-800 text-sm flex items-center justify-center gap-1.5"
            >
              <span className="w-2 h-2 rounded-full bg-primary shrink-0" />
              <span>{div}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default HowItWorks;
