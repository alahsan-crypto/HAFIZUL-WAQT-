/* eslint-disable react/prop-types */
import toast from "react-hot-toast";
import { FaCopy, FaShareAlt } from "react-icons/fa";
import { useMessengerL } from "../useMessengerL";
import { prettyId } from "../lib";

const copy = async (text, ok) => { try { await navigator.clipboard.writeText(text); toast.success(ok); } catch { toast(text); } };

/** My permanent customer ID: copy or share a link that opens a chat with me. */
export default function MyIdCard({ memberId }) {
  const { L } = useMessengerL();
  if (!memberId) return null;
  const link = `${window.location.origin}/messages?to=${encodeURIComponent(memberId)}`;
  const share = async () => {
    const text = L(`HAFIZUL WAQT Message-এ আমাকে মেসেজ দিন। আমার আইডি: ${memberId}`, `Message me on HAFIZUL WAQT Message. My ID: ${memberId}`);
    if (navigator.share) { try { await navigator.share({ title: "HAFIZUL WAQT Message", text, url: link }); return; } catch { /* cancelled */ } }
    copy(`${text}\n${link}`, L("লিংক কপি হয়েছে", "Link copied"));
  };
  return (
    <div className="mt-3 flex items-center gap-2 rounded-xl bg-white/15 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-[10px] uppercase tracking-wider text-brand-100">{L("আমার আইডি", "My ID")}</p>
        <p className="font-mono text-lg font-bold tracking-wider" aria-label={memberId}>{prettyId(memberId)}</p>
      </div>
      <button type="button" className="btn btn-ghost btn-sm btn-circle text-white" onClick={() => copy(memberId, L("আইডি কপি হয়েছে", "ID copied"))} aria-label={L("আইডি কপি করুন", "Copy ID")}><FaCopy /></button>
      <button type="button" className="btn btn-ghost btn-sm btn-circle text-white" onClick={share} aria-label={L("আইডি শেয়ার করুন", "Share ID")}><FaShareAlt /></button>
    </div>
  );
}
