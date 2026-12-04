import { FaFacebookF, FaInstagram, FaTwitter, FaYoutube, FaLinkedinIn } from "react-icons/fa6";
import { NavLink } from "react-router-dom";
import { useBranding } from "../context/BrandingContext";
import { FaExternalLinkAlt } from "react-icons/fa";
import { FOUNDATION_URL } from "../../shared/siteContent.js";

const Footer = () => {
  const { settings } = useBranding();
  const contact = settings.contact || {};

  return (
    <footer className="relative bg-primary rounded-2xl p-8 md:p-10 w-11/12 mx-auto text-white mt-12 shadow-lg">
      <div className="flex flex-col lg:flex-row lg:justify-between gap-8">
        {/* About Us Section */}
        <div className="space-y-4 max-w-sm">
          <div className="flex items-center gap-3">
            <img
              src={settings.logo || "/namaz-icon-192.png"}
              alt={settings.siteName}
              className="h-9 w-9 rounded-lg object-contain bg-white p-1"
            />
            <h2 className="text-2xl font-bold tracking-tight text-white">{settings.siteName}</h2>
          </div>

          <p className="text-sm md:text-base text-gray-100 leading-relaxed">
            {contact.footerDescription || "আল-আহসান নামাজ পোর্টাল — দৈনন্দিন নামাজের নির্ভুল সময়সূচি, জামাতের ক্যালেন্ডার, নামাজ ট্র্যাকার ও ওয়াক্তের রিমাইন্ডার সুবিধা।"}
          </p>
        </div>

        {/* Navigation Links */}
        <div className="space-y-3">
          <p className="text-base font-bold text-white uppercase tracking-wider">{contact.quickLinksTitle || "নামাজ পোর্টাল"}</p>
          <ul className="space-y-2 flex flex-col text-sm text-gray-100">
            <li><NavLink to="/namaz" className="hover:underline">আজকের নামাজের সময়</NavLink></li>
            <li><NavLink to="/namaz/calendar" className="hover:underline">মাসিক নামাজের ক্যালেন্ডার</NavLink></li>
            <li><NavLink to="/namaz/jamaat" className="hover:underline">জামাতের ক্যালেন্ডার</NavLink></li>
            <li><NavLink to="/namaz/tracker" className="hover:underline">ব্যক্তিগত নামাজ ট্র্যাকার</NavLink></li>
            <li><NavLink to="/namaz/report" className="hover:underline">নামাজের রিপোর্ট</NavLink></li>
            <li><NavLink to="/namaz/notifications" className="hover:underline">রিমাইন্ডার (জেলা ও মসজিদ)</NavLink></li>
            <li>
              <a
                href={FOUNDATION_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline inline-flex items-center gap-1 font-semibold text-white"
              >
                <span>{settings.navFoundationText || "আমাদের ফাউন্ডেশন"}</span>
                <FaExternalLinkAlt className="text-xs" />
              </a>
            </li>
          </ul>
        </div>

        {/* Contact Info */}
        <div className="space-y-3">
          <p className="text-base font-bold text-white uppercase tracking-wider">{contact.contactInfoTitle || "যোগাযোগের ঠিকানা"}</p>
          <ul className="space-y-2 text-sm text-gray-100">
            <li>{contact.address || "বাংলাদেশ"}</li>
            <li><a href={`mailto:${contact.email || "alahsanfoundationbangladesh@gmail.com"}`} className="hover:underline break-all">{contact.email || "alahsanfoundationbangladesh@gmail.com"}</a></li>
            <li>{contact.helplineLabel || "হেল্পলাইন"}: {contact.phone || "+৮৮০ ১৩১২৫১৫৬৪৩"}</li>
            <li className="pt-2">
              <NavLink to="/about" className="hover:underline block text-xs opacity-90">আমাদের সম্পর্কে</NavLink>
              <NavLink to="/contact" className="hover:underline block text-xs opacity-90 mt-1">যোগাযোগ করুন</NavLink>
              <NavLink to="/admin" className="hover:underline block text-xs opacity-75 mt-1">অ্যাডমিন প্রবেশ</NavLink>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-white/20 my-6"></div>

      {/* Bottom Bar */}
      <aside className="flex items-center justify-between flex-col md:flex-row gap-4">
        <p className="text-xs md:text-sm text-gray-200 text-center md:text-left">
          {contact.copyrightText || `কপিরাইট © 2026 · সর্বস্বত্ব সংরক্ষিত — ${settings.siteName}`}
        </p>
        <div className="flex items-center space-x-3">
          {contact.facebookUrl && (
            <a
              className="rounded-full bg-white p-2.5 text-primary hover:scale-110 transition shadow-sm"
              href={contact.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Facebook"
            >
              <FaFacebookF size={16} />
            </a>
          )}
          {contact.twitterUrl && (
            <a
              className="rounded-full bg-white p-2.5 text-primary hover:scale-110 transition shadow-sm"
              href={contact.twitterUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Twitter"
            >
              <FaTwitter size={16} />
            </a>
          )}
          {contact.instagramUrl && (
            <a
              className="rounded-full bg-white p-2.5 text-primary hover:scale-110 transition shadow-sm"
              href={contact.instagramUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Instagram"
            >
              <FaInstagram size={16} />
            </a>
          )}
          {contact.youtubeUrl && (
            <a
              className="rounded-full bg-white p-2.5 text-primary hover:scale-110 transition shadow-sm"
              href={contact.youtubeUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="YouTube"
            >
              <FaYoutube size={16} />
            </a>
          )}
          {contact.linkedinUrl && (
            <a
              className="rounded-full bg-white p-2.5 text-primary hover:scale-110 transition shadow-sm"
              href={contact.linkedinUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="LinkedIn"
            >
              <FaLinkedinIn size={16} />
            </a>
          )}
        </div>
      </aside>
    </footer>
  );
};

export default Footer;
