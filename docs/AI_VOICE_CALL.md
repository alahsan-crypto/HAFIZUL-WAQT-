# HAFIZUL WAQT — Reminder Messenger messages + AI interactive voice call

Branch: `feature/ai-voice-call-messenger`. Upgrade of the existing system; nothing was replaced.

* **All reminders → a message from the official system account HAFIZUL WAQT (09000000000)** in the user's Messenger.
* **Only reminders with "AI interactive voice call" ON → a real two-way AI voice call exactly one minute before the task.**

09000000000 is a virtual internal Messenger ID, not a phone number. Android shows it only inside the app's own call screens. Core-Telecom uses it under the app's own `hafizulwaqt:` URI scheme, so it can't be dialled.

---

## 1. Repository audit (what already existed)

| Area | Existing implementation (reused) |
| --- | --- |
| Front end | Vite + React portal (`src/`), routes in `src/Router/Router.jsx`, routine module `src/waqt`, Messenger `src/messages`, prayer portal `src/namaz` |
| Auth / accounts | Supabase Auth (email, Google, GitHub), `profiles`; unchanged |
| Reminder engine | `hw_activities` → occurrences → planner `hw_plan()` → `notification_jobs` (migration `20261210000100_hafizul_waqt_routine_engine.sql`) |
| Scheduler | Single pg_cron every minute → `notification-dispatcher` Edge Function → `supabase/functions/_shared/delivery.ts` |
| Five daily prayers | `namaz_*` tables, prayer jobs in the same dispatcher, adhan audio, PWA push; unchanged |
| System account | `chat_*` Messenger with official account 09000000000 (`20261213000100_al_ahsan_messenger.sql`, `20261215000100_official_messenger_delivery.sql`), `chat_system_flush` cron, bell inbox mirror |
| Notifications | Web Push (`public/namaz-sw.js`), Gmail, in-app inbox, Android TWA notification delegation with per-category sound channels |
| Responses | `activity-action` Edge Function + `hw_respond` RPC (started / done / snooze) |
| Android | Trusted Web Activity (`android/`), CI APK build `.github/workflows/android-apk.yml` |
| Messenger calls | WebRTC person-to-person calls (`src/messages/calls`); unchanged and kept separate from AI calls |

## 2. Architecture compatibility

* **No second scheduler.** The existing `hw_plan()` planner was extended. For a reminder with the voice call on, it plans one extra `hw_call` job in the existing `notification_jobs` at *start − 1 minute* and one `hw_voice_calls` row. The existing dispatcher delivers it.
* **No duplicate system account or Messenger tables.** Reminder messages use the existing official-delivery path (`in_app` → inbox → `chat_mirror_inbox` → official chat).
* **Duplicate prevention:**
  * Unique `(occurrence_id)` per call row.
  * `hw_voice_ring` is a state lock (scheduled → ringing once). The dispatcher and the phone's alarm can both ask, but it rings only once.
  * The existing idempotency keys on jobs and the inbox.
* **TWA kept, native module added.** Moving the whole app to Capacitor would replace the shell that users already have installed. Instead, the native call module was added to the same Android app (same package and signature, so it updates in place). The portal still runs in the TWA.
* **AI provider:** Gemini Live API (native audio, Bengali and English), via **ephemeral tokens**:
  * The `voice-call` Edge Function mints a short-lived, single-use token for one call, with the model, instructions and tool locked on the server.
  * The API key never leaves Supabase secrets.

## 3. Components

### Reused
`hw_plan`, `notification_jobs`, `notification-dispatcher`, `delivery.ts`, `notifyCore.js`/`waqtCore.js`, `chat_system_flush` cron, official Messenger account, `hw_respond`, `namaz-sw.js`, Web Push subscriptions, `ActivityForm`, Routine Settings page, TWA Android project + CI.

### New
| File | Purpose |
| --- | --- |
| `supabase/migrations/20261216000100_ai_voice_call_reminders.sql` | `hw_activities.messenger_enabled` (default ON) and `voice_call` (default OFF). Tables `hw_voice_calls`, `hw_call_devices`, `hw_call_link_codes` with RLS. Planner and guard changes. RPCs `hw_voice_ring/answer/decline/finish/fail/expire/upcoming`, `hw_call_device_revoke`. Expiry in the existing flush cron |
| `supabase/functions/voice-call/index.ts` | Call API for the portal (user JWT) and linked phones (device ID + hashed secret): link, upcoming, status, ring, answer (ephemeral AI token), decline, fail, finish (transcript, outcome, AI summary) |
| `supabase/functions/_shared/voiceCore.js` | Bengali-first voice-agent instructions, `finish_call` tool, input normalisation |
| `src/aicall/*` | Web call screen `/call/ai/:id`, incoming-call watcher (Realtime), Gemini Live browser client (mic 16 kHz → AI, 24 kHz playback, live transcript), settings card (link phone, call history) |
| `android/.../call/*` | Native calls (see §5) |
| `supabase/tests/voice_call_test.sql`, `src/aicall/__tests__/*` | Tests |

