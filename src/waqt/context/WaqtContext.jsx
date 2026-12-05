/* eslint-disable react/prop-types, react-refresh/only-export-components */
// HAFIZUL WAQT — the signed-in user's preferences, activities and planned days.
// Reads go straight to Supabase (row level security keeps them private);
// answers and moves go through the checked database functions; every change
// arrives live through Realtime so all open tabs stay in step.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNamaz } from "../../namaz/context/NamazContext";
import { addDays, localDate, toRow } from "../lib/activities";

const WaqtContext = createContext(null);

export const DEFAULT_PREFS = {
  timezone: "Asia/Dhaka", wake_time: "06:00", sleep_time: "23:00",
  default_advance: [30, 15, 10, 5], default_repeat_every: 5, default_max_reminders: 6,
  default_channels: ["push", "in_app"], sound: true, vibrate: true, daily_summary: true, summary_time: "22:00", onboarded: false,
};

const hhmm = (t) => (t ? String(t).slice(0, 5) : t);
const cleanPrefs = (p) => ({ ...DEFAULT_PREFS, ...(p || {}), wake_time: hhmm(p?.wake_time) || DEFAULT_PREFS.wake_time, sleep_time: hhmm(p?.sleep_time) || DEFAULT_PREFS.sleep_time, summary_time: hhmm(p?.summary_time) || DEFAULT_PREFS.summary_time });
const cleanActivity = (a) => ({ ...a, start_time: hhmm(a.start_time) });

