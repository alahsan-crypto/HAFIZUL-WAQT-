import { Link, useLocation } from "react-router-dom";
import { FaBell } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";
import { localNumber } from "../i18n";

/** Top-right bell: unread count; tap opens the chat-style inbox. */
const InboxBell = () => {
  const { user, unread, lang } = useNamaz();
  const { pathname } = useLocation();
  if (!user) return null;
  const active = pathname.startsWith("/namaz/inbox");
  const label = lang === "en" ? `Inbox${unread ? ` (${unread} unread)` : ""}` : `ইনবক্স${unread ? ` (${localNumber(unread, lang)}টি নতুন)` : ""}`;
  return (
    <Link to="/namaz/inbox" aria-label={label} title={label}
      className={`btn btn-ghost btn-sm btn-circle relative ${active ? "bg-primary/10" : ""} ${unread ? "animate-[namaz-ring_1.2s_ease-in-out_2]" : ""}`}>
      <FaBell className="text-lg text-primary" />
      {unread > 0 && (
        <span className="absolute -end-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white ring-2 ring-white dark:ring-slate-900">
          {unread > 99 ? (lang === "en" ? "99+" : "৯৯+") : localNumber(unread, lang)}
        </span>
      )}
    </Link>
  );
};
export default InboxBell;
