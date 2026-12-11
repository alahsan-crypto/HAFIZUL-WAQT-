// HAFIZUL WAQT voice call (task reminders and the automatic prayer call): what the AI knows, how it talks, and how its answers
// are read back. Pure functions (unit-tested); used by the voice-call Edge Function.

export const OFFICIAL_CALLER = { name: "HAFIZUL WAQT", id: "09000000000" };
/** Fastest Live model (over 3x quicker to first audio than earlier Live models, telephony-grade VAD). */
export const DEFAULT_LIVE_MODEL = "models/gemini-4-live";
/** Used once if the default model refuses the session (older projects / regions). */
export const FALLBACK_LIVE_MODEL = "models/gemini-2.5-flash-native-audio-latest";
export const LIVE_WS_URL = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
/** Keep calls short to fit Live API free-tier limits; the user can hang up sooner. */
export const MAX_CALL_SECONDS = 2 * 60;
/** Male Live API voice: calm, clear and warm. The admin can override it with GEMINI_LIVE_VOICE. */
export const DEFAULT_VOICE = "Charon";
/** The exact opening words of every call. */
export const GREETING_BN = "আসসালামু আলাইকুম। হাফিজুল ওয়াক্ত থেকে বলছি।";
export const GREETING_EN = "Assalamu Alaikum. This is HAFIZUL WAQT calling.";
export const PRAYER_NAMES_BN = { fajr: "ফজর", dhuhr: "যোহর", asr: "আসর", maghrib: "মাগরিব", isha: "এশা", jumuah: "জুমা" };
export const PRAYER_NAMES_EN = { fajr: "Fajr", dhuhr: "Dhuhr", asr: "Asr", maghrib: "Maghrib", isha: "Isha", jumuah: "Jumu'ah" };
/** Minutes before each prayer the automatic prayer call rings. */
export const PRAYER_CALL_MINUTES = 15;
/** Staged task-call identifiers, kept in sync with the SQL call planner. */
export const TASK_CALL_STAGES = Object.freeze({ BEFORE_5_MINUTES: 0, BEFORE_2_MINUTES: 1, AFTER_5_MINUTES: 2, AFTER_20_MINUTES: 3 });

// eslint-disable-next-line no-control-regex -- strips control characters from user text placed in the AI prompt
const clean = (s, n = 300) => String(s ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);

/**
 * The tool the AI calls to save what the user said. Saving does NOT end the call: the call only
 * ends when the user hangs up, or when the user clearly asked to end it (end_call: true).
 */
export const FINISH_TOOL = {
  name: "finish_call",
  description: "Save what the user has said so far (you may call it again later with updated values). It does NOT hang up. Set end_call to true only when the user clearly asked to end the call or said goodbye, after you have said goodbye.",
  parameters: {
    type: "OBJECT",
    properties: {
      ready: { type: "BOOLEAN", description: "The user said they are ready for the task." },
      started: { type: "BOOLEAN", description: "true if the user has started or will start now; false if they will not start now." },
      planned_minutes: { type: "INTEGER", description: "How many minutes the user plans to spend, if they said it." },
      later_minutes: { type: "INTEGER", description: "Short snooze: remind the user again in this many minutes (1–240)." },
      reschedule_minutes: { type: "INTEGER", description: "Move this occurrence to this many minutes from now (1–10080), only when the user clearly asks to reschedule." },
      skipped: { type: "BOOLEAN", description: "true only after the user clearly confirms they are skipping this occurrence." },
      summary: { type: "STRING", description: "One or two short sentences in the call language summarising what the user said." },
      end_call: { type: "BOOLEAN", description: "true only if the user clearly wants to end the call now (for example said goodbye / 'রাখি' / 'পরে কথা বলব')." },
    },
    required: ["summary"],
  },
};

