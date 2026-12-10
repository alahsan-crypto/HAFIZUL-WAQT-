package org.alahsan.hafizulwaqt.call;

import android.content.Context;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;

/**
 * Gets the AI ready while the phone is still ringing: asks the server for this call's session
 * ("prepare" – nothing is answered) and opens the Gemini Live connection, so after "Answer" the
 * AI only has to start speaking (about a second instead of several).
 */
final class CallPrep {
    private static GeminiLiveSession warm;
    private static int maxSeconds = 900;

    private CallPrep() { }

    static void prepare(Context c, String id) {
        if (id == null) return;
        synchronized (CallPrep.class) { if (warm != null && id.equals(warm.callId()) && !warm.isClosed()) return; }
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            CallApi.Result r;
            try { r = CallApi.post(app, "prepare", new JSONObject().put("call_id", id)); } catch (JSONException e) { return; }
            JSONObject session = r.ok() ? r.body.optJSONObject("session") : null;
            if (session == null) return;
            GeminiLiveSession s = new GeminiLiveSession(app, id, session, r.body.optInt("max_seconds", 900), NOOP);
            synchronized (CallPrep.class) {
                if (warm != null) warm.dispose();
                warm = s;
                maxSeconds = r.body.optInt("max_seconds", 900);
            }
            s.connect();
        }, "hw-ai-prepare").start();
    }

    /** The warm session for this call (handed over once), or null. */
    static synchronized GeminiLiveSession take(String id) {
        GeminiLiveSession s = warm;
        if (s == null || !s.callId().equals(id) || s.isClosed()) return null;
        warm = null;
        return s;
    }

    static synchronized int maxSeconds() { return maxSeconds; }

    /** Declined / missed / ended: drop the warm connection. */
    static synchronized void cancel(String id) {
        if (warm != null && (id == null || id.equals(warm.callId()))) { warm.dispose(); warm = null; }
    }

    private static final GeminiLiveSession.Listener NOOP = new GeminiLiveSession.Listener() {
        @Override public void onTalking() { }
        @Override public void onReconnecting() { }
        @Override public void onTranscript(List<String[]> lines) { }
        @Override public void onFinish(String reason, JSONObject outcome, org.json.JSONArray transcript) { }
        @Override public void onError(String message) { }
    };
}
