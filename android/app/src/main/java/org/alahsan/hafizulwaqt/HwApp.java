package org.alahsan.hafizulwaqt;

import android.app.Application;

/** Creates the HAFIZUL WAQT notification channels when the app starts. */
public class HwApp extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        HwChannels.ensure(this);
        HwFirebaseMessagingService.registerToken(this);
        // AI voice calls: keep the phone's alarms in step with the server (no-op until linked).
        org.alahsan.hafizulwaqt.call.CallSyncWorker.schedule(this);
    }
}
