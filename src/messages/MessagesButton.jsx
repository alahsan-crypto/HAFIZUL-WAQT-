import { Link, useLocation } from "react-router-dom";
import { FaCommentDots } from "react-icons/fa";
import { useNamazOptional } from "../namaz/context/NamazContext";
import { bnNum } from "./lib";
import { useChatUnread } from "./useChatUnread";

/**
 * The Message portal icon in the site header (it replaced the old notification bell).
 * Badge = unread chat messages + unread notifications; tap opens /messages, or the
 * Notification Center when only notifications are waiting.
 */
const MessagesButton = () => {
  const ctx = useNamazOptional();
  const { pathname } = useLocation();
  const chats = useChatUnread();
  if (!ctx?.user) return null;
  const notes = Number(ctx.unread) || 0;
  const unread = chats + notes;
  const to = notes > 0 && chats === 0 ? "/messages/notifications" : "/messages";
  const en = ctx.lang === "en";
  const shown = unread > 99 ? (en ? "99+" : "৯৯+") : en ? String(unread) : bnNum(unread);
  const label = en
    ? `Message${chats ? ` · ${chats} new messages` : ""}${notes ? ` · ${notes} new notifications` : ""}`
    : `Message${chats ? ` · ${bnNum(chats)}টি নতুন মেসেজ` : ""}${notes ? ` · ${bnNum(notes)}টি নতুন নোটিফিকেশন` : ""}`;
  return (
    <Link to={to} aria-label={label} title={label}
      className={`btn btn-ghost btn-circle relative ${pathname.startsWith("/messages") ? "bg-primary/10" : ""}`}>
      <FaCommentDots className="text-xl text-primary" />
      {unread > 0 && (
        <span className="absolute -end-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-secondary px-1 text-[10px] font-bold text-white ring-2 ring-white">
          {shown}
        </span>
      )}
    </Link>
  );
};
export default MessagesButton;
