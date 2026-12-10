package bd.org.alahsan.message;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONException;
import org.json.JSONObject;

/** "Decline" on the incoming-call notification: stop ringing and tell the server (chat_call_decline). */
public final class CallActionReceiver extends BroadcastReceiver {
    static final String DECLINE = "bd.org.alahsan.message.DECLINE";

    @Override public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("call_id");
        if (id == null || !DECLINE.equals(intent.getAction())) return;
        CallNotify.cancel(context, id);
        PendingResult pending = goAsync();
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try { MsgApi.post(app, "chat_call_decline", new JSONObject().put("call_id", id)); }
            catch (JSONException ignored) { }
            finally { pending.finish(); }
        }).start();
    }
}
