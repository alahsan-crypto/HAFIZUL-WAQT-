import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FaUsers } from "react-icons/fa";
import { useNamaz } from "../namaz/context/NamazContext";
import { rpc } from "./api";
import { num } from "./lib";
import { useMessengerL } from "./useMessengerL";

/** /messages/join/:code — preview a group invite and join it. */
export default function JoinGroup() {
  const { supabase } = useNamaz();
  const { L, lang } = useMessengerL();
  const { code } = useParams();
  const navigate = useNavigate();
  const [g, setG] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { rpc(supabase, "chat_group_preview", { _code: code }).then(setG).catch((e) => setErr(e.message)); }, [supabase, code]);
  const join = async () => { try { navigate(`/messages/${await rpc(supabase, "chat_group_join", { _code: code })}`, { replace: true }); } catch (e) { toast.error(e.message); } };
  return (
    <div className="mx-auto max-w-sm py-16 text-center">
      <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-emerald-100 text-3xl text-emerald-700"><FaUsers /></div>
      {err && <><p className="mt-4 font-semibold">{err}</p><Link to="/messages" className="btn btn-ghost btn-sm mt-3">{L("মেসেঞ্জারে যান", "Go to Messenger")}</Link></>}
      {!err && !g && <span className="loading loading-dots loading-md mt-6 text-emerald-600" />}
      {g && (
        <>
          <h1 className="mt-4 text-2xl font-bold">{g.title}</h1>
          <p className="text-sm text-slate-500">{L(`${num(g.member_count, lang)} জন সদস্য`, `${g.member_count} members`)}</p>
          {g.description && <p className="mt-2 text-sm">{g.description}</p>}
          {g.is_member ? <Link to={`/messages/${g.id}`} className="btn mt-6 border-0 bg-emerald-600 text-white">{L("গ্রুপ খুলুন", "Open group")}</Link>
            : <button type="button" className="btn mt-6 border-0 bg-emerald-600 text-white" onClick={join}>{L("গ্রুপে যোগ দিন", "Join group")}</button>}
        </>
      )}
    </div>
  );
}
