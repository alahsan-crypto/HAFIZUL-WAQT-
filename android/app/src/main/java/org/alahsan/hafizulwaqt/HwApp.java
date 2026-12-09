package org.alahsan.hafizulwaqt;

import android.app.Application;

/** Creates the HAFIZUL WAQT notification channels when the app starts. */
public class HwApp extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        HwChannels.ensure(this);
    }
}
