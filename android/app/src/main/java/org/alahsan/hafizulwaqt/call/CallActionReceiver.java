package org.alahsan.hafizulwaqt.call;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Notification buttons: Decline (ringing) and End call (ongoing). */
public class CallActionReceiver extends BroadcastReceiver {
    public static final String DECLINE = "org.alahsan.hafizulwaqt.AI_CALL_DECLINE";
    public static final String HANGUP = "org.alahsan.hafizulwaqt.AI_CALL_HANGUP";

    @Override
    public void onReceive(Context c, Intent i) {
        String id = i.getStringExtra("call_id");
        if (DECLINE.equals(i.getAction()) && id != null) IncomingCall.decline(c, id);
        else if (HANGUP.equals(i.getAction())) VoiceCallService.hangup(c, "user ended");
    }
}