## 4. Data model and security

* `hw_voice_calls` stores, per occurrence:
  * status (`scheduled → ringing → answered → completed`, or `declined`, `missed`, `cancelled`, `failed`, `expired`)
  * `scheduled_at`, `ring_started_at`, `answered_at`, `ended_at` (UTC)
  * `ring_attempts`, `end_reason`, `transcript`, `summary`, `outcome`, caller name/ID, device
* **RLS:** users can **select** only their own calls and devices. All writes go through `security definer` RPCs granted only to `service_role`, called by Edge Functions. Users cannot create or alter system messages or call results.
* Phone credentials are stored as a SHA-256 hash. Link codes are one-time, valid 10 minutes, and stored hashed.
* Missed or declined calls leave a message from 09000000000 in the official chat. Editing or deleting a reminder, or switching the call off, cancels its pending call.

## 5. Native Android call flow

1. **Link the phone:** Routine settings → "Link this app". This opens `hafizulwaqt://link-device?code=…` → `CallSetupActivity` claims a device credential and walks through permissions (notifications, microphone, exact alarms, full-screen intent, battery).
2. **Sync:** `CallSyncWorker` (WorkManager, every 15 minutes, after boot, after an update, and right after saving a reminder through `hafizulwaqt://sync-calls`) loads upcoming calls. It arms one `AlarmManager.setAlarmClock` per call, which still fires on time in Doze.
3. **At start − 1 minute:** `CallAlarmReceiver` → `ring`, then `IncomingCall`:
   * `NotificationCompat.CallStyle.forIncomingCall` (Answer / Decline) with a repeating ringtone
   * a full-screen `IncomingCallActivity` over the lock screen
   * Core-Telecom `CallsManager.addCall` (self-managed VoIP call)
4. **Answer:** `InCallActivity` → `VoiceCallService` (microphone foreground service, ongoing CallStyle notification) → `answer` → `GeminiLiveSession`:
   * OkHttp WebSocket
   * `AudioRecord` VOICE_COMMUNICATION with echo cancelling and noise suppression
   * `AudioTrack` playback
   * live transcript; Mute, Speaker and End buttons
5. **End:** the transcript and outcome are saved through `finish`, which also asks the AI for a short summary. The summary is shown on the phone and in Settings.
6. **Fallbacks:**
   * If the phone hasn't synced in the last 20 minutes or isn't linked, the dispatcher also sends a Web Push call ("Answer / Decline"), which opens the web call screen.
   * If the portal is open, a Realtime watcher opens the call screen immediately.

FCM was not used. It needs a Firebase project and `google-services.json`, which aren't in this repository. Exact alarms that mirror the server's schedule do the same job without new credentials. FCM can be added later as an extra wake-up path.

## 6. Deployment

1. **Supabase secret:** add `GEMINI_API_KEY` (a Google AI Studio key with Live API access) as an Edge Function secret. Optional: `GEMINI_LIVE_MODEL` (default `models/gemini-2.5-flash-native-audio-latest`) and `GEMINI_SUMMARY_MODEL` (default `gemini-2.5-flash`). Without the key, answering returns "AI voice is not configured yet" and the call is recorded as failed (the reminder messages still arrive).
2. **Migration:** run the **Setup backend** workflow (`setup-namaz-backend.yml`), which applies `supabase/migrations/*.sql`, or apply `20261216000100_ai_voice_call_reminders.sql` manually.
3. **Functions:** merging to `main` runs `deploy-supabase-functions.yml`, which includes `voice-call` (deployed with `--no-verify-jwt`; the function checks the user JWT or device secret itself). The dispatcher redeploys with the `hw_call` support.
4. **Vercel** redeploys the portal from `main`.
5. **APK:**
   * The `Android APK` workflow now also runs for pull requests and attaches the APK as an artifact.
   * Signing secrets (`ANDROID_KEYSTORE_*`) make it install as an update over the existing app.
   * Publishing a release still uses the manual workflow run.
6. **On each phone:** install or update the app → Routine settings → "Link this app" → allow the permissions.

## 7. Test report

### Done in this environment (all passing)
| Check | Result |
| --- | --- |
| DB suite `supabase/tests/run_db_tests.sh` (all migrations applied twice, default and strict grants, PostgreSQL 17) | exit 0, 160 PASS, including new `voice_call_test.sql` |
| `voice_call_test.sql` covers | Messenger default ON; call OFF → no call; call ON → one `hw_call` job at start − 1 minute; idempotent re-plan; reschedule/disable/delete cancels; RLS (own rows only, no direct writes); ring once; answer/finish/decline/missed/expiry; device revoke |
| Vitest | 274/274 (21 files), including AI audio/transcript and voice-agent setup tests |
| ESLint | 0 errors |
| Vite production build | OK |
| `deno check` on every Edge Function | OK |
| Android `lintDebug` | 0 errors (API-level problems fixed for Android 6+) |
| Android `assembleDebug` / `assembleRelease` | OK; merged manifest contains the call activities, the service, Core-Telecom and the permissions |

