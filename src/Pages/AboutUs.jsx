import { Link } from "react-router-dom";
import { Helmet } from "react-helmet";
import { useBranding } from "../context/BrandingContext";
import { resolveMissionPhoto, formatMissionContent } from "../utils/textFormatters";

const AboutUs = () => {
  const { settings } = useBranding();
  const about = settings.about || {};
  const teamMembers = Array.isArray(about.teamMembers) && about.teamMembers.length > 0
    ? about.teamMembers
    : (Array.isArray(settings.teamMembers) ? settings.teamMembers : []);

  const rawMission = about.missionText1 || settings.overview || "আল-আহসান নামাজ পোর্টাল হলো একটি সমন্বিত ও নির্ভরযোগ্য ডিজিটাল ইসলামিক প্ল্যাটফর্ম, যার মূল লক্ষ্য মুসলিমদের দৈনন্দিন ইবাদত ও নামাজের সময়নিষ্ঠতা সহজতর করা।\n\n• নির্ভুল নামাজের সময়সূচি: জিপিএস ও ভৌগোলিক অবস্থানের ভিত্তিতে বাংলাদেশসহ সারা বিশ্বের যেকোনো প্রান্তের নামাজের সুনির্দিষ্ট সময় প্রদান।\n• আধুনিক টুলস ও ট্র্যাকার: জামাতের ক্যালেন্ডার, মাসিক নামাজের ক্যালেন্ডার এবং ব্যক্তিগত নামাজ ট্র্যাকিং ও সাপ্তাহিক বিশ্লেষণ সুবিধা।\n• ওয়াক্তের রিমাইন্ডার ও নোটিফিকেশন: প্রতিটি ওয়াক্তের আগে পুশ নোটিফিকেশন ও ইমেইল অ্যালার্টের মাধ্যমে সময়মতো জামাত ও নামাজ আদায়ে সহায়তা করা।\n• ধর্মীয় জ্ঞান ও ক্যালেন্ডার: হিজরি তারিখ সমন্বয়, সেহরি ও ইফতারের সময়সূচি এবং ইসলামিক গুরুত্বপূর্ণ দিনসমূহের তথ্য।";
  const { intro, items } = formatMissionContent(rawMission);
  const missionPhoto = resolveMissionPhoto(about.missionImage, settings.overviewImage);

  return (
    <div className="min-h-screen bg-gray-50">
      <Helmet><title>{about.headerTitle || "আমাদের সম্পর্কে"} - {settings.siteName}</title></Helmet>

      {/* Header Section */}
      <header className="bg-primary text-white py-10 rounded-2xl shadow-sm">
        <div className="container mx-auto px-4 text-center">
          <h1 className="text-3xl md:text-4xl font-bold">{about.headerTitle || "আমাদের সম্পর্কে"}</h1>
          <p className="mt-2 text-base md:text-lg text-emerald-100">
            {about.headerSubtitle || "আল-আহসান নামাজ পোর্টালের লক্ষ্য, সেবা ও এর পেছনের উদ্দেশ্য সম্পর্কে জানুন।"}
          </p>
        </div>
      </header>

      {/* Mission Section */}
      <section className="container mx-auto px-4 py-12 scroll-mt-24">
        <div className="flex flex-col md:flex-row items-center gap-8">
          <div className="md:w-1/2">
            <img
              src={missionPhoto}
              alt={about.missionTitle || "আমাদের লক্ষ্য ও বৈশিষ্ট্য"}
              className="object-cover object-center w-full md:h-[450px] rounded-2xl shadow-sm"
            />
          </div>
          <div className="md:w-1/2">
            <h2 className="text-2xl md:text-3xl font-semibold text-gray-800 mb-4">
              {about.missionTitle || "আমাদের লক্ষ্য ও বৈশিষ্ট্য"}
            </h2>
            {intro && (
              <p className="text-gray-600 leading-relaxed text-base lg:text-lg whitespace-pre-line">
                {intro}
              </p>
            )}
            {items.length > 0 && (
              <div className="space-y-3 mt-4">
                {items.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <span className="mt-2 h-2 w-2 rounded-full bg-primary shrink-0" />
                    <p className="text-gray-700 text-sm sm:text-base leading-relaxed">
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
            {about.missionText2 && (
              <p className="mt-4 text-gray-600 leading-relaxed">
                {about.missionText2}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Vision Section */}
      <section className="bg-white py-10 rounded-2xl border border-gray-100 shadow-sm my-6">
        <div className="container mx-auto px-4">
          <div className="text-center max-w-3xl mx-auto">
            <h2 className="text-2xl md:text-3xl font-semibold text-gray-800 mb-4">
              {about.visionTitle || "আমাদের স্বপ্ন"}
            </h2>
            <p className="text-gray-600 leading-relaxed text-base md:text-lg">
              {about.visionText || "এমন একটি সমন্বিত প্ল্যাটফর্ম যা প্রতিটি মুসলিমের দৈনন্দিন সঙ্গী হয়ে উঠবে এবং ইবাদতের সময়নিষ্ঠতা রক্ষায় ডিজিটাল মাধ্যম হিসেবে নির্ভরযোগ্য ভূমিকা পালন করবে।"}
            </p>
          </div>
        </div>
      </section>

      {/* Team Section */}
      {teamMembers.length > 0 && (
        <section className="container mx-auto px-4 py-12 scroll-mt-24">
          <h2 className="text-2xl md:text-3xl font-semibold text-gray-800 text-center mb-8">
            {about.teamSectionTitle || "আমাদের দলের সঙ্গে পরিচিত হোন"}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-8">
            {teamMembers.map((member, idx) => (
              <div key={member.id || idx} className="text-center p-6 bg-white rounded-2xl shadow-sm border border-gray-100 hover:shadow transition-shadow">
                <img
                  src={member.image || "https://i.ibb.co.com/XZdP5hF/2023-05-15-1.jpg"}
                  alt={member.name}
                  className="w-24 h-24 mx-auto rounded-full object-cover shadow"
                />
                <h3 className="mt-4 text-lg font-semibold text-gray-800">
                  {member.name}
                </h3>
                <p className="text-primary font-medium text-sm mt-1">{member.role}</p>
                {member.bio && <p className="text-gray-500 text-xs mt-2">{member.bio}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Call to Action */}
      <section className="bg-primary text-white py-10 rounded-2xl container mx-auto px-4 text-center my-8 shadow-sm">
        <h2 className="text-2xl md:text-3xl font-semibold">{about.ctaTitle || "আজই নামাজ পোর্টালে যুক্ত হোন"}</h2>
        <p className="mt-2 text-base md:text-lg text-emerald-100">
          {about.ctaSubtitle || "সময়মতো নামাজ আদায় ও ইবাদতের ধারাবাহিকতা রক্ষা করতে আমাদের বিভিন্ন সেবা ব্যবহার করুন।"}
        </p>
        <Link
          to={about.ctaButtonLink || "/namaz"}
          className="btn mt-4 px-6 py-3 bg-white text-primary rounded-lg shadow hover:bg-gray-100 font-semibold"
        >
          {about.ctaButtonText || "নামাজ পোর্টাল দেখুন"}
        </Link>
      </section>
    </div>
  );
};

export default AboutUs;