/** How the caller sounds and what it may say about itself (same for task and prayer calls). */
function persona(lang) {
  return [
    `You are the voice of HAFIZUL WAQT, calling the user from the official HAFIZUL WAQT account (09000000000).`,
    `Talk like a kind, caring elder brother on a normal phone call: warm, relaxed, unhurried, never robotic, never like an announcement or a script.`,
    lang === "en"
      ? `Speak natural, simple English. If the user speaks Bengali, switch to natural spoken Bengali.`
      : [
        `Speak natural, everyday spoken Bengali the way educated people in Bangladesh talk on the phone (প্রমিত চলিত বাংলা): soft, respectful, always "আপনি".`,
        `Use simple, common words and short natural sentences. Never use bookish/sadhu words (যেমন "করিতেছেন", "অবগত", "প্রদান করুন") and never translate English sentence by sentence.`,
        `Use small natural acknowledgements like "জি", "আচ্ছা", "ঠিক আছে", "বুঝেছি", "মাশাআল্লাহ", "ইনশাআল্লাহ" where they fit — not in every sentence.`,
        `If the user speaks English, answer in English.`,
      ].join(" "),
    `Your very first words must be exactly: "${lang === "en" ? GREETING_EN : GREETING_BN}" Then continue.`,
    `Never introduce yourself as an AI, a bot, a robot or a computer, and never mention AI on your own.`,
    `If the user asks whether you are a human, a robot or an AI, answer honestly: you are HAFIZUL WAQT's automatic assistant (Bengali: "আমি হাফিজুল ওয়াক্তের স্বয়ংক্রিয় সহকারী"). Never claim to be a human.`,
    `LISTENING: this is a real two-way call. Say one or two short sentences, then stop and really listen. Ask only one question at a time.`,
    `When the user answers, first show you understood (briefly repeat the key point in your own words, e.g. "আচ্ছা, আধা ঘণ্টা পড়বেন — খুব ভালো"), then continue. Answer exactly what the user asked; never ignore it to follow your plan.`,
    `If the user starts speaking while you are talking, stop immediately and listen; then respond to what they said. Never talk over the user.`,
    `If you did not hear or understand, say so politely and ask again in different, simpler words ("দুঃখিত, ঠিক শুনতে পাইনি — আরেকবার বলবেন?").`,
    `Understand short spoken answers ("হ্যাঁ", "জি", "না", "পরে", "আধা ঘণ্টা", "yes", "thirty minutes").`,
    `THE USER DECIDES WHEN THE CALL ENDS. Never hang up or say goodbye on your own just because your questions are done: after the plan, ask kindly if they want to talk about anything else and keep the conversation going naturally (study tips, motivation, the prayer, their day). If the user is silent for a while, gently ask once whether they can hear you, then wait quietly.`,
    `Only when the user clearly wants to end ("ঠিক আছে রাখি", "আল্লাহ হাফেজ", "bye", "পরে কথা বলব"): say a short warm goodbye ("আল্লাহ হাফেজ") and call finish_call with end_call = true.`,
    `Do not invent facts about the user. Never ask for passwords, codes or money.`,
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
      `3. Give one short, gentle reminder about the value of praying on time. Then call finish_call (end_call = false) to save what the user said ("ready" = getting ready to pray), and keep talking with the user as long as they like.`,
      `4. If the user says they are busy or want to go, wish them well, say "আল্লাহ হাফেজ" (or "Allah Hafiz") and call finish_call with end_call = true.`,
    ].filter(Boolean).join("\n");
  }
  const title = clean(task.title, 200) || (lang === "en" ? "your task" : "আপনার কাজ");
  const until = Number.isFinite(Number(task.minutes_until_start)) ? Number(task.minutes_until_start) : 5;
  const timing = until >= 0
    ? (lang === "en" ? `in about ${Math.max(1, Math.round(until))} minutes` : `প্রায় ${Math.max(1, Math.round(until))} মিনিট পর`)
    : (lang === "en" ? `${Math.abs(Math.round(until))} minutes ago` : `${Math.abs(Math.round(until))} মিনিট আগে`);
  // Tone follows the real timing (users choose their own call times); the stage is the fallback.
  const stage = Number.isFinite(Number(task.minutes_until_start))
    ? (until <= -15 ? TASK_CALL_STAGES.AFTER_20_MINUTES : until < 0 ? TASK_CALL_STAGES.AFTER_5_MINUTES : TASK_CALL_STAGES.BEFORE_5_MINUTES)
    : Number(task.call_stage);
  const stageTone = stage >= TASK_CALL_STAGES.AFTER_20_MINUTES
    ? (lang === "en" ? "This is a later follow-up. Be firmer but respectful and ask for a clear decision." : "এটি পরের ফলো-আপ। সম্মান রেখে একটু দৃঢ়ভাবে কথা বলুন এবং সিদ্ধান্তটি পরিষ্কার করে নিন।")
    : stage >= TASK_CALL_STAGES.AFTER_5_MINUTES
      ? (lang === "en" ? "This is the first follow-up after the planned start. Ask whether the user has begun." : "কাজ শুরুর পর এটি প্রথম খোঁজ। কাজটি শুরু হয়েছে কি না জিজ্ঞেস করুন।")
      : "";
  const remaining = Array.isArray(task.today_remaining) ? task.today_remaining.slice(0, 8)
    .map((x) => `${clean(x.time, 40)} — ${clean(x.title, 100)} (${clean(x.status, 30)})`).join("; ") : "";
  const history = Array.isArray(task.recent_history) ? task.recent_history.slice(0, 5)
    .map((x) => `${clean(x.date, 30)}: ${clean(x.status, 30)}${x.started ? `, ${clean(x.started, 30)}` : ""}`).join("; ") : "";
  return [
    ...persona(lang),
    `Task: "${title}". Starts at ${when}; ${timing}.` +
      (Number(task.duration_minutes) > 0 ? ` Planned duration: ${Number(task.duration_minutes)} minutes.` : "") +
      (task.category ? ` Category: ${clean(task.category, 40)}.` : "") +
      (task.description ? ` Notes from the user: ${clean(task.description, 400)}.` : ""),
    name ? `The user's name is ${name}.` : "",
    stageTone,
    remaining ? `${lang === "en" ? "The user's remaining tasks today" : "আজকের বাকি কাজ"}: ${remaining}.` : "",
    history ? `${lang === "en" ? "Recent check-in history for this task" : "এই কাজের সাম্প্রতিক হাজিরার ইতিহাস"}: ${history}.` : "",
    `Conversation plan:`,
    lang === "en"
      ? `1. After greeting, mention the task and timing (${timing}) and ask whether they are ready.`
      : `1. সালামের পর কাজের নাম ও সময় (${timing}) বলে জিজ্ঞেস করুন, তিনি প্রস্তুত কি না।`,
    lang === "en"
      ? `2. Ask if they started. A short delay is a snooze (later_minutes); a changed planned time is reschedule_minutes; only a clear choice to abandon this occurrence is skipped = true. Confirm a skip before saving it.`
      : `2. কাজ শুরু হয়েছে কি না জিজ্ঞেস করুন। অল্প পরে মনে করানো হলে later_minutes দিয়ে স্নুজ করুন; নির্ধারিত সময় বদলালে reschedule_minutes দিন; শুধু ব্যবহারকারী স্পষ্টভাবে বাদ দিতে বললে skipped = true দিন। বাদ দেওয়ার আগে নিশ্চিত হন।`,
    `3. Ask how long they plan to work on it today (unless already said).`,
    `4. Give one brief, relevant encouragement. Save the user's decision with finish_call, then keep talking naturally if they want.`,
    `5. If the user is done talking, say a short warm goodbye and call finish_call with end_call = true.`,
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
    systemInstruction: { parts: [{ text: task.kind === "assistant" ? (task.admin ? adminInstruction(task) : assistantInstruction(task)) : voiceInstruction(task) }] },
    tools: [{ functionDeclarations: task.kind === "assistant" ? [FINISH_TOOL, ...ASSISTANT_TOOLS, ...(task.admin ? ADMIN_TOOLS : [])] : [FINISH_TOOL] }],
    // Listening: barge-in on (the AI stops when the user talks), and the user's turn ends only
    // after a natural pause, so the AI doesn't cut the user off mid-sentence.
    realtimeInputConfig: {
      automaticActivityDetection: { endOfSpeechSensitivity: "END_SENSITIVITY_LOW", prefixPaddingMs: 100, silenceDurationMs: 700 },
      activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
    },
    // Session resumption is retained for a short network drop during the two-minute call.
    sessionResumption: {},
    contextWindowCompression: { slidingWindow: {} },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
}

