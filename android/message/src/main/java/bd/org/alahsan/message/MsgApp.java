package bd.org.alahsan.message;

import android.app.Application;

/** Creates the notification channels and refreshes the FCM token when the app starts. */
public class MsgApp extends Application {
    @Override public void onCreate() {
        super.onCreate();
        MsgChannels.ensure(this);
        MsgFirebaseService.registerToken(this);
    }
}
