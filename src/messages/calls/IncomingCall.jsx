/* eslint-disable react/prop-types */
import { FaPhone, FaPhoneSlash, FaVideo } from "react-icons/fa";
import Avatar from "../components/Avatar";

/** Full-screen ringing card with Answer / Decline. */
export default function IncomingCall({ row, onAccept, onDecline, L }) {
  const video = row.kind === "video";
  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur" role="alertdialog" aria-modal="true"
      aria-label={L("ইনকামিং কল", "Incoming call")}>
      <div className="w-full max-w-sm rounded-3xl bg-gradient-to-b from-emerald-800 to-teal-950 p-6 text-center text-white shadow-2xl">
        <p className="text-xs uppercase tracking-widest text-emerald-200">Al Ahsan Messenger</p>
        <div className="mt-6 flex justify-center"><span className="relative"><span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/40" />
          <Avatar name={row.title} path={row.avatar} size="h-24 w-24 text-3xl" /></span></div>
        <h2 className="mt-4 text-2xl font-bold">{row.title || L("কল", "Call")}</h2>
        <p className="mt-1 text-emerald-100">
          {row.is_group ? L("গ্রুপ ", "Group ") : ""}{video ? L("ভিডিও কল আসছে…", "incoming video call…") : L("ভয়েস কল আসছে…", "incoming voice call…")}
        </p>
        <div className="mt-8 flex items-center justify-around">
          <button type="button" onClick={onDecline} className="flex flex-col items-center gap-2" aria-label={L("কেটে দিন", "Decline")}>
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-2xl shadow-lg hover:bg-red-500"><FaPhoneSlash /></span>
            <span className="text-sm">{L("কেটে দিন", "Decline")}</span>
          </button>
          <button type="button" onClick={onAccept} className="flex flex-col items-center gap-2" aria-label={L("ধরুন", "Answer")} autoFocus>
            <span className="flex h-16 w-16 animate-bounce items-center justify-center rounded-full bg-emerald-500 text-2xl shadow-lg hover:bg-emerald-400">{video ? <FaVideo /> : <FaPhone />}</span>
            <span className="text-sm">{L("ধরুন", "Answer")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
