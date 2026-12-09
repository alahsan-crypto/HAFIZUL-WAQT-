package org.alahsan.hafizulwaqt;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationManagerCompat;

import com.google.androidbrowserhelper.trusted.DelegationService;

/**
 * Web Push from the portal is shown as this app's Android notification (also when the app is
 * closed) through notification delegation. Instead of one generic channel, each notification is
 * placed on the HAFIZUL WAQT channel for its kind, so it plays that channel's sound.
 * Exactly one notification is posted per push (same tag/id as Chrome asked for), so a newer
 * message replaces the older one of the same tag and nothing rings twice.
 */
public class HwDelegationService extends DelegationService {

    @Override
    public boolean onAreNotificationsEnabled(@NonNull String channelName) {
        return NotificationManagerCompat.from(this).areNotificationsEnabled();
    }

    @Override
    public boolean onNotifyNotificationWithChannel(@NonNull String platformTag, int platformId,
            @NonNull Notification notification, @NonNull String channelName) {
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) return false;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return false;
        String channelId = HwChannels.channelFor(platformTag);
        Notification out = notification;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            HwChannels.ensure(this);
            NotificationChannel ch = nm.getNotificationChannel(channelId);
            if (ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
            out = Notification.Builder.recoverBuilder(this, notification).setChannelId(channelId).build();
        } else {
            // Android 6/7: no channels, the sound is set on the notification itself.
            out.sound = HwChannels.soundUri(this, channelId); // null = silent
            out.defaults &= ~Notification.DEFAULT_SOUND;
        }
        nm.notify(platformTag, platformId, out);
        return true;
    }
}