export function WaqtProvider({ children }) {
  const { supabase, user } = useNamaz();
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [activities, setActivities] = useState([]);
  const [occurrences, setOccurrences] = useState([]); // yesterday … +2 days
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0); // bumps on any live change (pages refetch their own ranges)
  const planned = useRef(false);

  const tz = prefs.timezone || "Asia/Dhaka";
  const today = localDate(new Date(), tz);

  const load = useCallback(async () => {
    if (!supabase || !user) { setLoading(false); return; }
    setError("");
    try {
      const [{ data: p, error: e1 }, { data: acts, error: e2 }] = await Promise.all([
        supabase.from("hw_preferences").select("*").eq("user_id", user.id).maybeSingle(),
        supabase.from("hw_activities").select("*").eq("user_id", user.id).neq("status", "archived").order("start_time"),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      let prefsRow = p;
      if (!prefsRow) {
        const guessTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Dhaka";
        const { data: created } = await supabase.from("hw_preferences").upsert({ user_id: user.id, timezone: guessTz }, { onConflict: "user_id" }).select().single();
        prefsRow = created;
      }
      const cp = cleanPrefs(prefsRow);
      setPrefs(cp);
      setActivities((acts || []).map(cleanActivity));
      const d0 = localDate(new Date(), cp.timezone);
      const { data: occ, error: e3 } = await supabase.from("hw_occurrences").select("*").eq("user_id", user.id)
        .gte("occurrence_date", addDays(d0, -1)).lte("occurrence_date", addDays(d0, 2)).order("planned_start");
      if (e3) throw e3;
      setOccurrences(occ || []);
      // Make sure today's plan exists the moment the user opens the app.
      if (!planned.current) {
        planned.current = true;
        const { error: pe } = await supabase.rpc("hw_plan_mine");
        if (!pe) {
          const { data: occ2 } = await supabase.from("hw_occurrences").select("*").eq("user_id", user.id)
            .gte("occurrence_date", addDays(d0, -1)).lte("occurrence_date", addDays(d0, 2)).order("planned_start");
          if (occ2) setOccurrences(occ2);
        }
      }
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [supabase, user]);

  useEffect(() => {
    planned.current = false;
    if (!user) { setActivities([]); setOccurrences([]); setPrefs(DEFAULT_PREFS); setLoading(false); return; }
    setLoading(true);
    load();
  }, [user, load]);

  // Live updates (answers from a notification button, the planner, other tabs).
  useEffect(() => {
    if (!supabase || !user) return undefined;
    let t = null;
    const bump = () => { clearTimeout(t); t = setTimeout(() => { load(); setVersion((v) => v + 1); }, 400); };
    const ch = supabase.channel(`hw-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "hw_occurrences", filter: `user_id=eq.${user.id}` }, bump)
      .on("postgres_changes", { event: "*", schema: "public", table: "hw_activities", filter: `user_id=eq.${user.id}` }, bump)
      .subscribe();
    const onFocus = () => bump();
    window.addEventListener("focus", onFocus);
    // The day changes at midnight; refresh every 5 minutes so the plan rolls over.
    const iv = setInterval(bump, 5 * 60 * 1000);
    return () => { clearTimeout(t); clearInterval(iv); window.removeEventListener("focus", onFocus); supabase.removeChannel(ch); };
  }, [supabase, user, load]);

  const savePrefs = async (patch) => {
    const next = { ...prefs, ...patch };
    const { data, error: e } = await supabase.from("hw_preferences").upsert({
      user_id: user.id, timezone: next.timezone, wake_time: next.wake_time, sleep_time: next.sleep_time,
      default_advance: next.default_advance, default_repeat_every: Number(next.default_repeat_every), default_max_reminders: Number(next.default_max_reminders),
      default_channels: next.default_channels, sound: next.sound, vibrate: next.vibrate, daily_summary: next.daily_summary,
      summary_time: next.summary_time, onboarded: next.onboarded,
    }, { onConflict: "user_id" }).select().single();
    if (e) throw e;
    setPrefs(cleanPrefs(data));
    return data;
  };

  const saveActivity = async (form) => {
    const row = toRow(form);
    let res;
    if (form.id) res = await supabase.from("hw_activities").update(row).eq("id", form.id).select().single();
    else res = await supabase.from("hw_activities").insert({ ...row, user_id: user.id }).select().single();
    if (res.error) throw res.error;
    await load();
    return res.data;
  };

  /** Many new activities at once (ready-made days). */
  const saveActivities = async (forms) => {
    const rows = forms.map((f) => ({ ...toRow(f), user_id: user.id }));
    const { data, error: e } = await supabase.from("hw_activities").insert(rows).select();
    if (e) throw e;
    await load();
    return data;
  };

  const setActivityStatus = async (id, status) => {
    const { error: e } = await supabase.from("hw_activities").update({ status }).eq("id", id);
    if (e) throw e;
    await load();
  };

  const deleteActivity = async (id) => {
    const { error: e } = await supabase.from("hw_activities").delete().eq("id", id);
    if (e) throw e;
    await load();
  };

  const duplicateActivity = async (a) => {
    const rest = { ...a };
    for (const k of ["id", "user_id", "created_at", "updated_at", "version"]) delete rest[k];
    return saveActivity({ ...rest, title: `${a.title} (2)`.slice(0, 200), status: "active" });
  };

  const respond = async (occurrenceId, action, minutes = null) => {
    const { data, error: e } = await supabase.rpc("hw_respond", { _occurrence: occurrenceId, _action: action, _minutes: minutes });
    if (e) throw e;
    await load();
    return data;
  };

  const submitFeedback = async (occurrenceId, f) => {
    const { data, error: e } = await supabase.rpc("hw_submit_feedback", {
      _occurrence: occurrenceId, _completed: f.completed, _actual_minutes: f.actual_minutes === "" || f.actual_minutes == null ? null : Number(f.actual_minutes),
      _understanding: f.understanding ? Number(f.understanding) : null, _answers: f.answers || {}, _learned: f.learned || null,
      _actual_start: f.actual_start || null, _actual_end: f.actual_end || null,
    });
    if (e) throw e;
    await load();
    return data;
  };

  const reschedule = async (occurrenceId, newStart) => {
    const { data, error: e } = await supabase.rpc("hw_reschedule_occurrence", { _occurrence: occurrenceId, _new_start: newStart.toISOString() });
    if (e) throw e;
    await load();
    return data;
  };

  /** Occurrences of any date range (history, analytics). */
  const fetchRange = useCallback(async (from, to) => {
    if (!supabase || !user) return [];
    const { data, error: e } = await supabase.from("hw_occurrences").select("*").eq("user_id", user.id)
      .gte("occurrence_date", from).lte("occurrence_date", to).order("planned_start");
    if (e) throw e;
    return data || [];
  }, [supabase, user]);

  const fetchFeedback = useCallback(async (ids) => {
    if (!supabase || !user || !ids.length) return [];
    const out = [];
    for (let i = 0; i < ids.length; i += 150) {
      const { data, error: e } = await supabase.from("hw_feedback").select("*").in("occurrence_id", ids.slice(i, i + 150));
      if (e) throw e;
      out.push(...(data || []));
    }
    return out;
  }, [supabase, user]);

  /** Activities including archived (for history labels). */
  const fetchAllActivities = useCallback(async () => {
    if (!supabase || !user) return [];
    const { data } = await supabase.from("hw_activities").select("*").eq("user_id", user.id);
    return (data || []).map(cleanActivity);
  }, [supabase, user]);

  /** This user's upcoming activity notifications (from the queue). */
  const fetchUpcomingJobs = useCallback(async (limit = 20) => {
    if (!supabase || !user) return [];
    const { data } = await supabase.from("notification_jobs").select("id,kind,channel,scheduled_at,status,payload")
      .eq("user_id", user.id).in("kind", ["hw_before", "hw_start", "hw_start_followup", "hw_snooze", "hw_end", "hw_end_followup", "hw_summary"]).in("status", ["pending", "retry"])
      .gte("scheduled_at", new Date(Date.now() - 60000).toISOString()).order("scheduled_at").limit(limit);
    return data || [];
  }, [supabase, user]);

  const fetchDeliveryLog = useCallback(async (limit = 30) => {
    if (!supabase || !user) return [];
    const { data } = await supabase.from("notification_logs").select("id,channel,status,provider,error,created_at,job_id,notification_jobs(kind,payload)")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(limit);
    return data || [];
  }, [supabase, user]);

  const activityById = useMemo(() => new Map(activities.map((a) => [a.id, a])), [activities]);
  const todays = useMemo(() => occurrences.filter((o) => o.occurrence_date === today), [occurrences, today]);

  const value = {
    prefs, tz, today, activities, activityById, occurrences, todays, loading, error, version,
    reload: load, savePrefs, saveActivity, saveActivities, setActivityStatus, deleteActivity, duplicateActivity,
    respond, submitFeedback, reschedule, fetchRange, fetchFeedback, fetchAllActivities, fetchUpcomingJobs, fetchDeliveryLog,
  };
  return <WaqtContext.Provider value={value}>{children}</WaqtContext.Provider>;
}

export const useWaqt = () => {
  const ctx = useContext(WaqtContext);
  if (!ctx) throw new Error("useWaqt must be used inside <WaqtProvider>");
  return ctx;
};
