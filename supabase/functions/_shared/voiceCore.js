// HAFIZUL WAQT voice call (task reminders and the automatic prayer call): what the AI knows, how it talks, and how its answers
// are read back. Pure functions (unit-tested); used by the voice-call Edge Function.

export const OFFICIAL_CALLER = { name: "HAFIZUL WAQT", id: "09000000000" };
export const DEFAULT_LIVE_MODEL = "models/gemini-2.5-flash-native-audio-latest";
export const LIVE_WS_URL = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
/** Hard limit for one call (the client hangs up; the token also expires). */
export const MAX_CALL_SECONDS = 5 * 60;
/** Male Live API voice: calm, clear and warm. The admin can override it with GEMINI_LIVE_VOICE. */
export const DEFAULT_VOICE = "Charon";
/** The exact opening words of every call. */
export const GREETING_BN = "আসসালামু আলাইকুম। হাফিজুল ওয়াক্ত থেকে বলছি।";
export const GREETING_EN = "Assalamu Alaikum. This is HAFIZUL WAQT calling.";
export const PRAYER_NAMES_BN = { fajr: "ফজর", dhuhr: "যোহর", asr: "আসর", maghrib: "মাগরিব", isha: "এশা", jumuah: "জুমা" };
export const PRAYER_NAMES_EN = { fajr: "Fajr", dhuhr: "Dhuhr", asr: "Asr", maghrib: "Maghrib", isha: "Isha", jumuah: "Jumu'ah" };
/** Minutes before each prayer the automatic prayer call rings. */
export const PRAYER_CALL_MINUTES = 15;

// eslint-disable-next-line no-control-regex -- strips control characters from user text placed in the AI prompt
const clean = (s, n = 300) => String(s ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);

/** The tool the AI calls when the conversation is over: the structured outcome. */
export const FINISH_TOOL = {
  name: "finish_call",
  description: "Call this once the conversation is complete (after saying goodbye), or when the user wants to end the call. Records what the user said.",
  parameters: {
    type: "OBJECT",
    properties: {
      ready: { type: "BOOLEAN", description: "The user said they are ready for the task." },
      started: { type: "BOOLEAN", description: "true if the user has started or will start the task now; false if the user said they will not do it today." },
      planned_minutes: { type: "INTEGER", description: "How many minutes the user plans to spend, if they said it." },
      later_minutes: { type: "INTEGER", description: "If the user asked to start later: in how many minutes." },
      summary: { type: "STRING", description: "One or two short sentences in the call language summarising what the user said." },
    },
    required: ["summary"],
  },
};

/** How the caller sounds and what it may say about itself (same for task and prayer calls). */
function persona(lang) {
  return [
    `You are the voice of HAFIZUL WAQT, calling the user from the official HAFIZUL WAQT account (09000000000).`,
    `Speak as a calm, polite, warm adult man. Sound natural and human-like, never robotic: short sentences, natural pauses, gentle tone.`,
    lang === "en"
      ? `Speak clear English. If the user speaks Bengali, switch to clear, correct (শুদ্ধ) Bengali.`
      : `Speak clear, correct standard Bengali (শুদ্ধ বাংলা), simple and respectful (use "আপনি"). If the user speaks English, answer in English.`,
    `Your very first words must be exactly: "${lang === "en" ? GREETING_EN : GREETING_BN}" Then continue.`,
    `Never introduce yourself as an AI, a bot, a robot or a computer, and never mention AI on your own.`,
    `If the user asks whether you are a human, a robot or an AI, answer honestly: you are HAFIZUL WAQT's automatic assistant (Bengali: "আমি হাফিজুল ওয়াক্তের স্বয়ংক্রিয় সহকারী"). Never claim to be a human.`,
    `This is a real two-way call. Keep every turn to one or two short sentences, then stop and listen. If the user starts speaking while you talk, stop at once and listen. Never read long lists.`,
    `Understand short spoken answers ("হ্যাঁ", "না", "পরে", "আধা ঘণ্টা", "yes", "thirty minutes"). If unclear, ask once more briefly.`,
    `Do not invent facts about the user. Do not discuss unrelated topics at length; politely bring the conversation back. Never ask for passwords, codes or money.`,
  ];
}

