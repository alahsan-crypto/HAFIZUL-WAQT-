# AL AHSAN MESSAGE — independent Messenger app, push repair and Operations Center

This change keeps HAFIZUL WAQT (portal, prayer, routine, AI calls, login, database, Vercel/Supabase deployment)
as it is and adds:

1. **AL AHSAN MESSAGE** — a separately installable Android app (`android/message`, package `bd.org.alahsan.message`).
2. **Push reliability fixes** — Web Push subscription renewal, FCM retries and dead-token clean-up, per-app routing.
3. **Operations Center** — live admin monitoring with incidents, built only from measured data.
4. **Task-call fixes** found in the PR #16 review (late-created tasks, quiet hours, per-kind call length).

## 1. AL AHSAN MESSAGE app

| | HAFIZUL WAQT | AL AHSAN MESSAGE |
|---|---|---|
| Package | `org.alahsan.hafizulwaqt` (unchanged) | `bd.org.alahsan.message` |
| Opens | `/namaz` (whole portal) | `/messages` |
| Login | HAFIZUL WAQT account | the same account, no second registration |
| Native notifications | prayer, routine, official, AI calls | chats, person-to-person calls (Answer / Decline) |
| Release workflow | `Android APK` (tags `v*`) | `AL AHSAN MESSAGE APK` (tags `message-v*`) |
| Logo | the uploaded logo (`public/namaz-icon-512.png`) | the same file |

How it works:

- It is a Trusted Web Activity around the live site. Because the site, its cookies and Supabase session are
  the same, a user signed in to HAFIZUL WAQT is the same user in Messenger; logging out ends both.
- Only `/messages` links verify for the Messenger app; HAFIZUL WAQT still owns the rest of the portal.
- It does not register for the site's delegated Web Push (HAFIZUL WAQT already does); its notifications
  arrive through FCM, so they show even when the app is closed.
- Link the phone once: Messenger → Settings → **AL AHSAN MESSAGE** → *Link this phone*. This creates a one-time
  code (`voice-call` action `link_code` with `app: "al_ahsan_message"`) and opens
  `alahsanmessage://link-device?code=…`. The app receives its own device secret, which only allows it to report
  its FCM token and decline its own user's calls (`chat_call_decline`). It cannot read messages or start AI calls.
- Linked phones are listed and removable in the same section (`my_linked_devices`, `my_linked_device_revoke`).

### Notification routing (`supabase/functions/_shared/deviceRouting.js`)

- Chats and person-to-person calls → AL AHSAN MESSAGE if linked, otherwise HAFIZUL WAQT (old behaviour).
- Prayer, routine and official notifications → HAFIZUL WAQT if linked, otherwise AL AHSAN MESSAGE.
- When the Messenger app received a chat natively, Android browser subscriptions are skipped for that job
  (the phone would otherwise ring twice). Desktop browsers still get it.
- AI voice calls only ring HAFIZUL WAQT phones.

Bug fixed in the HAFIZUL WAQT app: a person-to-person Messenger call (`module: "call"`) was rung on the native
**AI call** screen with the HAFIZUL WAQT caller identity and could not be answered. It now shows a call
notification that opens the call in Messenger. AI calls (`module: "aicall"`) are unchanged.

## 2. Push fixes

- **Web Push renewal**: browsers rotate subscriptions; the service worker now handles `pushsubscriptionchange`,
  subscribes again and calls `push-receipt` with `action: "renew"`, proving ownership with the old endpoint and
  its `auth` secret. The portal also re-registers on every load when permission is granted and the user has not
  switched notifications off.
- **FCM**: tokens are sent in parallel with one retry for network errors, 429 and 5xx; tokens Firebase reports as
  unregistered/invalid are removed so later jobs do not keep failing. Payload errors do not remove tokens.

## 3. Operations Center (Admin → অপারেশন সেন্টার)

- Data: `ops_monitor_snapshot(minutes)` (admin only) — scheduler heartbeat, queue backlog, delivery counts and
  latency, device receipts, active/inactive devices, Messenger outbox, call outcomes, probes. No message text,
  tokens or secrets. Values with no data show **N/A**, never an invented number.
- Probes: Edge Function `ops-health` (every minute by pg_cron, or *Run probes now*) measures the website, Auth,
  database, Storage and Edge Functions, and records which providers are configured (booleans only).
  The browser measures Realtime round-trip itself.
- Incidents: `ops_evaluate_alerts` opens/auto-resolves incidents (scheduler stale, backlog, push failures,
  chat with no device, outbox backlog, call failures, probe failures); admins acknowledge or resolve.
- Score: 70 % success rate + 20 % speed + 10 % no open incidents, only when at least 3 samples exist
  (`src/namaz/admin/opsHealth.js`).

## 4. Task-call fixes

- `20261220000100_task_call_catchup_and_dnd.sql`: a task created a few minutes before its start still gets the
  remaining stages (T−2, T+5, T+20); quiet hours drop only the disallowed stages.
- `voice-call`: call length per kind — `VOICE_MAX_SECONDS_TASK` for task calls, `VOICE_MAX_SECONDS` for prayer,
  assistant and support calls (60–900 s, default 120 s). Before this, the 2-minute task cap applied to every call.

## External setup (cannot be done from the repository)

1. **Firebase**: in project `hafizul-waqt-c78a6` add an Android app `bd.org.alahsan.message`, download its
   `google-services.json` and save it as the GitHub secret `FIREBASE_MESSAGE_GOOGLE_SERVICES_JSON`.
   Without it the APK builds but receives no native notifications (the workflow warns).
2. **Signing key**: create a new keystore for the Messenger app and save `ANDROID_MESSAGE_KEYSTORE_BASE64`,
   `ANDROID_MESSAGE_KEYSTORE_PASSWORD`, `ANDROID_MESSAGE_KEY_ALIAS`. Keep it forever (updates need the same key).
3. **Vercel**: set `ANDROID_MESSAGE_CERT_SHA256` to the fingerprint printed by the workflow, then redeploy.
4. **Supabase**: merging runs the migrations and deploys `ops-health` through the existing workflows. The cron
   job uses the existing Vault secrets `namaz_project_url` and `namaz_cron_secret`.
5. Optional: `VOICE_MAX_SECONDS_TASK`, `VOICE_MAX_SECONDS` Edge secrets.

## Verified and not verified

Verified in this branch: Vitest suite, ESLint (0 errors), Vite build, `deno check` of every Edge Function, all
database suites in default and strict-grant modes on scratch PostgreSQL (migrations applied twice).

Not verified here: Android Gradle compile (no Android SDK in the sandbox — the PR's GitHub workflow builds both
APKs), real-device notifications and calls, production migration, FCM delivery with real credentials.
