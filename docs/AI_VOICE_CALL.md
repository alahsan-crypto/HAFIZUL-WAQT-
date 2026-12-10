# HAFIZUL WAQT task calls and reminders

Branch: `feat/bengali-routine-voice-followups`. This change extends the existing routine planner, notification queue, prayer-call path, and Messenger.

## Call stages and behavior

For a task with voice calls enabled, the existing planner creates four call records connected to the task occurrence:

| Stage | Scheduled time | Purpose |
| --- | --- | --- |
| 0 | 5 minutes before start | First reminder |
| 1 | 2 minutes before start | Last pre-task reminder |
| 2 | 5 minutes after start | First missed-attendance follow-up |
| 3 | 20 minutes after start | Firmer, respectful follow-up |

The calls use `hw_plan()`, `notification_jobs`, the existing dispatcher, and Android's existing exact-alarm sync. The call ring handler validates the task, occurrence, current activity version, user preferences, quiet hours, and daily call cap again at ring time. Attendance, skip, snooze, reschedule, task edits, deletion, pausing, or disabling calls cancels the remaining stages and their pending jobs. Timezone changes reapply quiet hours immediately. Prayer calls retain their separate 15-minute schedule and routing. Assistant support calls are also kept on their existing path.

Calls are optional per task and can be disabled globally in Routine settings. Users can also enable sleep-time do-not-disturb and set a daily task-call cap from 1 to 10. If a call is blocked or unavailable, ordinary task notifications continue. The app ends each Live call at 120 seconds, and the server blocks reconnection after that deadline. Gemini Live audio connects directly from the client, so a server cannot forcibly close an already-open session if the client process is suspended.

The Bengali voice prompt uses the server-provided task, timing, remaining tasks, and recent check-in history. The user can confirm they started, request a short snooze, reschedule, or skip after confirmation. Skip takes precedence over conflicting reschedule or snooze outcomes.

## Architecture and data protection

`hw_voice_calls` stores each stage. Follow-up records carry the root call ID and stage number. A partial unique index prevents duplicate active child stages. Call jobs retain the existing idempotency keys and dispatcher.

Gemini Live API is used for two-way native audio. The `voice-call` Edge Function builds context from database records and issues a short-lived Live token. The Gemini API key stays in Supabase Edge Function secrets. No Gemini key is included in app code or this repository.

New SQL helper functions are not directly executable by anonymous or signed-in API roles. The existing server-only ring and finish RPC boundaries remain in place. The call history remains subject to the existing per-user RLS policies.

## Android and messages

The existing Android Trusted Web Activity includes call-style notifications, a full-screen incoming-call activity, a foreground microphone service, exact-alarm scheduling, reboot resync, and Bengali setup copy. The setup screen now explains microphone and notification permissions before asking, uses stage-neutral alarm wording, and includes Xiaomi, OPPO/realme, Vivo, and Samsung battery settings guidance.

The prayer menu already contains today's times, prayer and jamaat calendars, mosque selection, attendance, reports, and prayer reminders. Its navigation and established prayer-call schedule were left unchanged.

Official HAFIZUL WAQT reminder messages continue through the existing Messenger delivery path. Tapping a message can open the app's chat when its notification payload contains the chat URL. The native FCM text notification currently has no inline-reply action; users can reply in the existing in-app chat. FCM delivery also depends on project-specific Firebase configuration. Without that configuration, the server dispatcher, Web Push, and Android exact-alarm path remain the available transports.

## Deployment and permissions

Apply `supabase/migrations/20261219000100_task_call_followups_and_preferences.sql` after the existing routine and voice-call migrations, or run the repository's Setup backend workflow. Deploy the updated `voice-call` Edge Function and notification dispatcher after the migration.

Set `GEMINI_API_KEY` as a Supabase Edge Function secret. The optional `GEMINI_LIVE_MODEL` and `GEMINI_SUMMARY_MODEL` values can override model defaults. A Firebase `google-services.json` and matching project configuration are only needed for Android FCM transport; they are not Gemini credentials and are not required to keep the Gemini key server-side.

On Android, users need notification permission, microphone permission to speak during calls, exact-alarm access, and full-screen notification access for lock-screen call UI. The app declares the related Android permissions and restores alarms after reboot or app update. Battery restrictions may still delay delivery on some devices.

## Validation and remaining tests

The focused call-quality test passes. The complete Vitest suite passes: 303 tests across 24 files. ESLint reports zero errors and 15 warnings, mostly existing Fast Refresh warnings. The Vite production build succeeds; it reports the repository's old Browserslist data and a large existing main chunk.

The SQL suite could not be run in this sandbox because `psql` is unavailable. SQL coverage has been added for stage timing, idempotent planning, DND, timezone changes, daily caps, cancellation on attendance and deletion, skip precedence, and rescheduling. Apply the migration twice and run `npm run test:db` against a local PostgreSQL instance before production rollout.

The Android Gradle wrapper is at `android/gradlew`. The Android SDK is not installed in this environment, so APK compilation and lint remain unverified here. Real-device tests are still needed for lock-screen behavior, exact alarms, permission prompts, reboot recovery, microphone audio, and vendor battery restrictions. Calls also depend on network access and the phone not being force-stopped or powered off.
