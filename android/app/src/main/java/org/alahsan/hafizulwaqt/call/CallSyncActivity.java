package org.alahsan.hafizulwaqt.call;

import android.app.Activity;
import android.os.Bundle;

/** hafizulwaqt://sync-calls — opened by the portal after a reminder is saved; closes at once. */
public class CallSyncActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (CallStore.linked(this)) CallSyncWorker.now(this);
        finish();
    }
}
