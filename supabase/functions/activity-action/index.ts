// HAFIZUL WAQT one-tap answers from a notification (push button or email link).
//   started / not_started / later / skip → hw_respond
//   done / not_done                     → hw_submit_feedback (the user's own answer)
// The body carries a signed token bound to one user, one activity day and one
// answer, so no login is needed and nobody can answer for someone else.
import { adminClient, corsHeaders, json } from "../_shared/server.ts";
import { hwActionReply, verifyActivityToken } from "../_shared/waqtCore.js";
import { recordOfficialAnswer } from "../_shared/officialChat.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const b = await req.json().catch(() => ({}));
  const fields = { u: String(b.u || ""), o: String(b.o || ""), a: String(b.a || ""), e: String(b.e || ""), s: String(b.s || "") };
  const secret = Deno.env.get("JAMAAT_ACTION_SECRET") || Deno.env.get("CRON_SECRET") || "";
  const lang = b.lang === "en" ? "en" : "bn";
  if (!(await verifyActivityToken(fields, secret))) {
    return json({ ok: false, error: lang === "en" ? "This link has expired or is not valid." : "লিংকের মেয়াদ শেষ বা লিংকটি সঠিক নয়।" }, 401);
  }
  const db = adminClient();
  const minutes = Math.min(240, Math.max(1, Number(b.minutes) || 10));
  let res;
  if (fields.a === "done" || fields.a === "not_done") {
    res = await db.rpc("hw_submit_feedback", { _occurrence: fields.o, _completed: fields.a === "done" ? "yes" : "no", _user: fields.u });
  } else {
    res = await db.rpc("hw_respond", { _occurrence: fields.o, _action: fields.a, _minutes: minutes, _user: fields.u });
  }
  if (res.error) {
    return json({ ok: false, error: lang === "en" ? "Could not save your answer. Please open the app." : "উত্তর সংরক্ষণ করা যায়নি। অ্যাপ খুলে আবার চেষ্টা করুন।", detail: res.error.message }, 400);
  }
  const { data: occ } = await db.from("hw_occurrences").select("id,activity_id,status").eq("id", fields.o).maybeSingle();
  const { data: act } = occ ? await db.from("hw_activities").select("title").eq("id", occ.activity_id).maybeSingle() : { data: null };
  const reply = hwActionReply(fields.a, lang, act?.title || "");
  // Also kept in the user's chat with HAFIZUL WAQT (the answer is already saved above).
  await recordOfficialAnswer(db, fields.u, fields.a, `hw:${fields.o}:${fields.a}`, lang, { occurrence_id: fields.o, activity: act?.title || null });
  return json({ ok: true, action: fields.a, status: occ?.status || null, ...reply });
});
