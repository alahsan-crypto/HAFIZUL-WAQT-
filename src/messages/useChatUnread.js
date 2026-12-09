import { useCallback, useEffect, useState } from "react";
import { useNamazOptional } from "../namaz/context/NamazContext";

/** Unread chat messages for the signed-in user, kept live with Realtime. */
export function useChatUnread() {
  const ctx = useNamazOptional();
  const supabase = ctx?.supabase;
  const user = ctx?.user;
  const [count, setCount] = useState(0);
  const refresh = useCallback(async () => {
    if (!supabase || !user) { setCount(0); return; }
    const { data, error } = await supabase.rpc("chat_unread_total");
    if (!error) setCount(Number(data) || 0);
  }, [supabase, user]);
  useEffect(() => {
    refresh();
    if (!supabase || !user) return undefined;
    const ch = supabase.channel(`chat-unread-${user.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages" }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_members", filter: `user_id=eq.${user.id}` }, refresh)
      .subscribe();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener("hw-chat-read", onFocus);
    const iv = setInterval(refresh, 60000);
    return () => { supabase.removeChannel(ch); window.removeEventListener("focus", onFocus); window.removeEventListener("hw-chat-read", onFocus); clearInterval(iv); };
  }, [supabase, user, refresh]);
  return count;
}
