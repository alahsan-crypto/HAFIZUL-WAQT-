package org.alahsan.hafizulwaqt;

import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.RemoteMessage;

import org.alahsan.hafizulwaqt.call.CallApi;
import org.alahsan.hafizulwaqt.call.CallStore;
import org.alahsan.hafizulwaqt.call.IncomingCall;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Map;

/** Native FCM transport. Data messages are handled here even when the TWA is closed. */
public final class HwFirebaseMessagingService extends FirebaseMessagingService {
    @Override public void onNewToken(@NonNull String token) {
        uploadToken(this, token);
    }

    /** Called after link_claim and on application startup; safe before Firebase is configured. */
    public static void registerToken(android.content.Context context) {
        if (!CallStore.linked(context) || BuildConfig.FIREBASE_PROJECT_ID.isEmpty()) return;
        new Thread(() -> {
            try {
                FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                    if (!task.isSuccessful() || task.getResult() == null) return;
                    String token = task.getResult();
                    if (token.trim().isEmpty()) return;
                    new Thread(() -> {
                        try {
                            JSONObject args = CallApi.deviceInfo().put("fcm_token", token).put("push_provider", "fcm");
                            CallApi.post(context, "device_update", args);
                        } catch (JSONException ignored) { }
                    }).start();
                });
            } catch (IllegalStateException ignored) { /* google-services.json not installed yet */ }
        }).start();
    }

    private static void uploadToken(android.content.Context context, String token) {
        if (!CallStore.linked(context) || token.trim().isEmpty()) return;
        new Thread(() -> {
            try {
                JSONObject args = CallApi.deviceInfo().put("fcm_token", token).put("push_provider", "fcm");
                CallApi.post(context, "device_update", args);
            } catch (JSONException ignored) { }
        }).start();
    }

    @Override public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> d = message.getData();
        if (d == null || d.isEmpty()) return;
        String module = value(d, "module");
        // Only HAFIZUL WAQT's own AI voice calls use the native AI call screen. A person-to-person Messenger call
        // (module "call") used to be rung here as an AI call with the HAFIZUL WAQT caller identity and could not be
        // answered; it now shows a call notification that opens the call in the portal's Messenger.
        if ("aicall".equals(module)) {
            String id = value(d, "ai_call_id", value(d, "call_id"));
            if (!id.isEmpty()) IncomingCall.ring(this, id, value(d, "title"));
            return;
        }
        if ("call".equals(module) || "chat_call".equals(value(d, "kind"))) {
            showMessage(d, true);
            return;
        }
        showMessage(d, false);
    }

    private void showMessage(Map<String, String> d, boolean call) {
        HwChannels.ensure(this);
        String category = value(d, "category");
        String channel = call || "calls".equals(category) ? HwChannels.CALLS : "messages".equals(category) ? HwChannels.MESSAGES : HwChannels.SYSTEM;
        String tag = value(d, "tag");
        int id = tag.isEmpty() ? (int) System.currentTimeMillis() : tag.hashCode();
        String url = value(d, "url", "/namaz");
        if (!url.startsWith("/")) url = "/" + url;
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("https://" + BuildConfig.TWA_HOST + url));
        open.setPackage(getPackageName());
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(value(d, "title", "HAFIZUL WAQT"))
                .setContentText(value(d, "body"))
                .setContentIntent(tap).setAutoCancel(true).setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH).setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        if (call) {
            b.setCategory(NotificationCompat.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setTimeoutAfter(45000)
                    .setFullScreenIntent(tap, true);
        }
        try { NotificationManagerCompat.from(this).notify(id, b.build()); } catch (SecurityException ignored) { }
    }

    private static String value(Map<String, String> d, String key) { return value(d, key, ""); }
    private static String value(Map<String, String> d, String key, String fallback) {
        String v = d.get(key); return v == null || v.isEmpty() ? fallback : v;
    }
}