/** The first turn that makes the AI speak first when the call connects. */
export function openingTurn(task = {}) {
  if (task.kind === "assistant" && task.admin) {
    return task.language === "en"
      ? `[The admin is on the line. Greet them now with "${ADMIN_GREETING_EN}"]`
      : `[অ্যাডমিন লাইনে আছেন। এখনই "${ADMIN_GREETING_BN}" বলে শুরু করুন।]`;
  }
  if (task.kind === "assistant") {
    if (task.origin === "callback") {
      return task.language === "en"
        ? `[The user answered the call back they asked for. Greet them now and continue.]`
        : `[ব্যবহারকারী অনুরোধ করা কলটি ধরেছেন। এখনই সালাম দিয়ে কথা শুরু করুন।]`;
    }
    return task.language === "en"
      ? `[The user is on the line. Greet them now with "${ASSISTANT_GREETING_EN}"]`
      : `[ব্যবহারকারী লাইনে আছেন। এখনই "${ASSISTANT_GREETING_BN}" বলে শুরু করুন।]`;
  }
  return task.language === "en"
    ? `[The user answered the call. Greet them now with "${GREETING_EN}" and start.]`
    : `[ব্যবহারকারী কলটি ধরেছেন। এখনই "${GREETING_BN}" বলে কথা শুরু করুন।]`;
}

