package org.alahsan.hafizulwaqt.call;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;

import org.alahsan.hafizulwaqt.R;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The native incoming AI call: CallStyle notification (Answer / Decline) with the HAFIZUL WAQT
 * caller identity, a full-screen call screen over the lock screen where Android allows it,
 * a looping ringtone, and the Core-Telecom registration. Rings for 60 seconds, then it is a
 * missed call (the server marks it missed and leaves a message in the official chat).
 */
public final class IncomingCall {
    public static final String CHANNEL = "hw_ai_call";
    static final int RING_MS = 60000;
    private IncomingCall() {}

    static int notifId(String id) { return 0x41430000 ^ id.hashCode(); }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "ভয়েস কল (HAFIZUL WAQT)", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("নামাজের ১৫ মিনিট আগে ও রিমাইন্ডারের ১ মিনিট আগে HAFIZUL WAQT-এর কল");
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[]{0, 900, 600, 900, 600, 900});
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ch.setBypassDnd(false);
        nm.createNotificationChannel(ch);
    }

    static Person caller() {
        return new Person.Builder().setName(CallStore.CALLER_NAME + " · " + CallStore.CALLER_ID).setImportant(true).build();
    }

    public static void ring(Context ctx, String id, String title) {
        Context c = ctx.getApplicationContext();
        ensureChannel(c);
        String t = title == null ? "" : title;
        PendingIntent full = PendingIntent.getActivity(c, notifId(id),
                new Intent(c, IncomingCallActivity.class).putExtra("call_id", id).putExtra("title", t)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent answer = PendingIntent.getActivity(c, notifId(id) + 1,
                new Intent(c, InCallActivity.class).putExtra("call_id", id).putExtra("title", t).putExtra("answer", true)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent decline = PendingIntent.getBroadcast(c, notifId(id) + 2,
                new Intent(c, CallActionReceiver.class).setAction(CallActionReceiver.DECLINE).putExtra("call_id", id),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(CallStore.CALLER_NAME + " · ভয়েস কল")
                .setContentText(t.isEmpty() ? "এক মিনিট পর আপনার কাজ শুরু" : "\"" + t + "\" এক মিনিট পর শুরু")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true).setAutoCancel(false)
                .setTimeoutAfter(RING_MS)
                .setFullScreenIntent(full, true)
                .setContentIntent(full)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller(), decline, answer));
        if (Build.VERSION.SDK_INT < 26) {
            b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)).setVibrate(new long[]{0, 900, 600, 900});
        }
        Notification n = b.build();
        n.flags |= Notification.FLAG_INSISTENT; // the ringtone repeats until answered / declined / timeout
        try {
            NotificationManagerCompat.from(c).notify(notifId(id), n);
        } catch (SecurityException e) {
            return; // notifications not allowed: nothing can ring (documented limitation)
        }
        HwTelecom.incoming(c, id, t);
        CallPrep.prepare(c, id); // get the AI ready while it rings
    }

    public static void stopRinging(Context c, String id) {
        NotificationManagerCompat.from(c).cancel(notifId(id));
    }

    /** Decline from the notification, the call screen or the system (headset / car). */
    public static void decline(Context ctx, String id) {
        Context c = ctx.getApplicationContext();
        stopRinging(c, id);
        CallPrep.cancel(id);
        HwTelecom.declined(id);
        IncomingCallActivity.closeFor(id);
        new Thread(() -> {
            try { CallApi.post(c, "decline", new JSONObject().put("call_id", id)); } catch (JSONException ignored) { }
        }).start();
    }

    /** Unanswered after 60 s: stop ringing here; the server's sweep records the missed call. */
    public static void missed(Context c, String id) {
        stopRinging(c, id);
        CallPrep.cancel(id);
        HwTelecom.missed(id);
    }

    /** Answered from a headset / car through Telecom. */
    static void answerFromSystem(Context c, String id) {
        if (VoiceCallService.activeId() != null) return;
        try {
            c.startActivity(new Intent(c, InCallActivity.class).putExtra("call_id", id).putExtra("answer", true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP));
        } catch (Exception ignored) { }
    }

    /** Telecom ended the call (e.g. a real phone call came in, or the user hung up from the car). */
    static void endedBySystem(Context c, String id) {
        stopRinging(c, id);
        if (id.equals(VoiceCallService.activeId())) VoiceCallService.hangup(c, "ended by the system");
    }
}
