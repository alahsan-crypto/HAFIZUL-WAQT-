import { useBranding } from "../context/BrandingContext";

const Faqs = () => {
  const { settings } = useBranding();
  const faqData = settings.faqs || {};
  const items = Array.isArray(faqData.items) && faqData.items.length > 0 ? faqData.items : [
    {
      id: 1,
      question: "নামাজের সময়সূচি কীভাবে নির্ধারিত হয়?",
      answer: "আপনার ডিভাইসের বর্তমান ভৌগোলিক অবস্থান (অক্ষাংশ ও দ্রাঘিমাংশ) এবং ইসলামিক ফাউন্ডেশন বাংলাদেশের নির্ভরযোগ্য হিসাবপদ্ধতি সমন্বয় করে সূক্ষ্মভাবে ওয়াক্তের সময়সূচি হিসাব করা হয়।",
    },
    {
      id: 2,
      question: "জামাতের রিমাইন্ডার কীভাবে কাজ করে?",
      answer: "ওয়াক্ত শুরু হলেই আজান বাজে ও নোটিফিকেশন আসে, তারপর জামাত শুরু হওয়া পর্যন্ত প্রতি ৫ মিনিট পর পর আবার মনে করিয়ে দেওয়া হয়। জামাতের সময় অ্যাডমিন প্যানেল থেকে ঠিক করা হয়।",
    },
    {
      id: 3,
      question: "নামাজ ট্র্যাকার ব্যবহার করতে কি অ্যাকাউন্ট প্রয়োজন?",
      answer: "গেস্ট হিসেবেও আপনি দৈনিক নামাজ ট্র্যাকিং ব্যবহার করতে পারেন। তবে আপনার ডাটা স্থায়ীভাবে সংরক্ষণ এবং যেকোনো ডিভাইস থেকে দেখতে বিনামূল্যে সাইন ইন করতে পারেন।",
    },
    {
      id: 4,
      question: "ওয়াক্তের নোটিফিকেশন বা রিমাইন্ডার কীভাবে চালু করব?",
      answer: "রিমাইন্ডার মেনু থেকে ব্রাউজার নোটিফিকেশন অনুমোদন করলেই প্রতিটি ওয়াক্তের নির্ধারিত সময় আগে স্বয়ংক্রিয় নোটিফিকেশন পেয়ে যাবেন।",
    },
    {
      id: 5,
      question: "আল আহসান নামাজ পোর্টাল ব্যবহারের জন্য কি কোনো ফি আছে?",
      answer: "না, আল আহসান ফাউন্ডেশন বাংলাদেশ-এর এই সেবাটি সম্পূর্ণ উন্মুক্ত, বিনামূল্যে এবং সবার ব্যবহারের জন্য নিবেদিত।",
    },
  ];

  return (
    <section className="my-16 max-w-4xl mx-auto px-4 sm:px-0">
      <div className="container mx-auto">
        <div className="text-center mb-8">
          <span className="inline-block px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-primary bg-primary/10 rounded-full mb-3">
            সচরাচর জিজ্ঞাসা
          </span>
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold text-gray-900">
            {faqData.title || "সাধারণ জিজ্ঞাসা"}
          </h2>
        </div>

        <div className="space-y-4">
          {items.map((item, idx) => (
            <div
              key={item.id || idx}
              className="collapse collapse-arrow bg-white shadow-xs border border-gray-100 rounded-2xl hover:border-primary/40 transition"
            >
              <input type="radio" name="my-accordion-2" defaultChecked={idx === 0} />
              <div className="collapse-title text-base sm:text-lg font-bold text-gray-800">
                {item.question}
              </div>
              <div className="collapse-content text-gray-600 leading-relaxed text-sm sm:text-base">
                <p>{item.answer}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default Faqs;
