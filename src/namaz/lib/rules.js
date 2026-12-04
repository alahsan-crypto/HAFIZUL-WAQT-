// Browser binding of the shared rule core (same code the Edge Functions use).
export {
  RULE_PRAYERS, RULE_TYPES, RULE_CHANNELS, RULE_BUTTON_ACTIONS, ADHAN_PLAY, DEFAULT_EMAIL_DAILY_LIMIT, DEFAULT_SNOOZE_MINUTES,
  normalizeRule, validateRule, ruleOffsets, renderRuleMessage, safeUrl, basePrayer,
  SECTIONS, PRAYER_SECTIONS, sectionButtonActions, followupTimes, untilJamaatOffsets, SIMPLE_COUNTS,
} from "../../../supabase/functions/_shared/ruleCore.js";
