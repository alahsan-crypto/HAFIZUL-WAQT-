# HAFIZUL WAQT — Central Intelligence Engine, Dual AI Bridge and Live Neural Network

This extends the existing architecture. Nothing was rebuilt or removed: the prayer scheduler
(`notification-scheduler`), the 24-hour routine engine (`hw_tick` / `hw-planner`), the dispatcher,
Messenger, Gmail, Gemini Live voice calls, the Android apps and user management work as before.
There is still **one** job queue (`notification_jobs`) and no second scheduler.

## Parts

| Part | Where | What it does |
| --- | --- | --- |
| Central Intelligence Engine | `supabase/functions/central-engine`, `_shared/centralBrain.ts`, `_shared/centralCore.js`, SQL `ce_engine_tick`, `ce_facts` | Every minute (pg_cron `central-engine`): releases jobs stuck in `processing` > 5 min (jobs with no attempts left are failed instead of looping), moves failed jobs to dead letters, detects duplicate deliveries and stopped timers, opens/resolves incidents, probes Gemini (every minute) and FCM/Gmail OAuth (every 5 min, no message sent), reads host CPU/memory/disk when the project metrics endpoint answers. Answers admin questions from live facts + knowledge base with the Gemini text model, or a rule-based answer from the same facts when the model is unreachable. |
| Watchdog | SQL `ce_watchdog` (pg_cron `ce-watchdog`) | Critical incident when the engine itself stops; auto-resolves when it is back. |
| Gemini Live agent (admin mode) | `voice-call` + `_shared/voiceCore.js` | `/call/ai/new?admin=1` from the Intelligence Center. The server checks `is_admin` for the signed-in web session on start, reconnect and **every** admin tool call. Tools: `brain_status`, `report_to_brain`, `propose_admin_action`. All existing user tools and reminder calls are unchanged. |
| Dual AI bridge | `ce_bridge_messages` | Every exchange (admin ↔ engine, Gemini ↔ engine, engine → Gemini alerts) with timestamp, source, destination, kind, status, latency, error, correlation id. Payloads are scrubbed (no keys, tokens, emails). |
| Knowledge base / context memory | `ce_knowledge_docs`, `ce_engine_state`, `ce_decisions` | Editable by admins; both AIs read it on the server. Decisions and answers are audited. |
| Delivery & scheduling policy | `platform_settings.delivery_policy`, `ce_policy*`, `ce_policy_gate`, `hw_voice_policy_allows` | Per-user day/week/month limits per channel, Gmail global daily limit (same `email_limits` the dispatcher already used), retry interval/backoff/max attempts, quiet hours (skip/defer) with urgent kinds, routine item maximums enforced by a trigger. Asia/Dhaka planning, UTC storage. |
| Actions | `ce_actions`, `ce_action_decide` | AIs only **propose**; an admin approves or rejects; execution is audited. |
| Live Neural Network | `ce_traces`, `ce_network_snapshot`, `ce_edge_detail`, `IntelligenceCenter.jsx` | Real timings from the dispatcher (claim + each provider call, queue wait), scheduler enqueue, engine tick (network vs database time), probes, voice sessions, bridge calls and the admin page's own round trip. Links with no measurement are grey and say NOT AVAILABLE. |

## Admin panel

Admin → **Intelligence Center** (`/namaz/admin/intelligence`): Overview & production checks · Ask & voice ·
Live network · AI bridge · Scheduling policy · Recovery & approvals · Knowledge.

## Migration

`supabase/migrations/20261222000100_central_intelligence_engine.sql` — additive and idempotent (applied twice in CI).
Adds 8 `ce_*` tables with RLS (admin read only; service role writes), functions, grants, two cron jobs.

## Environment (Edge Function secrets)

Already present: `GEMINI_API_KEY`, `FCM_SERVICE_ACCOUNT_JSON`, Gmail OAuth secrets, cron secret in Vault.
Optional: `GEMINI_BRAIN_MODEL` (default `gemini-2.5-flash`).
Host CPU/memory/disk need the project's Prometheus endpoint, which accepts the legacy `service_role` JWT;
with a new-style `sb_secret_` key they show NOT AVAILABLE.

## Deploy

1. Merge the PR → `deploy-supabase-functions` deploys `central-engine` (with `--no-verify-jwt`; it checks the cron secret or the admin JWT itself) and the updated functions.
2. Apply the migration (the existing setup workflow, or `supabase db push`).
3. Check: Admin → Intelligence Center → Overview → “Run engine now”, then the production checks.
