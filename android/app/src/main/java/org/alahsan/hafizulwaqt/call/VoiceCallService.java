package org.alahsan.hafizulwaqt.call;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import org.alahsan.hafizulwaqt.R;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The answered AI call: a microphone foreground service (keeps the conversation alive when the
 * screen turns off or the user switches apps), with an ongoing CallStyle notification and End
 * button. Answers the call on the server (which mints the one-call AI token), runs the
 * GeminiLiveSession, then saves transcript + outcome through the voice-call function.
 */
public class VoiceCallService extends Service implements GeminiLiveSession.Listener {
    public interface Ui {
        void onState(String state, String detail);
        void onTranscript(List<String[]> lines);
    }

    private static volatile VoiceCallService inst;
    private static volatile String active;
    private static volatile Ui ui;
    private static volatile String lastState = "idle", lastDetail = "";
    private static volatile List<String[]> lastTranscript = new ArrayList<>();
    private static volatile long talkingSince;

    private GeminiLiveSession live;
    private String callId;
    private AudioManager audio;

    public static String activeId() { return active; }
    public static String state() { return lastState; }
    public static String detail() { return lastDetail; }
    public static long talkingSince() { return talkingSince; }
    public static List<String[]> transcript() { return lastTranscript; }

    public static void setUi(Ui u) {
        ui = u;
        if (u != null) { u.onState(lastState, lastDetail); u.onTranscript(lastTranscript); }
    }
    public static void clearUi(Ui u) { if (ui == u) ui = null; }

    public static void start(Context c, String id) {
        if (active == null) { lastState = "connecting"; lastDetail = ""; lastTranscript = new ArrayList<>(); talkingSince = 0; }
        Intent i = new Intent(c, VoiceCallService.class).putExtra("call_id", id);
        androidx.core.content.ContextCompat.startForegroundService(c, i);
    }

    public static void hangup(Context c, String reason) {
        VoiceCallService s = inst;
        if (s != null && s.live != null) s.live.hangup(reason);
        else if (s != null) s.done();
    }

    public static void setMuted(boolean m) { VoiceCallService s = inst; if (s != null && s.live != null) s.live.setMuted(m); }

    public static void setSpeaker(boolean on) {
        VoiceCallService s = inst;
        if (s == null || s.audio == null) return;
        if (Build.VERSION.SDK_INT >= 31) {
            if (on) {
                for (AudioDeviceInfo d : s.audio.getAvailableCommunicationDevices()) {
                    if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) { s.audio.setCommunicationDevice(d); return; }
                }
            } else s.audio.clearCommunicationDevice();
        } else {
            s.audio.setSpeakerphoneOn(on);
        }
    }

    private static void emit(String state, String detail) {
        lastState = state;
        lastDetail = detail == null ? "" : detail;
        Ui u = ui;
        if (u != null) u.onState(lastState, lastDetail);
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String id = intent == null ? null : intent.getStringExtra("call_id");
        startInForeground(id);
        if (id == null || (active != null && !active.equals(id))) {
            if (active == null) stopSelf();
            return START_NOT_STICKY;
        }
        if (active != null) return START_NOT_STICKY; // already in this call
        inst = this;
        active = id;
        callId = id;
        lastTranscript = new ArrayList<>();
        talkingSince = 0;
        emit("connecting", "");
        new Thread(this::answer, "hw-ai-answer").start();
        return START_NOT_STICKY;
    }

    private void startInForeground(String id) {
        PendingIntent open = PendingIntent.getActivity(this, 7, new Intent(this, InCallActivity.class).putExtra("call_id", id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent end = PendingIntent.getBroadcast(this, 8, new Intent(this, CallActionReceiver.class).setAction(CallActionReceiver.HANGUP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        IncomingCall.ensureChannel(this);
        Notification n = new NotificationCompat.Builder(this, IncomingCall.CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(CallStore.CALLER_NAME + " · ভয়েস কল")
                .setContentText("কথা চলছে")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setOngoing(true).setSilent(true).setContentIntent(open)
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(IncomingCall.caller(), end))
                .build();
        int type = Build.VERSION.SDK_INT >= 30 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0;
        ServiceCompat.startForeground(this, 0x41430001, n, type);
    }

    private void answer() {
        GeminiLiveSession warm = CallPrep.take(callId);
        CallApi.Result r;
        try { r = CallApi.post(this, "answer", new JSONObject().put("call_id", callId).put("have_session", warm != null)); }
        catch (JSONException e) { onError("bad request"); return; }
        if (!r.ok()) {
            if (warm != null) warm.dispose();
            emit("error", r.status == 0 ? "ইন্টারনেট সংযোগ নেই" : r.error());
            done();
            return;
        }
        HwTelecom.answered(callId);
        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
        int max = r.body.optInt("max_seconds", 900);
        GeminiLiveSession s = warm;
        if (s != null) {
            s.setListener(this);
            if (s.awaitReady(6000) != null) { s.dispose(); s = null; }
        }
        if (s == null) {
            JSONObject session = r.body.optJSONObject("session");
            s = session == null ? null : connected(session, max);
        }
        if (s == null) {
            // One fresh session with the fallback voice model for the same call.
            try {
                CallApi.Result again = CallApi.post(this, "reconnect", new JSONObject().put("call_id", callId).put("fallback", true));
                JSONObject session = again.ok() ? again.body.optJSONObject("session") : null;
                s = session == null ? null : connected(session, max);
            } catch (JSONException ignored) { }
        }
        if (s == null) { onError("could not connect the call"); return; }
        live = s;
        s.begin();
    }

    /** A new session for this call, connected; null when it could not connect. */
    private GeminiLiveSession connected(JSONObject session, int max) {
        GeminiLiveSession s = new GeminiLiveSession(this, callId, session, max, this);
        s.connect();
        if (s.awaitReady(12000) == null) return s;
        s.dispose();
        return null;
    }

    @Override public void onReconnecting() { emit("reconnecting", ""); }

    @Override public void onTalking() { talkingSince = System.currentTimeMillis(); emit("talking", ""); }

    @Override public void onTranscript(List<String[]> lines) {
        lastTranscript = lines;
        Ui u = ui;
        if (u != null) u.onTranscript(lines);
    }

    @Override public void onFinish(String reason, JSONObject outcome, JSONArray transcript) {
        emit("saving", "");
        String summary = "";
        try {
            JSONObject body = new JSONObject().put("call_id", callId).put("reason", reason).put("transcript", transcript);
            if (outcome != null) body.put("outcome", outcome);
            CallApi.Result r = CallApi.post(this, "finish", body);
            JSONObject call = r.body.optJSONObject("call");
            if (call != null) summary = call.optString("summary", "");
        } catch (JSONException ignored) { }
        emit("ended", summary);
        done();
    }

    @Override public void onError(String message) {
        try { CallApi.post(this, "fail", new JSONObject().put("call_id", callId).put("error", message)); } catch (JSONException ignored) { }
        emit("error", message);
        done();
    }

    private void done() {
        if (callId != null) HwTelecom.ended(callId);
        if (audio != null) { try { audio.setMode(AudioManager.MODE_NORMAL); if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice(); } catch (Exception ignored) { } }
        active = null;
        inst = null;
        live = null;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onDestroy() {
        if (live != null) live.hangup("app closed");
        super.onDestroy();
    }
}