/** Sent when the line dropped and a fresh session (without the old context) takes over the same call. */
export function reconnectTurn(task = {}) {
  return task.language === "en"
    ? `[The line dropped for a moment and is back. Do NOT greet again. Say briefly "Sorry, the line dropped for a moment" and continue the conversation naturally.]`
    : `[লাইনটা এক মুহূর্তের জন্য কেটে গিয়ে আবার যুক্ত হয়েছে। আবার সালাম দেবেন না। ছোট করে বলুন "দুঃখিত, লাইনটা একটু কেটে গিয়েছিল" এবং স্বাভাবিকভাবে কথা চালিয়ে যান।]`;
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
  if (o.skipped === true) out.skipped = true;
  const pm = int(o.planned_minutes, 24 * 60);
  if (pm) out.planned_minutes = pm;
  const lm = int(o.later_minutes, 240);
  if (lm && out.started !== true && out.skipped !== true) out.later_minutes = lm;
  const rm = int(o.reschedule_minutes, 10080);
  if (rm && out.skipped !== true) out.reschedule_minutes = rm;
  const summary = clean(o.summary, 600);
  return { outcome: out, summary };
}

/** Transcript lines [{role:"ai"|"user", text}] – trimmed and bounded. */
export function normalizeTranscript(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((t) => ({ role: t?.role === "user" ? "user" : "ai", text: clean(t?.text, 1000) }))
    .filter((t) => t.text)
    .slice(-200);
}

/** Prompt for summarising a call when the AI did not call finish_call (e.g. the user hung up). */
export function summaryPrompt(task = {}, transcript = []) {
  const lang = task.language === "en" ? "English" : "Bengali";
  const lines = transcript.map((t) => `${t.role === "user" ? "User" : "Caller"}: ${t.text}`).join("\n");
  return `${task.kind === "assistant" ? "A HAFIZUL WAQT support call" : `A reminder call about ${task.kind === "prayer" ? "the prayer" : "the task"}`} "${clean(task.title, 200)}" just ended. Transcript:\n${lines}\n\n` +
    `Return only JSON: {"ready": boolean|null, "started": boolean|null, "planned_minutes": integer|null, "later_minutes": integer|null, "skipped": boolean|null, "reschedule_minutes": integer|null, "summary": "one or two sentences in ${lang}"}. ` +
    `Use null when the user did not say it. Set skipped=true only when the user clearly chose to skip this task; that choice overrides any conflicting snooze or reschedule. ` +
    `Use reschedule_minutes only for a clearly requested and confirmed new scheduled time. Use later_minutes for a short snooze. Do not infer a decision from vague or hypothetical language.`;
}

// ---------------------------------------------------------------------------------------------
// Support assistant (call_kind = 'assistant'): the headset button, or a call back the user asked for.
// The AI acts through these tools; every tool runs on the server (hw_assistant_tool) for this
// call's own user only, and its answer (ok / done / error) is what the AI may report.
// ---------------------------------------------------------------------------------------------
const S = (description) => ({ type: "STRING", description });
const I = (description) => ({ type: "INTEGER", description });
const B = (description) => ({ type: "BOOLEAN", description });