### Not yet done (needs a real phone and the AI key)
**Real-device testing has not been done yet.** This sandbox has no Android device or emulator (no KVM), and no `GEMINI_API_KEY` was configured, so the following still need testing on a phone:

- Call while the app is open, in the background, and with the screen locked
- After the app process is killed
- Answer, Decline, End; microphone and speaker
- A live Bengali conversation
- Delivery on different Android versions

The checklist from the request is the acceptance list for that test.

## 8. Status

| Feature | Status |
| --- | --- |
| Every reminder → message from 09000000000 (per-reminder switch, default ON) | Implemented and DB-tested |
| Per-reminder AI voice call switch (default OFF) in create/edit | Implemented |
| Call scheduled one minute before, using the existing scheduler, without duplicates | Implemented and DB-tested |
| Server: ring/answer/decline/missed/expired/failed, transcript, summary, RLS | Implemented and DB-tested |
| Web/PWA call screen with real two-way AI audio | Implemented; not tested live (needs the key) |
| Native Android: alarms, CallStyle, full-screen, Core-Telecom, mic service, Gemini Live | Implemented and compiles/lints; **real-device test pending** |
| FCM wake-up | Not done: needs a Firebase project (blocked on credentials) |
| Production deployment | Not done: waits for PR review/merge and the `GEMINI_API_KEY` secret |

### Known limitations (Android / browser)
* No call is guaranteed when:
  * the phone is off or offline
  * the app was force-stopped (Android cancels its alarms until the app is opened again)
  * notifications, the microphone or exact alarms are blocked
  * aggressive vendor battery savers apply (some Xiaomi/Oppo/Vivo/Huawei models: allow "autostart" / no battery restriction)
* Android 14+ allows full-screen incoming calls only after the user grants "full-screen notifications"; otherwise it's a heads-up call notification.
* In a browser or PWA without the native app, the call can only ring while the portal is open or as a push notification; the web can't ring like a native phone call.
* A call lasts until the user hangs up, at most 15 minutes (`MAX_CALL_SECONDS = 900`). The AI saving the outcome (`finish_call`) does not end the call; only `finish_call` with `end_call: true` (the user said goodbye) does.


## Call quality update (call length, speed, listening, notifications)

Root causes found in the code and the live data, and what changed:

| Problem | Cause | Fix |
| --- | --- | --- |
| Call cut after ~1 minute | A live call closed after 52 s with `CONTENT_TYPE_AUDIO is not supported for this model configuration` (the Gemini connection dropped), and nothing reconnected; the 60 s timer is only the unanswered-ring window. Answered calls were also capped at 5 min, the server's `goAway` (connection renewal ~every 10 min) hung up, and the client hung up 8 s after `finish_call`. | Cap 15 min; session resumption + context-window compression; automatic reconnect (resume with handle, else fresh token via `reconnect`, which tells the AI not to greet again); `goAway` moves to a new connection; `finish_call` no longer hangs up unless `end_call` is true. Opening text is sent as `realtimeInput.text`; mic audio pauses while a tool response is sent. Default model `gemini-4-live` (faster first audio, telephony VAD) with one automatic fallback to the previous model. |
| "Loading" / slow start after Answer | Answer → server token → WebSocket → setup → greeting happened only after Answer; the phone was never linked (no `hw_call_devices` rows), so calls opened the web page. | `prepare` action: while ringing, the app/web gets this call's token and opens the AI connection; Answer only marks the call answered (`have_session`) and the AI greets. A setup card links the phone in one tap. |
| Talks over / cuts off the user | Default VAD ended the user's turn on short pauses. | `END_SENSITIVITY_LOW`, 700 ms silence, barge-in (`START_OF_ACTIVITY_INTERRUPTS`); prompt rewritten for natural spoken Bengali, one question at a time, acknowledge what the user said. |
| Crackle / echo | Playback started with no jitter buffer; the web mic was resampled with a crude average; Android playback used a different audio session from the echo canceller. | 100–120 ms jitter buffer; web captures at 16 kHz natively; Android `AudioTrack` shares the mic's audio session (AEC + NS + AGC), earpiece by default. |
| AI call web push not ringing like a call in the Android app | Its tag (`aicall:<id>`) had no `hw-calls:` prefix, so the app used the system channel. | Tag now `hw-calls:aicall:<id>` → ringtone channel. |
| Messages silent for some users | 2 of 3 users had push off / no consent. | Setup card asks once (explicit tap = consent); the phone's permission dialog follows. After linking, the Android app asks for microphone + notifications itself and opens "Alarms & reminders". |

Limits that remain: no FCM (calls rely on the exact alarm + periodic sync when the app process is gone); a force-stopped app, no internet, notifications/full-screen permission off or aggressive battery savers can still stop a call from ringing.
