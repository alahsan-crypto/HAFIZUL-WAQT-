// Browser binding of the shared jamaat core (same code the Edge Functions use).
export {
  JAMAAT_KEYS, JAMAAT_LEADS, JAMAAT_REPEATS, JAMAAT_RESPONSES, RESPONSE_TRACKER_STATUS, MAX_WAQT_WINDOW_MINUTES,
  MAGHRIB_LEAD_MINUTES, ADHAN_BEFORE_JAMAAT_MINUTES,
  isValidJamaatSpec, resolveJamaatSpec, effectiveSpec, jamaatTimesForDay, reminderOffsets, waqtReminderOffsets,
  mosqueForDate, pickMosque, JAMAAT_POLICY_DEFAULT, jamaatPolicy, effectiveJamaatPrefs,
  adhanTimesForDay, prayerStream, STEP_TEMPLATE,
} from "../../../supabase/functions/_shared/jamaatCore.js";
