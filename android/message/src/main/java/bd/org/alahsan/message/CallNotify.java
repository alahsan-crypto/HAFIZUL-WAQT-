package bd.org.alahsan.message;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;

/**
 * Incoming Messenger call: CallStyle notification (Answer / Decline) that also opens full screen over the lock
 * screen where Android allows it. Answer opens /messages/call/<id> in the app (WebRTC runs in the signed-in
 * site); Decline tells the server without opening the app. Rings for 45 s (the server's ring window).
 */
public final class CallNotify {
    static final long RING_MS = 45000;
    private CallNotify() {}

    static int notifId(String id) { return 0x4D534700 ^ id.hashCode(); }

    public static void ring(Context ctx, String callId, String title, String body, String url, boolean video, String sound) {
        Context c = ctx.getApplicationContext();
        MsgChannels.ensure(c);
        int nid = notifId(callId);
        String path = url == null || url.isEmpty() ? "/messages/call/" + callId : url;
        PendingIntent answer = PendingIntent.getActivity(c, nid, MsgFirebaseService.openIntent(c, path),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent decline = PendingIntent.getBroadcast(c, nid + 1,
                new Intent(c, CallActionReceiver.class).setAction(CallActionReceiver.DECLINE).putExtra("call_id", callId),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String who = title == null || title.isEmpty() ? "AL AHSAN MESSAGE" : title;
        Person caller = new Person.Builder().setName(who).setImportant(true).build();
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, MsgChannels.forSound(c, "calls", sound))
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(0xFF2A7BE4)
                .setContentTitle(who)
                .setContentText(body == null || body.isEmpty() ? c.getString(video ? R.string.incomingVideo : R.string.incomingAudio) : body)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(true)
                .setTimeoutAfter(RING_MS)
                .setContentIntent(answer)
                .setFullScreenIntent(answer, true)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer).setIsVideo(video));
        android.app.Notification n = b.build();
        // Keep ringing (sound + vibration repeat) until the call is answered, declined or times out.
        n.flags |= android.app.Notification.FLAG_INSISTENT;
        try { NotificationManagerCompat.from(c).notify(nid, n); } catch (SecurityException ignored) { }
    }

    public static void cancel(Context c, String callId) {
        NotificationManagerCompat.from(c).cancel(notifId(callId));
    }
}