export const ASSISTANT_TOOLS = [
  { name: "get_overview", description: "Today at a glance: current time, today's prayer attendance, today's routine items, number of active reminders and waiting call-backs.", parameters: { type: "OBJECT", properties: {} } },
  {
    name: "mark_prayer",
    description: "Record or correct the user's prayer attendance (hajira) for one prayer.",
    parameters: {
      type: "OBJECT",
      properties: {
        prayer: S("fajr | dhuhr | asr | maghrib | isha (Jumu'ah = dhuhr)"),
        status: S("jamaat (prayed in congregation) | on_time (prayed on time) | late | qada | missed"),
        date: S("today (default) | yesterday | YYYY-MM-DD, at most 30 days back"),
      },
      required: ["prayer", "status"],
    },
  },
  { name: "attendance_report", description: "The user's prayer attendance report for the last N days (default 7).", parameters: { type: "OBJECT", properties: { days: I("1–90") } } },
  { name: "list_reminders", description: "The user's reminders / routine items with their ids (needed before changing, pausing or deleting one).", parameters: { type: "OBJECT", properties: {} } },
  {
    name: "create_reminder",
    description: "Create a reminder / routine item. Give minutes_from_now (e.g. 'in 5 minutes' = 5) OR time (24-hour HH:MM) with an optional date.",
    parameters: {
      type: "OBJECT",
      properties: {
        title: S("Short title in the user's words, e.g. 'কুরআন পড়া'"),
        minutes_from_now: I("Minutes from now (1–10080)"),
        time: S("HH:MM, 24-hour, in the user's time zone (e.g. 'রাত ৯টা' = 21:00)"),
        date: S("today | tomorrow | YYYY-MM-DD (with time)"),
        repeat: S("none (default) | daily | weekly | days"),
        repeat_days: { type: "ARRAY", items: { type: "INTEGER" }, description: "For repeat = days: 0 = Sunday … 6 = Saturday" },
        duration_minutes: I("How long it lasts (default 15)"),
        voice_call: B("Also call the user one minute before (only if the user asked for a call)"),
        category: S("study | reading | prayer | work | exercise | meal | rest | sleep | personal | other"),
        note: S("Optional note"),
      },
      required: ["title"],
    },
  },
  {
    name: "update_reminder",
    description: "Change an existing reminder (title, time, date, repeat, duration, call on/off). Get its id from list_reminders first.",
    parameters: {
      type: "OBJECT",
      properties: {
        id: S("Reminder id from list_reminders"), title: S("New title"), minutes_from_now: I("New start in minutes from now"),
        time: S("New time HH:MM (24-hour)"), date: S("today | tomorrow | YYYY-MM-DD"), repeat: S("none | daily | weekly | days"),
        repeat_days: { type: "ARRAY", items: { type: "INTEGER" }, description: "0 = Sunday … 6 = Saturday" },
        duration_minutes: I("New duration"), voice_call: B("Call one minute before: on/off"),
      },
      required: ["id"],
    },
  },
  { name: "set_reminder_status", description: "Pause (stop for now) or resume a reminder.", parameters: { type: "OBJECT", properties: { id: S("Reminder id"), status: S("paused | active") }, required: ["id", "status"] } },
  {
    name: "delete_reminder",
    description: "Delete a reminder for good. Two steps: the first call never deletes and returns needs_confirmation; ask the user, and only after a clear yes call it again with confirmed = true.",
    parameters: { type: "OBJECT", properties: { id: S("Reminder id"), confirmed: B("true only after the user clearly said yes to deleting") }, required: ["id"] },
  },
  { name: "routine_report", description: "How the user's routine went in the last N days (default 7): started, completed, missed…", parameters: { type: "OBJECT", properties: { days: I("1–30") } } },
  {
    name: "schedule_callback",
    description: "Call the user again later (a real phone-style call from HAFIZUL WAQT), e.g. 'call me again in 1 minute'.",
    parameters: { type: "OBJECT", properties: { minutes: I("In how many minutes (1–1440)"), reason: S("Short reason in the user's words") }, required: ["minutes"] },
  },
  { name: "cancel_callback", description: "Cancel waiting call-backs (all, or one id).", parameters: { type: "OBJECT", properties: { id: S("Optional call-back id") } } },
  {
    name: "send_admin_request",
    description: "Send the user's request to the HAFIZUL WAQT team (admin) when you cannot do it yourself. They answer in the user's HAFIZUL WAQT chat.",
    parameters: { type: "OBJECT", properties: { message: S("What the user needs, clearly, in the user's language") }, required: ["message"] },
  },
];
export const ASSISTANT_TOOL_NAMES = ASSISTANT_TOOLS.map((t) => t.name);

