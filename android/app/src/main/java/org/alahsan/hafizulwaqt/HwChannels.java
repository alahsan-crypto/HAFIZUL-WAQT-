package org.alahsan.hafizulwaqt;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

/**
 * HAFIZUL WAQT notification channels. Each kind of message has its own Android channel with its
 * own sound, so the user can change (or silence) each one separately in Android settings:
 *   prayer · routine · official (HAFIZUL WAQT system account) · alert · personal messages · calls
 * The web portal marks every push with "hw-<category>:" in front of its notification tag
 * (and "hw-<category>-s:" when the user switched that sound off in the portal).
 * Channel sounds are fixed by Android once a channel exists; the user changes them in settings.
 */
public final class HwChannels {
    public static final String PRAYER = "hw_prayer";
    public static final String ROUTINE = "hw_routine";
    public static final String SYSTEM = "hw_system";
    public static final String ALERT = "hw_alert";
    public static final String MESSAGES = "hw_messages";
    public static final String CALLS = "hw_calls";
    public static final String SILENT = "hw_silent";

    /** Order shown in the app's "Notification sounds" screen. */
    public static final String[] ALL = {PRAYER, ROUTINE, SYSTEM, MESSAGES, CALLS, ALERT, SILENT};

    private HwChannels() {}

    public static String name(Context c, String id) {
        switch (id) {
            case PRAYER: return c.getString(R.string.channelPrayer);
            case ROUTINE: return c.getString(R.string.channelRoutine);
            case SYSTEM: return c.getString(R.string.channelSystem);
            case ALERT: return c.getString(R.string.channelAlert);
            case MESSAGES: return c.getString(R.string.channelMessages);
            case CALLS: return c.getString(R.string.channelCalls);
            default: return c.getString(R.string.channelSilent);
        }
    }

    static int soundRes(String id) {
        switch (id) {
            case PRAYER: return R.raw.hw_prayer;
            case ROUTINE: return R.raw.hw_routine;
            case SYSTEM: return R.raw.hw_official;
            case ALERT: return R.raw.hw_alert;
            case MESSAGES: return R.raw.hw_message;
            default: return 0;
        }
    }

    /** Sound for a channel (null = silent). Calls use the phone's ringtone. */
    public static Uri soundUri(Context c, String id) {
        if (SILENT.equals(id)) return null;
        if (CALLS.equals(id)) return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        int res = soundRes(id);
        if (res == 0) return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        return Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + c.getPackageName() + "/" + res);
    }

    /** Picks the channel from the notification tag ("...hw-prayer:..." / "...hw-routine-s:..."). */
    public static String channelFor(String platformTag) {
        String t = platformTag == null ? "" : platformTag;
        int i = t.indexOf("hw-");
        if (i < 0) return SYSTEM;
        int end = t.indexOf(':', i);
        if (end < 0) return SYSTEM;
        String cat = t.substring(i + 3, end);
        if (cat.endsWith("-s")) return SILENT;
        switch (cat) {
            case "prayer": return PRAYER;
            case "routine": return ROUTINE;
            case "alert": return ALERT;
            case "messages": return MESSAGES;
            case "calls": return CALLS;
            default: return SYSTEM;
        }
    }

    /** Creates the channels once (safe to call often; Android keeps the user's changes). */
    public static void ensure(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        for (String id : ALL) {
            if (nm.getNotificationChannel(id) != null) continue;
            int importance = SILENT.equals(id) ? NotificationManager.IMPORTANCE_DEFAULT : NotificationManager.IMPORTANCE_HIGH;
            NotificationChannel ch = new NotificationChannel(id, name(c, id), importance);
            Uri sound = soundUri(c, id);
            if (sound == null) {
                ch.setSound(null, null);
                ch.enableVibration(false);
            } else {
                int usage = CALLS.equals(id) ? AudioAttributes.USAGE_NOTIFICATION_RINGTONE
                        : (ALERT.equals(id) || PRAYER.equals(id)) ? AudioAttributes.USAGE_NOTIFICATION_EVENT
                        : AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT;
                ch.setSound(sound, new AudioAttributes.Builder()
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).setUsage(usage).build());
                ch.enableVibration(true);
            }
            ch.setShowBadge(!SILENT.equals(id));
            ch.setLockscreenVisibility(MESSAGES.equals(id) ? Notification.VISIBILITY_PRIVATE : Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
    }
}
