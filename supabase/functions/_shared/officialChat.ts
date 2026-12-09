// Saves a one-tap notification answer in the user's chat with the official HAFIZUL WAQT account,
// as the user's own reply. Best effort: the answer itself (routine, tracker, attendance) is already
// stored before this runs, so a messenger hiccup never loses or blocks it.
import { answerText } from "./notifyCore.js";

export async function recordOfficialAnswer(db: any, userId: string, action: string, key: string, lang = "bn", meta: Record<string, unknown> = {}) {
  const text = answerText(action, lang);
  if (!userId || !text) return null;
  try {
    const { data, error } = await db.rpc("chat_system_record_answer", { _user: userId, _text: text, _key: key, _meta: { action, ...meta } });
    if (error) console.warn("official answer not saved", error.message);
    return data || null;
  } catch (e) {
    console.warn("official answer not saved", String((e as Error)?.message || e));
    return null;
  }
}
