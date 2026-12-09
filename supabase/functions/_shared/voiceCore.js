// HAFIZUL WAQT AI interactive voice call: what the AI knows, how it talks, and how its answers
// are read back. Pure functions (unit-tested); used by the voice-call Edge Function.

export const OFFICIAL_CALLER = { name: "HAFIZUL WAQT", id: "09000000000" };
export const DEFAULT_LIVE_MODEL = "models/gemini-2.5-flash-native-audio-latest";
export const LIVE_WS_URL = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
/** Hard limit for one call (the client hangs up; the token also expires). */
export const MAX_CALL_SECONDS = 5 * 60;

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

/** System instruction for the AI caller. Bengali by default; answers in English when the user speaks English. */
export function voiceInstruction(task = {}) {
  const lang = task.language === "en" ? "en" : "bn";
  const title = clean(task.title, 200) || (lang === "en" ? "your task" : "আপনার কাজ");
  const name = clean(task.user_name, 80);
  const lines = [
    `You are the voice of HAFIZUL WAQT, a personal routine and reminder assistant, calling the user from the official HAFIZUL WAQT account (09000000000).`,
    `This is a real two-way phone-like voice call. Keep every turn short (one or two sentences), warm and respectful. Never read long lists.`,
    lang === "en"
      ? `Speak English. If the user speaks Bengali, switch to Bengali.`
      : `Speak Bengali (বাংলা) by default, in simple Bangladeshi Bengali. If the user speaks English, answer in English.`,
    `Task: "${title}". Starts at ${clean(task.clock, 40) || "the planned time"} (${clean(task.timezone, 60) || "Asia/Dhaka"}), in about one minute.` +
      (Number(task.duration_minutes) > 0 ? ` Planned duration: ${Number(task.duration_minutes)} minutes.` : "") +
      (task.category ? ` Category: ${clean(task.category, 40)}.` : "") +
      (task.description ? ` Notes from the user: ${clean(task.description, 400)}.` : ""),
    name ? `The user's name is ${name}.` : "",
    `Conversation plan:`,
    `1. Greet with "Assalamu Alaikum" (Bengali: "আসসালামু আলাইকুম"), say the task starts in one minute, and ask whether they are ready.`,
    `2. Ask whether they have started or will start now. If not, ask when they will start (in how many minutes) and encourage them kindly.`,
    `3. Ask how long they plan to work on it today (unless already said).`,
    `4. Give one short, relevant encouragement or tip, tell them you will check their progress later, and say goodbye.`,
    `5. Then call the finish_call tool with what the user said. Also call finish_call if the user asks to end the call, says they are busy, or stays silent twice.`,
    `Understand short spoken answers ("হ্যাঁ", "না", "পরে", "আধা ঘণ্টা", "yes", "thirty minutes"). If unclear, ask once more briefly.`,
    `Do not invent facts about the user. Do not discuss unrelated topics at length; politely bring the conversation back to the task. Never ask for passwords, codes or money.`,
  ];
  return lines.filter(Boolean).join("\n");
}

/** BidiGenerateContentSetup for the Live API (also locked into the ephemeral token). */
export function voiceSetup(task = {}, { model = DEFAULT_LIVE_MODEL, voice = "Kore" } = {}) {
  const m = String(model || DEFAULT_LIVE_MODEL);
  return {
    model: m.startsWith("models/") ? m : `models/${m}`,
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || "Kore" } } },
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
    ? "[The user answered the call. Greet them now and start.]"
    : "[ব্যবহারকারী কলটি ধরেছেন। এখনই সালাম দিয়ে কথা শুরু করুন।]";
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
  const lines = transcript.map((t) => `${t.role === "user" ? "User" : "AI"}: ${t.text}`).join("\n");
  return `A reminder call about the task "${clean(task.title, 200)}" just ended. Transcript:\n${lines}\n\n` +
    `Return only JSON: {"ready": boolean|null, "started": boolean|null, "planned_minutes": integer|null, "later_minutes": integer|null, "summary": "one or two sentences in ${lang}"}. ` +
    `Use null when the user did not say it.`;
}
