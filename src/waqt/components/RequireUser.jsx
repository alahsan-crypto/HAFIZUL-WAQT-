/* eslint-disable react/prop-types */
import { Navigate, useLocation } from "react-router-dom";
import { useNamaz } from "../../namaz/context/NamazContext";
import { Spinner } from "./kit";

/** Signed-in users only; others go to sign-in and come back here afterwards. */
export default function RequireUser({ children }) {
  const { ready, user } = useNamaz();
  const loc = useLocation();
  if (!ready) return <div className="py-20 text-center"><Spinner /></div>;
  if (!user) return <Navigate to={`/namaz/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return children;
}