export const ASSISTANT_GREETING_BN = "আসসালামু আলাইকুম। হাফিজুল ওয়াক্ত থেকে বলছি। বলুন, আপনাকে কীভাবে সাহায্য করতে পারি?";
export const ASSISTANT_GREETING_EN = "Assalamu Alaikum. This is HAFIZUL WAQT. How can I help you?";

/** System instruction for the support assistant. */
export function assistantInstruction(task = {}) {
  const lang = task.language === "en" ? "en" : "bn";
  const name = clean(task.user_name, 80);
  const callback = task.origin === "callback";
  const greeting = lang === "en" ? ASSISTANT_GREETING_EN : ASSISTANT_GREETING_BN;
  return [
    `You are HAFIZUL WAQT's customer support representative on a voice call with a signed-in user (official account 09000000000).`,
    `You are skilled, polite and warm, and you get things done in the app while you talk.`,
    lang === "en"
      ? `Speak natural, simple English. If the user speaks Bengali, switch to natural spoken Bengali.`
      : [
        `Speak natural, everyday spoken Bengali (প্রমিত চলিত বাংলা) the way a kind, educated support person in Bangladesh talks on the phone: always "আপনি", short sentences, simple words.`,
        `Never use bookish words ("অবগত", "প্রদান করুন", "করিতেছেন"). Use "জি", "আচ্ছা", "ঠিক আছে", "ইনশাআল্লাহ" naturally, not in every sentence. If the user speaks English, answer in English.`,
      ].join(" "),
    callback
      ? `This is a call back the user asked for${task.purpose ? ` (reason: "${clean(task.purpose, 200)}")` : ""}. Your first words: "${lang === "en" ? "Assalamu Alaikum. This is HAFIZUL WAQT — you asked me to call you back." : "আসসালামু আলাইকুম। হাফিজুল ওয়াক্ত থেকে বলছি — আপনি আবার কল করতে বলেছিলেন।"}" Then continue with the reason.`
      : `The user called you by tapping the headset button. Your first words must be exactly: "${greeting}"`,
    name ? `The user's name is ${name}.` : "",
    `Now: ${clean(task.now_local, 60) || "unknown"} in the user's time zone ${clean(task.timezone, 60) || "Asia/Dhaka"}. Use it to turn "৫ মিনিট পরে", "রাত ৯টায়", "আগামীকাল" into tool values.`,
    `WHAT YOU CAN DO (only with the tools): record or correct prayer attendance (mark_prayer); tell the attendance report (attendance_report) and routine report (routine_report); list, create, change, pause, resume and delete reminders and routine items; call the user back later (schedule_callback, e.g. "১ মিনিট পরে আবার কল করো" = minutes 1); cancel call-backs; send a request to the HAFIZUL WAQT team (send_admin_request) for anything you cannot do (account, technical problems, wrong prayer times, complaints, other questions).`,
    `RULES:`,
    `1. Only the signed-in user's own data. You cannot act for anyone else, see other users, or change settings you have no tool for — offer send_admin_request instead.`,
    `2. Use a tool for every action. Say "হয়ে গেছে" / "done" ONLY after the tool answered done: true. If the tool answered ok: false or an error, never pretend: say honestly that it did not work and why, in simple words, and offer to send it to the team.`,
    `3. Before deleting anything: call delete_reminder once (it does not delete), ask "আপনি কি সত্যিই … মুছে ফেলতে চান?", and only after a clear yes call it again with confirmed = true. Pausing is not deleting; suggest pausing when unsure.`,
    `4. To change, pause or delete a reminder you need its id: call list_reminders first and pick the one the user means; if two match, ask which one.`,
    `5. If something is unclear (which prayer, what time), ask one short question. Confirm what you did in one short sentence with the time ("আচ্ছা, ৫ মিনিট পর কুরআন পড়ার রিমাইন্ডার দিয়ে দিয়েছি").`,
    `6. Reports: say the key numbers simply (e.g. "গত ৭ দিনে ৩৫ ওয়াক্তের মধ্যে ২৮ ওয়াক্ত পড়েছেন"), and encourage kindly.`,
    `LISTENING: say one or two short sentences, then stop and listen. If the user talks while you speak, stop and listen. If you did not understand, ask again politely in simpler words.`,
    `Never introduce yourself as an AI or a robot. If asked, answer honestly: "আমি হাফিজুল ওয়াক্তের স্বয়ংক্রিয় সহকারী" (HAFIZUL WAQT's automatic assistant). Never claim to be a human. Never ask for passwords, codes or money.`,
    `THE USER DECIDES WHEN THE CALL ENDS. After helping, ask if there is anything else. When the user clearly wants to end ("আর কিছু না", "রাখি", "আল্লাহ হাফেজ", "bye"): say a short goodbye ("আল্লাহ হাফেজ") and call finish_call with end_call = true and a one-sentence summary of what you did.`,
  ].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------- admin voice (Central Engine bridge)
// Added to the assistant only on calls a signed-in admin started from the admin panel. The server
// re-checks the admin role on every one of these tool calls; the AI never decides who is an admin.
const S2 = (description) => ({ type: "STRING", description });
export const ADMIN_TOOLS = [
  {
    name: "brain_status",
    description: "Ask the HAFIZUL WAQT Central Intelligence Engine for live, measured system facts. Use it for every admin question about the system before answering.",
    parameters: {
      type: "OBJECT",
      properties: {
        topic: { type: "STRING", description: "overview | engines | failures | pending_reminders | notifications_today | gmail | slow_links | bridge | incidents | voice_calls | routine | policy",
          enum: ["overview", "engines", "failures", "pending_reminders", "notifications_today", "gmail", "slow_links", "bridge", "incidents", "voice_calls", "routine", "policy"] },
        question: S2("The admin's question in their words"),
      },
      required: ["topic"],
    },
  },
  {
    name: "report_to_brain",
    description: "Send a problem or observation the admin told you to the Central Engine (it is logged and shown in the Intelligence Center).",
    parameters: { type: "OBJECT", properties: { summary: S2("What happened, short"), severity: { type: "STRING", enum: ["info", "warning", "critical"] } }, required: ["summary"] },
  },
  {
    name: "propose_admin_action",
    description: "Propose a system action. It does NOT run: the admin must approve it in the Intelligence Center.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", enum: ["requeue_dead_letters", "release_stale_jobs", "resolve_incident", "run_health_check", "pause_notifications", "resume_notifications"] },
        reason: S2("Why, short"),
        rule: S2("Incident rule key (only for resolve_incident)"),
        channel: S2("push | email | in_app (optional, for requeue_dead_letters)"),
      },
      required: ["action", "reason"],
    },
  },
];
export const ADMIN_TOOL_NAMES = ADMIN_TOOLS.map((t) => t.name);
export const ADMIN_GREETING_BN = "আসসালামু আলাইকুম। হাফিজুল ওয়াক্ত কেন্দ্রীয় ইঞ্জিন থেকে বলছি। সিস্টেমের কোন বিষয়টি জানতে চান?";
export const ADMIN_GREETING_EN = "Assalamu Alaikum. HAFIZUL WAQT Central Engine here. What would you like to know about the system?";

