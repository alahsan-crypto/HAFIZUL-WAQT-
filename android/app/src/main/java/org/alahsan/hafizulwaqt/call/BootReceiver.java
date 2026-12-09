package org.alahsan.hafizulwaqt.call;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Alarms are cleared by a reboot, app update or time change: re-arm them. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        CallSyncWorker.schedule(c);
    }
}
