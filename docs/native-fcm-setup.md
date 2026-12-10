# Native Android notification setup

The APK now contains a Firebase Messaging receiver, but production delivery is intentionally disabled until the project owner supplies Firebase configuration.

1. Create or select a Firebase project and add Android package `org.alahsan.hafizulwaqt`.
2. Download `google-services.json` and place it at `android/app/google-services.json` locally. For GitHub Actions, create repository secret **`FIREBASE_GOOGLE_SERVICES_JSON`** and paste the complete raw JSON content into it; the workflow validates the project and package before building.
3. Create a Firebase service account with permission to send Firebase Cloud Messaging messages. Store the complete JSON as the Supabase/GitHub secret `FCM_SERVICE_ACCOUNT_JSON`. Never put this JSON in GitHub source, the APK, or frontend code.
4. Apply migration `20261219000100_native_fcm_tokens.sql` and deploy the updated `voice-call` function plus notification dispatcher. The existing `Setup HAFIZUL WAQT backend` workflow performs the migration and stores `FCM_SERVICE_ACCOUNT_JSON` when that GitHub secret exists.
5. Add `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` to GitHub repository secrets. Run `Deploy Supabase functions` after pushing to `main` or from Actions → Run workflow.
6. Link the APK from the portal. The one-time link secret authenticates the device; the APK then registers its rotating FCM token against that linked device.

## VAPID key note

The supplied VAPID public key is not sufficient by itself to configure Web Push: the matching VAPID private key is required by the server. Do not replace an existing VAPID pair with a public key from another pair. If the current Supabase secret set already contains the matching private key, leave the pair unchanged; otherwise generate a new matching pair and store both keys.

The existing Web Push path remains enabled as a fallback. Android notification permission, battery optimization, network access, and force-stop can still prevent native delivery and must be handled in the APK's setup screen.
