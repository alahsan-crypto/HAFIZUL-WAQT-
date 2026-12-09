import { Link, useLocation } from "react-router-dom";
import { FaCommentDots } from "react-icons/fa";
import { useNamazOptional } from "../namaz/context/NamazContext";
import { bnNum } from "./lib";
import { useChatUnread } from "./useChatUnread";

/** Chat icon in the site header (next to the bell): unread messages; tap opens /messages. */
const MessagesButton = () => {
  const ctx = useNamazOptional();
  const { pathname } = useLocation();
  const unread = useChatUnread();
  if (!ctx?.user) return null;
  const en = ctx.lang === "en";
  const shown = unread > 99 ? (en ? "99+" : "৯৯+") : en ? String(unread) : bnNum(unread);
  const label = en ? `Messages${unread ? ` (${unread} unread)` : ""}` : `মেসেজ${unread ? ` (${shown}টি নতুন)` : ""}`;
  return (
    <Link to="/messages" aria-label={label} title={label}
      className={`btn btn-ghost btn-circle relative ${pathname.startsWith("/messages") ? "bg-primary/10" : ""}`}>
      <FaCommentDots className="text-xl text-primary" />
      {unread > 0 && (
        <span className="absolute -end-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">
          {shown}
        </span>
      )}
    </Link>
  );
};
export default MessagesButton;
