import { IoCallOutline, IoLocationOutline } from "react-icons/io5";
import { MdOutlineMarkEmailUnread } from "react-icons/md";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet";
import { useBranding } from "../context/BrandingContext";
import toast from "react-hot-toast";
import { useContext, useState } from "react";
import { getSupabaseClient } from "../supabaseClient";
import { AuthContext } from "../context/AuthProvider";

const EMPTY = { name: "", email: "", phone: "", message: "", website: "" };

const Contact = () => {
  const { settings } = useBranding();
  const { user } = useContext(AuthContext);
  const contact = settings.contact || {};
  const [form, setForm] = useState(EMPTY);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // Messages are stored in Supabase (contact_messages) and read in /admin.
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (form.website) return; // hidden field: only bots fill it
    if (form.message.trim().length < 5) {
      toast.error("বার্তাটি একটু বিস্তারিত লিখুন।");
      return;
    }
    setSending(true);
    try {
      const supabase = await getSupabaseClient();
      if (!supabase) throw new Error("not-configured");
      const { error } = await supabase.from("contact_messages").insert({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim() || null,
        message: form.message.trim(),
        user_id: user?.id || null,
      });
      if (error) throw error;
      setSent(true);
      setForm(EMPTY);
      toast.success(contact.successMessage || "আপনার বার্তা পাঠানো হয়েছে। ধন্যবাদ!");
    } catch (err) {
      const msg = String(err?.message || "");
      toast.error(
        /too many/i.test(msg)
          ? "অল্প সময়ে অনেক বার্তা পাঠানো হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।"
          : `বার্তা পাঠানো যায়নি। সরাসরি ${contact.email || "ইমেইল"} ঠিকানায় লিখুন।`
      );
    } finally {
      setSending(false);
    }
  };

  const phoneHref = `tel:${String(contact.phone || "").replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d)).replace(/[^+\d]/g, "")}`;

  return (
    <div className="min-h-screen bg-gray-50">
      <Helmet><title>{contact.headerTitle || "যোগাযোগ"} - {settings.siteName}</title></Helmet>

      {/* Header Section */}
      <header className="bg-primary text-white py-10 rounded-2xl shadow-sm">
        <div className="container mx-auto px-4 text-center">
          <h1 className="text-3xl md:text-4xl font-bold">{contact.headerTitle || "যোগাযোগ"}</h1>
          <p className="mt-2 text-base md:text-lg text-emerald-100">
            {contact.headerSubtitle || "আপনার প্রশ্ন বা মতামত জানাতে আমাদের সঙ্গে যোগাযোগ করুন।"}
          </p>
        </div>
      </header>

      {/* Contact Form Section */}
      <section className="container mx-auto px-4 py-10">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
          {/* Contact Form */}
          <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-gray-100">
            <h2 className="text-2xl md:text-3xl font-semibold text-gray-800 mb-2">
              {contact.formTitle || "যোগাযোগ করুন"}
            </h2>
            <p className="text-gray-600 mb-6 text-sm md:text-base">
              {contact.formSubtitle || "নিচের ফর্মে আপনার বার্তা লিখুন, আমরা যোগাযোগ করার চেষ্টা করব।"}
            </p>
            {sent && (
              <div role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-primary">
                {contact.successMessage || "আপনার বার্তা পাঠানো হয়েছে। ধন্যবাদ!"}
              </div>
            )}
            <form onSubmit={handleSubmit} className="space-y-4">
              <input type="text" name="website" value={form.website} onChange={set("website")} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
              <div>
                <label htmlFor="name" className="block text-gray-700 font-medium mb-1 text-sm">
                  {contact.nameLabel || "পূর্ণ নাম"}
                </label>
                <input
                  type="text"
                  id="name"
                  value={form.name}
                  onChange={set("name")}
                  minLength={2}
                  maxLength={100}
                  autoComplete="name"
                  placeholder={contact.namePlaceholder || "আপনার নাম"}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-primary"
                  required
                />
              </div>
              <div>
                <label htmlFor="email" className="block text-gray-700 font-medium mb-1 text-sm">
                  {contact.emailLabel || "ইমেইল ঠিকানা"}
                </label>
                <input
                  type="email"
                  id="email"
                  value={form.email}
                  onChange={set("email")}
                  maxLength={200}
                  autoComplete="email"
                  placeholder={contact.emailPlaceholder || "আপনার ইমেইল"}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-primary"
                  required
                />
              </div>
              <div>
                <label htmlFor="phone" className="block text-gray-700 font-medium mb-1 text-sm">
                  মোবাইল নম্বর <span className="text-gray-400 font-normal">(ঐচ্ছিক)</span>
                </label>
                <input
                  type="tel"
                  id="phone"
                  value={form.phone}
                  onChange={set("phone")}
                  maxLength={40}
                  autoComplete="tel"
                  placeholder="০১XXXXXXXXX"
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-primary"
                />
              </div>
              <div>
                <label htmlFor="message" className="block text-gray-700 font-medium mb-1 text-sm">
                  {contact.messageLabel || "বার্তা"}
                </label>
                <textarea
                  id="message"
                  rows="4"
                  value={form.message}
                  onChange={set("message")}
                  maxLength={3000}
                  placeholder={contact.messagePlaceholder || "আপনার বার্তা"}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-primary"
                  required
                ></textarea>
              </div>
              <button
                type="submit"
                disabled={sending}
                className="w-full bg-primary text-white px-4 py-3 rounded-lg hover:bg-emerald-600 disabled:opacity-60 font-semibold shadow transition"
              >
                {sending ? "পাঠানো হচ্ছে..." : contact.submitButtonText || "বার্তা পাঠান"}
              </button>
            </form>
          </div>

          {/* Contact Information */}
          <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-gray-100 space-y-6">
            <div>
              <h2 className="text-2xl md:text-3xl font-semibold text-gray-800 mb-2">
                {contact.contactDetailsTitle || "যোগাযোগের তথ্য"}
              </h2>
              <p className="text-gray-600 text-sm md:text-base">
                {contact.contactDetailsSubtitle || "যেকোনো প্রয়োজনে আমাদের সঙ্গে সরাসরি যোগাযোগ করতে পারেন।"}
              </p>
            </div>

            <ul className="space-y-5">
              <li className="flex items-start gap-4">
                <div className="p-3 bg-emerald-50 rounded-xl text-primary text-2xl">
                  <IoCallOutline />
                </div>
                <div>
                  <p className="text-xs text-gray-500 font-medium">{contact.helplineLabel || "হেল্পলাইন"}</p>
                  <a href={phoneHref} className="text-gray-800 font-semibold text-base hover:text-primary">{contact.phone || "+৮৮০ ১৩১২৫১৫৬৪৩"}</a>
                </div>
              </li>
              <li className="flex items-start gap-4">
                <div className="p-3 bg-emerald-50 rounded-xl text-primary text-2xl">
                  <MdOutlineMarkEmailUnread />
                </div>
                <div>
                  <p className="text-xs text-gray-500 font-medium">অফিসিয়াল ইমেইল</p>
                  <a href={`mailto:${contact.email || "alahsanfoundationbangladesh@gmail.com"}`} className="text-gray-800 font-semibold text-base break-all hover:text-primary">{contact.email || "alahsanfoundationbangladesh@gmail.com"}</a>
                </div>
              </li>
              <li className="flex items-start gap-4">
                <div className="p-3 bg-emerald-50 rounded-xl text-primary text-2xl">
                  <IoLocationOutline />
                </div>
                <div>
                  <p className="text-xs text-gray-500 font-medium">ঠিকানা</p>
                  <p className="text-gray-800 font-semibold text-base">{contact.address || "বাংলাদেশ"}</p>
                </div>
              </li>
            </ul>

            <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100">
              <p className="text-xs font-semibold text-gray-900 mb-1">আমাদের ফাউন্ডেশনের ওয়েবসাইট</p>
              <a
                href="https://alahsanfoundation.site"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-primary font-medium hover:underline inline-flex items-center gap-1"
              >
                https://alahsanfoundation.site
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Call to Action */}
      <section className="bg-primary text-white py-10 rounded-2xl container mx-auto px-4 text-center my-8 shadow-sm">
        <h2 className="text-3xl font-semibold">{contact.ctaTitle || "আজই নামাজ পোর্টালে যুক্ত হোন"}</h2>
        <p className="mt-2 text-lg text-emerald-100">
          {contact.ctaSubtitle || "সময়মতো নামাজ আদায় ও ইবাদতের ধারাবাহিকতা রক্ষা করতে আমাদের বিভিন্ন সেবা ব্যবহার করুন।"}
        </p>
        <Link
          to={contact.ctaButtonLink || "/namaz"}
          className="btn mt-4 px-6 py-3 bg-white text-primary rounded-lg shadow hover:bg-gray-100 font-semibold"
        >
          {contact.ctaButtonText || "নামাজ পোর্টাল দেখুন"}
        </Link>
      </section>
    </div>
  );
};

export default Contact;
