package bd.org.alahsan.message;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

/** AL AHSAN MESSAGE's own Android notification channels (independent of HAFIZUL WAQT's). */
public final class MsgChannels {
    public static final String MESSAGES = "msg_messages";
    public static final String CALLS = "msg_calls";
    public static final String SYSTEM = "msg_system";
    private MsgChannels() {}

    /** Sounds bundled in res/raw that the admin panel can pick (platform_settings.app_sounds). */
    static final String[] SOUNDS = {"msg_chime", "msg_bell", "msg_soft", "msg_drop", "msg_pulse", "ring_classic", "ring_soft", "ring_bright"};

    static boolean known(String sound) {
        for (String s : SOUNDS) if (s.equals(sound)) return true;
        return false;
    }

    /**
     * Channel for a kind ("messages", "calls", "system") with the sound the admin chose. Android fixes a channel's
     * sound when it is created, so every sound has its own channel (msg_<kind>__<sound>); "default", "" or an
     * unknown name use the phone's default sound channel. "silent" uses a channel without sound.
     */
    public static String forSound(Context c, String kind, String sound) {
        String base = "calls".equals(kind) ? CALLS : "messages".equals(kind) ? MESSAGES : SYSTEM;
        boolean silent = "silent".equals(sound);
        if (Build.VERSION.SDK_INT < 26 || (!silent && !known(sound))) return base;
        String id = base + "__" + sound;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return base;
        if (nm.getNotificationChannel(id) == null) {
            String label = c.getString("calls".equals(kind) ? R.string.channelCalls : "messages".equals(kind) ? R.string.channelMessages : R.string.channelSystem);
            NotificationChannel ch = new NotificationChannel(id, label + " · " + (silent ? "silent" : sound.replace('_', ' ')),
                    "system".equals(kind) ? NotificationManager.IMPORTANCE_DEFAULT : NotificationManager.IMPORTANCE_HIGH);
            if (silent) {
                ch.setSound(null, null);
            } else {
                int res = c.getResources().getIdentifier(sound, "raw", c.getPackageName());
                Uri uri = Uri.parse("android.resource://" + c.getPackageName() + "/" + res);
                ch.setSound(uri, new AudioAttributes.Builder()
                        .setUsage("calls".equals(kind) ? AudioAttributes.USAGE_NOTIFICATION_RINGTONE : AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            }
            ch.enableVibration(!silent);
            if ("calls".equals(kind)) ch.setVibrationPattern(new long[]{0, 900, 600, 900, 600, 900});
            ch.setLockscreenVisibility("calls".equals(kind) ? Notification.VISIBILITY_PUBLIC : Notification.VISIBILITY_PRIVATE);
            nm.createNotificationChannel(ch);
        }
        return id;
    }

    public static void ensure(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(MESSAGES) == null) {
            NotificationChannel ch = new NotificationChannel(MESSAGES, c.getString(R.string.channelMessages), NotificationManager.IMPORTANCE_HIGH);
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            ch.enableVibration(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(CALLS) == null) {
            NotificationChannel ch = new NotificationChannel(CALLS, c.getString(R.string.channelCalls), NotificationManager.IMPORTANCE_HIGH);
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 900, 600, 900, 600, 900});
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(SYSTEM) == null) {
            NotificationChannel ch = new NotificationChannel(SYSTEM, c.getString(R.string.channelSystem), NotificationManager.IMPORTANCE_DEFAULT);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            nm.createNotificationChannel(ch);
        }
    }
}
