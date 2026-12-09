// Shows the AI incoming-call screen on any page while the portal is open: a reminder's AI call
// starts ringing (Realtime update of hw_voice_calls) -> /call/ai/<id>. Inside the Android app
// with the phone linked, the native incoming-call screen rings instead (no double ring).
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useNamazOptional } from "../namaz/context/NamazContext";
import { inAndroidApp } from "./api";

export default function AiCallWatcher() {
  const ctx = useNamazOptional();
  const supabase = ctx?.supabase;
  const userId = ctx?.user?.id;
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    if (!supabase || !userId) return;
    const open = (row) => {
      if (row?.status !== "ringing" || row.user_id !== userId) return;
      if (inAndroidApp() && localStorage.getItem("hw-native-call-linked") === "1") return;
      if (window.location.pathname.startsWith("/call/ai/")) return;
      if (row.ring_started_at && Date.now() - new Date(row.ring_started_at).getTime() > 60000) return;
      navigate(`/call/ai/${row.id}`);
    };
    const ch = supabase.channel(`aicall:${userId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "hw_voice_calls", filter: `user_id=eq.${userId}` }, (p) => open(p.new))
      .subscribe();
    // A call that started ringing just before the page opened.
    supabase.from("hw_voice_calls").select("id,user_id,status,ring_started_at").eq("status", "ringing")
      .gte("ring_started_at", new Date(Date.now() - 60000).toISOString()).limit(1)
      .then(({ data }) => open(data?.[0]));
    return () => { supabase.removeChannel(ch); };
  }, [supabase, userId, navigate]);

  return pathname ? null : null;
}
