package bd.org.alahsan.message;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Map;

/**
 * Native FCM transport for AL AHSAN MESSAGE (works while the app is closed: data messages wake this service). The dispatcher sends data-only messages:
 *   module "call"  -> incoming Messenger call (CallStyle notification with Answer / Decline, full screen)
 *   anything else  -> chat or official notification that opens the conversation in the app
 */
public final class MsgFirebaseService extends FirebaseMessagingService {

    @Override public void onNewToken(@NonNull String token) { upload(this, token); }

    /** After linking and at every app start; a no-op until the phone is linked and Firebase is configured. */
    public static void registerToken(Context context) {
        if (!MsgApi.linked(context) || !BuildConfig.HAS_FIREBASE) return;
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (task.isSuccessful() && task.getResult() != null) upload(context, task.getResult());
            });
        } catch (IllegalStateException ignored) { /* Firebase not initialised */ }
    }

    private static void upload(Context context, String token) {
        if (!MsgApi.linked(context) || token == null || token.trim().isEmpty()) return;
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                MsgApi.post(app, "device_update", MsgApi.deviceInfo().put("fcm_token", token).put("push_provider", "fcm"));
            } catch (JSONException ignored) { }
        }).start();
    }

    @Override public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> d = message.getData();
        if (d == null || d.isEmpty()) return;
        MsgChannels.ensure(this);
        if ("call".equals(v(d, "module")) || "chat_call".equals(v(d, "kind"))) {
            String id = v(d, "call_id");
            if (!id.isEmpty()) CallNotify.ring(this, id, v(d, "title"), v(d, "body"), v(d, "url"), "video".equals(v(d, "call_kind")), v(d, "sound"));
            return;
        }
        show(this, d);
    }

    static Intent openIntent(Context c, String path) {
        String url = path == null || path.isEmpty() ? "/messages" : path;
        if (url.startsWith("http")) {
            Uri u = Uri.parse(url);
            url = (u.getPath() == null ? "/messages" : u.getPath()) + (u.getQuery() == null ? "" : "?" + u.getQuery());
        }
        if (!url.startsWith("/")) url = "/" + url;
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("https://" + BuildConfig.WEB_HOST + url));
        open.setPackage(c.getPackageName());
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return open;
    }

    private static void show(Context c, Map<String, String> d) {
        String category = v(d, "category");
        boolean chat = "messages".equals(category);
        // Sound chosen in the admin panel (Admin > App sounds), sent by the dispatcher as "sound".
        String channel = MsgChannels.forSound(c, chat ? "messages" : "system", v(d, "sound"));
        String tag = v(d, "tag");
        int id = tag.isEmpty() ? (int) System.currentTimeMillis() : tag.hashCode();
        PendingIntent tap = PendingIntent.getActivity(c, id, openIntent(c, v(d, "url")), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String title = v(d, "title");
        if (title.isEmpty()) title = "AL AHSAN MESSAGE";
        String sender = v(d, "sender");
        if (!sender.isEmpty() && !title.startsWith(sender)) title = sender + " · " + title;
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(0xFF2A7BE4)
                .setContentTitle(title)
                .setContentText(v(d, "body"))
                .setStyle(new NotificationCompat.BigTextStyle().bigText(v(d, "body")))
                .setContentIntent(tap).setAutoCancel(true)
                .setCategory(chat ? NotificationCompat.CATEGORY_MESSAGE : NotificationCompat.CATEGORY_REMINDER)
                .setPriority(chat ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setSilent("true".equals(v(d, "silent")));
        try { NotificationManagerCompat.from(c).notify(tag.isEmpty() ? null : tag, id, b.build()); } catch (SecurityException ignored) { }
    }

    static String v(Map<String, String> d, String k) { String s = d.get(k); return s == null ? "" : s; }
}
