/* eslint-disable react/prop-types */
import { useEffect, useState } from "react";
import { useNamazOptional } from "../../namaz/context/NamazContext";
import { mediaUrl } from "../api";
import { initials } from "../lib";

const COLORS = ["bg-emerald-600", "bg-teal-600", "bg-sky-600", "bg-indigo-600", "bg-rose-600", "bg-amber-600", "bg-fuchsia-600", "bg-cyan-700"];
const colorFor = (s = "") => COLORS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

/** Round picture: profile photo, group photo (private storage) or coloured initials. */
export default function Avatar({ name, path, size = "h-11 w-11", online = false, verified = false }) {
  const supabase = useNamazOptional()?.supabase;
  const [url, setUrl] = useState(path && /^(https?:|\/)/.test(path) ? path : null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let alive = true;
    setBroken(false);
    if (!path) { setUrl(null); return undefined; }
    if (/^(https?:|\/)/.test(path)) { setUrl(path); return undefined; }
    if (supabase) mediaUrl(supabase, path).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [path, supabase]);
  return (
    <span className={`relative inline-flex shrink-0 ${size}`}>
      {url && !broken
        ? <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full rounded-full bg-white object-cover" />
        : <span className={`flex h-full w-full items-center justify-center rounded-full font-bold text-white ${colorFor(name)}`}>{initials(name)}</span>}
      {online && <span className="absolute bottom-0 end-0 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" aria-hidden="true" />}
      {verified && <span className="absolute -bottom-0.5 -end-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-sky-500 text-[9px] text-white ring-2 ring-white" title="Official">✓</span>}
    </span>
  );
}