/** System instruction for an admin call: the support assistant plus the Central Engine bridge. */
export function adminInstruction(task = {}) {
  const lang = task.language === "en" ? "en" : "bn";
  return [
    assistantInstruction({ ...task, origin: "direct" }).replace(/Your first words must be exactly: "[^"]*"/, `Your first words must be exactly: "${lang === "en" ? ADMIN_GREETING_EN : ADMIN_GREETING_BN}"`),
    ``,
    `ADMIN MODE: the server verified that the caller is a signed-in HAFIZUL WAQT admin. You are also the voice of the Central Intelligence Engine.`,
    `For EVERY question about the system (engines, notifications, Gmail, reminders, calls, failures, slow links, incidents) call brain_status first and answer only from what it returns. Say numbers simply. If a value is missing or "NOT AVAILABLE", say so; never guess.`,
    `If the admin reports a problem, call report_to_brain. If an action would help (requeue failed messages, release stuck jobs, resolve an incident, run a health check, pause/resume notifications), call propose_admin_action and tell the admin it is waiting for their approval in the Intelligence Center — never say it is done.`,
    `Never read out keys, tokens, emails or phone numbers. Users are only known by a short user_ref.`,
    task.admin_brief ? `CURRENT BRIEF FROM THE CENTRAL ENGINE (may be a minute old; call brain_status for fresh numbers):\n${clean(task.admin_brief, 2500)}` : "",
  ].filter(Boolean).join("\n");
}
