package org.alahsan.hafizulwaqt.call;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONException;
import org.json.JSONObject;

/** The exact alarm one minute before the task: tell the server it rings, then ring on this phone. */
public class CallAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        final String id = intent.getStringExtra("call_id");
        final String title = intent.getStringExtra("title");
        if (id == null) return;
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                CallApi.Result r;
                try { r = CallApi.post(c, "ring", new JSONObject().put("call_id", id)); }
                catch (JSONException e) { return; }
                if (r.ok() && r.body.optBoolean("ring", false)) {
                    IncomingCall.ring(c, id, title);
                } else if (r.status == 0) {
                    // Offline: ring locally anyway; answering needs the internet and will say so.
                    IncomingCall.ring(c, id, title);
                }
                // Otherwise the server said no (switched off, task changed, already answered...).
            } finally {
                pr.finish();
            }
        }).start();
    }
}