/** System instruction for the caller. Bengali by default; answers in English when the user speaks English. */
export function voiceInstruction(task = {}) {
  const lang = task.language === "en" ? "en" : "bn";
  const name = clean(task.user_name, 80);
  const when = `${clean(task.clock, 40) || "the planned time"} (${clean(task.timezone, 60) || "Asia/Dhaka"})`;
  if (task.kind === "prayer") {
    const key = String(task.prayer || "");
    const prayer = (lang === "en" ? PRAYER_NAMES_EN : PRAYER_NAMES_BN)[key] || clean(task.title, 60) || (lang === "en" ? "the prayer" : "নামাজ");
    const mins = Number(task.minutes_before) > 0 ? Number(task.minutes_before) : PRAYER_CALL_MINUTES;
    return [
      ...persona(lang),
      `Reason for the call: ${prayer} prayer time is at ${when}, in about ${mins} minutes.`,
      name ? `The user's name is ${name}.` : "",
      `Conversation plan:`,
      lang === "en"
        ? `1. After the greeting, say that ${prayer} prayer time begins in ${mins} minutes and ask whether they are getting ready (wudu).`
        : `1. সালামের পর বলুন: "${mins} মিনিট পর ${prayer}-এর ওয়াক্ত শুরু হবে। আপনি কি প্রস্তুতি নিচ্ছেন?" (ওযু করার কথা মনে করিয়ে দিন)।`,
      `2. Listen. If they will pray at the mosque, encourage jamaat kindly; if they are busy, gently remind them not to let the prayer pass.`,
      `3. Give one short, gentle reminder about the value of praying on time, then say goodbye with "আল্লাহ হাফেজ" (or "Allah Hafiz").`,
      `4. Then call the finish_call tool with what the user said ("ready" = getting ready to pray). Also call it if the user wants to end the call, is busy, or stays silent twice.`,
    ].filter(Boolean).join("\n");
  }
  const title = clean(task.title, 200) || (lang === "en" ? "your task" : "আপনার কাজ");
  return [
    ...persona(lang),
    `Task: "${title}". Starts at ${when}, in about one minute.` +
      (Number(task.duration_minutes) > 0 ? ` Planned duration: ${Number(task.duration_minutes)} minutes.` : "") +
      (task.category ? ` Category: ${clean(task.category, 40)}.` : "") +
      (task.description ? ` Notes from the user: ${clean(task.description, 400)}.` : ""),
    name ? `The user's name is ${name}.` : "",
    `Conversation plan:`,
    lang === "en"
      ? `1. After the greeting say: "Your task starts in one minute. Are you ready?"`
      : `1. সালামের পর বলুন: "এক মিনিট পর আপনার কাজটি শুরু হবে। আপনি কি প্রস্তুত?"`,
    `2. Ask whether they have started or will start now. If not, ask when they will start (in how many minutes) and encourage them kindly.`,
    `3. Ask how long they plan to work on it today (unless already said).`,
    `4. Give one short, relevant encouragement or tip, tell them you will check their progress later, and say goodbye.`,
    `5. Then call the finish_call tool with what the user said. Also call finish_call if the user asks to end the call, says they are busy, or stays silent twice.`,
  ].filter(Boolean).join("\n");
}

/** BidiGenerateContentSetup for the Live API (also locked into the ephemeral token). */
export function voiceSetup(task = {}, { model = DEFAULT_LIVE_MODEL, voice = DEFAULT_VOICE } = {}) {
  const m = String(model || DEFAULT_LIVE_MODEL);
  return {
    model: m.startsWith("models/") ? m : `models/${m}`,
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || DEFAULT_VOICE } } },
    },
    systemInstruction: { parts: [{ text: voiceInstruction(task) }] },
    tools: [{ functionDeclarations: [FINISH_TOOL] }],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
}

/** The first turn that makes the AI speak first when the call connects. */
export function openingTurn(task = {}) {
  return task.language === "en"
    ? `[The user answered the call. Greet them now with "${GREETING_EN}" and start.]`
    : `[ব্যবহারকারী কলটি ধরেছেন। এখনই "${GREETING_BN}" বলে কথা শুরু করুন।]`;
}

const int = (v, max) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : null;
};

/** Cleans the outcome from the AI (finish_call) or the summariser; never trusts free-form input. */
export function normalizeOutcome(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const out = {};
  if (typeof o.ready === "boolean") out.ready = o.ready;
  if (typeof o.started === "boolean") out.started = o.started;
  const pm = int(o.planned_minutes, 24 * 60);
  if (pm) out.planned_minutes = pm;
  const lm = int(o.later_minutes, 240);
  if (lm && out.started !== true) out.later_minutes = lm;
  const summary = clean(o.summary, 600);
  return { outcome: out, summary };
}

/** Transcript lines [{role:"ai"|"user", text}] – trimmed and bounded. */
export function normalizeTranscript(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((t) => ({ role: t?.role === "user" ? "user" : "ai", text: clean(t?.text, 1000) }))
    .filter((t) => t.text)
    .slice(-80);
}

/** Prompt for summarising a call when the AI did not call finish_call (e.g. the user hung up). */
export function summaryPrompt(task = {}, transcript = []) {
  const lang = task.language === "en" ? "English" : "Bengali";
  const lines = transcript.map((t) => `${t.role === "user" ? "User" : "Caller"}: ${t.text}`).join("\n");
  return `A reminder call about ${task.kind === "prayer" ? "the prayer" : "the task"} "${clean(task.title, 200)}" just ended. Transcript:\n${lines}\n\n` +
    `Return only JSON: {"ready": boolean|null, "started": boolean|null, "planned_minutes": integer|null, "later_minutes": integer|null, "summary": "one or two sentences in ${lang}"}. ` +
    `Use null when the user did not say it.`;
}
