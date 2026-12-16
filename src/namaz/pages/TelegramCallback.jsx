// /namaz/telegram/callback — Telegram sends the browser back here after "Login with Telegram".
// The code is exchanged and the id_token verified on the server (telegram-auth); this page only
// turns the result into a session, or asks what to do when the Telegram account is not linked yet.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Notice, Spinner } from "../components/ui";
import { pendingTicket, signInWithTokenHash, telegramAuth } from "../lib/telegram";

export default function TelegramCallback() {
  const { lang, supabase, user } = useNamaz();
  const L = (bn, en) => (lang === "en" ? en : bn);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [state, setState] = useState({ phase: "working" });
  const started = useRef(false);
  const returnTo = sessionStorage.getItem("tg_login_return") || "/namaz";

  const finish = async (data) => {
    if (data.status === "signed_in") {
      await signInWithTokenHash(supabase, data.token_hash);
      pendingTicket.clear();
      toast.success(L("Telegram দিয়ে লগইন হয়েছে", "Signed in with Telegram"));
      navigate(returnTo.startsWith("/namaz/telegram") ? "/namaz" : returnTo, { replace: true });
    } else if (data.status === "linked") {
      pendingTicket.clear();
      toast.success(L("Telegram লগইন আপনার অ্যাকাউন্টে যুক্ত হয়েছে", "Telegram login linked to your account"));
      navigate("/namaz/notifications#telegram", { replace: true });
    } else if (data.status === "not_linked") {
      pendingTicket.set({ ticket: data.ticket, name: data.name, username: data.username });
      setState({ phase: "choose", name: data.name || data.username });
    }
  };

  useEffect(() => {
    if (!supabase || started.current) return;
    started.current = true;
    const code = params.get("code"), st = params.get("state");
    const resume = pendingTicket.get();
    if (params.get("error")) { setState({ phase: "error", error: L("Telegram লগইন বাতিল হয়েছে।", "Telegram login was cancelled.") }); return; }
    if (!code || !st) {
      if (resume) setState({ phase: "choose", name: resume.name || resume.username });
      else setState({ phase: "error", error: L("লগইনের তথ্য পাওয়া যায়নি।", "Login data missing.") });
      return;
    }
    window.history.replaceState(null, "", window.location.pathname); // the code is single-use; keep it out of history
    telegramAuth(supabase, { action: "complete", code, state: st }).then(finish).catch((e) => setState({ phase: "error", error: e.message }));
  }, [supabase]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (action) => {
    const t = pendingTicket.get();
    if (!t) return setState({ phase: "error", error: L("মেয়াদ শেষ। আবার চেষ্টা করুন।", "Expired. Please try again.") });
    setState((s) => ({ ...s, busy: true }));
    try { await finish(await telegramAuth(supabase, { action, ticket: t.ticket })); }
    catch (e) { pendingTicket.clear(); setState({ phase: "error", error: e.message }); }
  };

  return (
    <Card className="mx-auto max-w-md space-y-4 text-center">
      <h2 className="text-xl font-bold text-primary">{L("Telegram দিয়ে লগইন", "Login with Telegram")}</h2>
      {state.phase === "working" && <Spinner />}
      {state.phase === "error" && (<><Notice tone="red">{state.error}</Notice><Link className="btn btn-sm btn-outline" to="/namaz/login">{L("লগইন পেজে ফিরুন", "Back to sign in")}</Link></>)}
      {state.phase === "choose" && (
        <div className="space-y-3 text-start">
          <p className="text-sm">{L(`Telegram অ্যাকাউন্ট (${state.name || ""}) এখনো কোনো অ্যাকাউন্টের সঙ্গে যুক্ত নয়।`, `This Telegram account (${state.name || ""}) is not linked to an account yet.`)}</p>
          {user ? (
            <Button className="w-full" disabled={state.busy} onClick={() => act("claim")}>{L(`আমার বর্তমান অ্যাকাউন্টে (${user.email}) যুক্ত করুন`, `Link to my current account (${user.email})`)}</Button>
          ) : (
            <>
              <Link className="btn btn-outline w-full" to={`/namaz/login?next=${encodeURIComponent("/namaz/telegram/callback")}`}>{L("আমার আগের অ্যাকাউন্ট আছে: লগইন করে যুক্ত করুন", "I have an account: sign in and link it")}</Link>
              <Button className="w-full" disabled={state.busy} onClick={() => act("create")}>{L("Telegram দিয়ে নতুন অ্যাকাউন্ট খুলুন", "Create a new account with Telegram")}</Button>
              <p className="text-xs text-gray-500">{L("নতুন অ্যাকাউন্টে ইমেইল থাকবে না, তাই ইমেইলে বার্তা যাবে না। নামাজের বার্তা Telegram-এ আসবে।", "A new account has no email address, so nothing is emailed; prayer messages come on Telegram.")}</p>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
