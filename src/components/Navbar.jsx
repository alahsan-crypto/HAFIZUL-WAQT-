import { useContext, useEffect, useRef } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { AuthContext, isAdminUser } from "../context/AuthProvider";
import { useBranding } from "../context/BrandingContext";
import { FaExternalLinkAlt } from "react-icons/fa";
import { FOUNDATION_URL } from "../../shared/siteContent.js";
import InboxBell from "../namaz/components/InboxBell";
import MessagesButton from "../messages/MessagesButton";
import { PRAYER_MENU, ROUTINE_MENU } from "../waqt/menu";

const Navbar = () => {
  const { settings } = useBranding();
  const { user, signOutUser } = useContext(AuthContext);
  const activeStyle = "font-bold text-primary border-b-2 border-primary rounded-none ";
  const { pathname } = useLocation();
  const barRef = useRef(null);
  // Only one dropdown open at a time, and a click elsewhere closes it.
  useEffect(() => {
    const onDown = (e) => {
      barRef.current?.querySelectorAll("details[open]").forEach((d) => { if (!d.contains(e.target)) d.removeAttribute("open"); });
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  // Close an open menu group after a pick (desktop dropdowns are <details>).
  const closeGroup = (e) => {
    const d = e.currentTarget.closest("details");
    if (d) d.removeAttribute("open");
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };
  const item = (m) => (
    <li key={m.to}>
      <NavLink to={m.to} end={m.end} onClick={closeGroup} className={({ isActive }) => (isActive ? "font-bold text-primary" : "")}>
        {(m.key && settings[m.key]) || m.bn}
      </NavLink>
    </li>
  );
  const groups = [
    { key: "prayer", label: settings.navPrayerGroupText || "নামাজ", base: "/namaz", items: PRAYER_MENU },
    { key: "routine", label: settings.navRoutineGroupText || "আমার ২৪ ঘণ্টা", base: "/routine", items: ROUTINE_MENU },
  ];
  const groupActive = (base) => pathname === base || pathname.startsWith(`${base}/`);

  const plain = (
    <>
      <li>
        <NavLink to="/" end className={({ isActive }) => (isActive ? activeStyle : "")}>
          {settings.navHomeText || "হোম"}
        </NavLink>
      </li>
      <li>
        <NavLink to="/messages" className={({ isActive }) => (isActive ? activeStyle : "")}>
          {settings.navMessagesText || "মেসেজ"}
        </NavLink>
      </li>
    </>
  );
  const tail = (
    <>
      <li>
        <a
          href={FOUNDATION_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:text-blue-700 bg-blue-50/70 hover:bg-blue-100 font-medium rounded-lg inline-flex items-center gap-1 transition"
        >
          <span>{settings.navFoundationText || "আমাদের ফাউন্ডেশন"}</span>
          <FaExternalLinkAlt className="text-xs opacity-75" />
        </a>
      </li>
      <li>
        <NavLink to="/about" className={({ isActive }) => (isActive ? activeStyle : "")}>
          {settings.navAboutText || "আমাদের সম্পর্কে"}
        </NavLink>
      </li>
      <li>
        <NavLink to="/contact" className={({ isActive }) => (isActive ? activeStyle : "")}>
          {settings.navContactText || "যোগাযোগ"}
        </NavLink>
      </li>
    </>
  );
  // Phone menu: each group as a heading with its pages under it.
  const mobileLinks = (
    <>
      {plain}
      {groups.map((g) => (
        <li key={g.key}>
          <h2 className="menu-title text-primary">{g.label}</h2>
          <ul>{g.items.map(item)}</ul>
        </li>
      ))}
      {tail}
    </>
  );
  // Desktop menu: each group opens a small dropdown.
  const desktopLinks = (
    <>
      {plain}
      {groups.map((g) => (
        <li key={g.key}>
          <details>
            <summary className={groupActive(g.base) ? activeStyle : ""}>{g.label}</summary>
            <ul className="z-50 w-56 rounded-box border border-gray-100 bg-base-100 p-2 shadow-lg">{g.items.map(item)}</ul>
          </details>
        </li>
      ))}
      {tail}
    </>
  );

  const fullName = user?.displayName || "";
  const nameParts = fullName.split(" ");
  const firstName = nameParts[0];

  return (
    <div className="navbar flex-wrap bg-base-100 z-50 rounded-2xl shadow-sm px-2 sm:px-4">
      <div className="navbar-start">
        <div className="dropdown">
          <div tabIndex="0" role="button" className="btn btn-ghost lg:hidden" aria-label="মেনু খুলুন">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M4 6h16M4 12h8m-8 6h16"
              />
            </svg>
          </div>
          <ul
            tabIndex="0"
            className="menu menu-sm dropdown-content bg-base-100 rounded-box z-50 mt-3 w-64 p-2 shadow-lg border border-gray-100 space-y-1"
          >
            {mobileLinks}
          </ul>
        </div>
        <Link to="/" className="flex items-center gap-2.5 px-2 text-lg sm:text-xl font-bold">
          <img
            src={settings.logo || "/namaz-icon-192.png"}
            alt={settings.siteName || "HAFIZUL WAQT"}
            className="h-9 w-9 rounded-lg object-contain"
          />
          <span className="hidden sm:inline font-bold text-gray-900 tracking-tight">
            {settings.siteName || "HAFIZUL WAQT"}
          </span>
        </Link>
      </div>

      <div ref={barRef} className="navbar-center hidden lg:flex lg:order-last lg:w-full lg:justify-center lg:border-t lg:border-gray-100 lg:mt-1 lg:pt-1">
        <ul className="menu menu-horizontal gap-0 text-sm font-medium px-1 whitespace-nowrap justify-center">
          {desktopLinks}
        </ul>
      </div>

      <div className="navbar-end">
        <p className="normal-case text-sm font-semibold mr-3 hidden md:block text-gray-700">
          {firstName}
        </p>
        {/* Chats (/messages) and the notification bell: right next to the profile photo, on every page. */}
        {user && user?.email && <MessagesButton />}
        {user && user?.email && <InboxBell />}
        {user && user?.email ? (
          <div className="dropdown dropdown-end">
            <div
              tabIndex={0}
              role="button"
              className="btn btn-ghost btn-circle avatar"
            >
              <div className="w-9 h-9 rounded-full ring ring-primary ring-offset-base-100 ring-offset-2">
                {user?.photoURL ? (
                  <img alt="ব্যবহারকারীর ছবি" src={user.photoURL} referrerPolicy="no-referrer" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center bg-primary text-white font-bold">
                    {(user.displayName || user.email || "?").charAt(0).toUpperCase()}
                  </span>
                )}
              </div>
            </div>

            <ul
              tabIndex={0}
              className="menu menu-sm dropdown-content bg-base-100 rounded-box z-50 mt-3 w-60 p-2 shadow-lg border border-gray-100"
            >
              <li>
                <Link to="/namaz/profile" className="justify-between">
                  প্রোফাইল
                </Link>
              </li>
              <li>
                <Link to="/messages">মেসেজ</Link>
              </li>
              <li>
                <Link to="/namaz/inbox">নোটিফিকেশন</Link>
              </li>
              {isAdminUser(user) && (
                <>
                  <li><Link to="/admin">সাইট অ্যাডমিন</Link></li>
                  <li><Link to="/namaz/admin">HAFIZUL WAQT অ্যাডমিন</Link></li>
                </>
              )}
              <li className="border-t border-gray-100 mt-1 pt-1">
                <button type="button" onClick={signOutUser} className="text-primary">
                  লগআউট
                </button>
              </li>
            </ul>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Link
              to="/namaz/login"
              className="text-gray-700 hover:text-primary px-3 py-2 rounded-lg text-sm font-medium transition"
            >
              লগইন
            </Link>
            <Link
              to="/namaz/register"
              className="bg-primary hover:bg-blue-600 text-white font-semibold px-4 py-2 rounded-lg text-sm transition hidden sm:inline-block"
            >
              নিবন্ধন
            </Link>
          </div>
        )}
      </div>
    </div>
  );
};

export default Navbar;
