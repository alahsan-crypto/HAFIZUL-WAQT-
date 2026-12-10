package org.alahsan.hafizulwaqt.call;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.AutomaticGainControl;
import android.media.audiofx.NoiseSuppressor;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * Real two-way AI voice conversation over the Gemini Live API (WebSocket): the phone microphone
 * streams 16 kHz PCM16 to the AI and the AI's voice (24 kHz PCM16) plays back at once, with
 * live transcription both ways. The session uses a short-lived token minted by the voice-call
 * Edge Function for this one call; the setup (model, Bengali-first instructions, finish_call
 * tool) is fixed on the server, so this app never holds an AI API key.
 *
 *  - connect() can run while the phone is still ringing; begin() (on Answer) only turns the
 *    microphone on and lets the AI greet, so the AI speaks about a second after Answer.
 *  - The call lasts until the user hangs up (safety cap: maxSeconds = 15 min). finish_call only
 *    saves the outcome; it hangs up only with end_call = true.
 *  - Line drops (network change, the server renewing the connection every ~10 min) reconnect by
 *    themselves: resume the same conversation with the resumption handle, else a fresh token.
 */
public final class GeminiLiveSession {
    public interface Listener {
        void onTalking();
        void onReconnecting();
        void onTranscript(List<String[]> lines);
        void onFinish(String reason, JSONObject outcome, JSONArray transcript);
        void onError(String message);
    }

    static final int MAX_RECONNECTS = 5;
    private static final int IN_RATE = 16000;
    private static final int OUT_RATE = 24000;
    /** AI audio buffered before playback (re)starts: absorbs network jitter, no crackle. */
    private static final int PREBUFFER_BYTES = OUT_RATE * 2 / 10; // 100 ms

    private final Context ctx;
    private final String callId;
    private volatile JSONObject session;
    private final int maxSeconds;
    private volatile Listener listener;
    private final OkHttpClient http = new OkHttpClient.Builder().pingInterval(15, TimeUnit.SECONDS).build();
    private final ScheduledExecutorService timers = Executors.newSingleThreadScheduledExecutor();
    private final LinkedBlockingQueue<byte[]> playQueue = new LinkedBlockingQueue<>();
    private final List<String[]> transcript = new ArrayList<>();
    private volatile WebSocket ws;
    private AudioRecord rec;
    private AudioTrack track;
    private Thread micThread, playThread;
    private ScheduledFuture<?> byeTimer;
    private volatile boolean closed, ready, muted, answered, endRequested, toolPending, recovering, talking;
    private volatile String handle;
    private volatile int reconnects;
    private volatile JSONObject outcome;
    private volatile CountDownLatch readyLatch = new CountDownLatch(1);
    private volatile String connectError;

    public GeminiLiveSession(Context ctx, String callId, JSONObject session, int maxSeconds, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.callId = callId;
        this.session = session;
        this.maxSeconds = maxSeconds;
        this.listener = listener;
    }

    public String callId() { return callId; }
    public void setListener(Listener l) { listener = l; }
    public void setMuted(boolean m) { muted = m; }
    public boolean isClosed() { return closed; }

    private static String enc(String v) {
        try { return URLEncoder.encode(v, "UTF-8"); } catch (java.io.UnsupportedEncodingException e) { return v; }
    }

    /** Opens the AI connection (no microphone). Safe while ringing. */
    public void connect() { open(null); }

    /** Blocks until the connection is ready (or failed). Returns null when ready, else the error. */
    public String awaitReady(long ms) {
        try { if (!readyLatch.await(ms, TimeUnit.MILLISECONDS)) return "call did not connect in time"; }
        catch (InterruptedException e) { return "interrupted"; }
        return ready ? null : (connectError == null ? "could not connect the call" : connectError);
    }

    private void open(String resumeHandle) {
        readyLatch = new CountDownLatch(1);
        connectError = null;
        ready = false;
        String url = session.optString("ws_url") + "?access_token=" + enc(session.optString("token"));
        final CountDownLatch latch = readyLatch;
        WebSocket[] self = new WebSocket[1];
        self[0] = http.newWebSocket(new Request.Builder().url(url).build(), new WebSocketListener() {
            @Override public void onOpen(WebSocket w, Response r) {
                try {
                    JSONObject setup = new JSONObject(session.getJSONObject("setup").toString());
                    if (resumeHandle != null) setup.put("sessionResumption", new JSONObject().put("handle", resumeHandle));
                    w.send(new JSONObject().put("setup", setup).toString());
                } catch (JSONException e) { connectError = "bad session"; latch.countDown(); }
            }
            @Override public void onMessage(WebSocket w, String text) { if (w == ws) handle(text, latch); }
            @Override public void onMessage(WebSocket w, ByteString bytes) { if (w == ws) handle(bytes.utf8(), latch); }
            @Override public void onFailure(WebSocket w, Throwable t, Response r) { dropped(w, latch, "connection lost: " + t.getMessage()); }
            @Override public void onClosed(WebSocket w, int code, String reason) { dropped(w, latch, "connection closed" + (reason.isEmpty() ? "" : ": " + reason)); }
        });
        ws = self[0];
        timers.schedule(() -> { if (latch.getCount() > 0) { connectError = "call did not connect in time"; latch.countDown(); } }, 12, TimeUnit.SECONDS);
    }

    private void dropped(WebSocket w, CountDownLatch latch, String why) {
        if (w != ws || closed) return;
        boolean wasReady = ready;
        ready = false;
        if (latch.getCount() > 0) { connectError = why; latch.countDown(); return; }
        if (!wasReady) return;
        if (endRequested) { hangup("ai ended"); return; }
        if (answered) timers.execute(() -> recover(why));
    }

    /** The user answered: microphone on, the AI greets. Call after awaitReady() returned null. */
    public void begin() {
        answered = true;
        sendText(session.optString("opening"));
        startAudio();
        timers.schedule(() -> hangup("time limit"), maxSeconds, TimeUnit.SECONDS);
        talking = true;
        listener.onTalking();
    }

    private void sendText(String text) {
        WebSocket w = ws;
        if (w == null || text == null || text.isEmpty()) return;
        try { w.send(new JSONObject().put("realtimeInput", new JSONObject().put("text", text)).toString()); } catch (JSONException ignored) { }
    }

    /** Line dropped during the call: resume the same conversation, else a fresh session for the same call. */
    private void recover(String why) {
        if (closed || recovering) return;
        recovering = true;
        listener.onReconnecting();
        stopPlayback();
        try {
            while (!closed && reconnects < MAX_RECONNECTS) {
                reconnects++;
                boolean resumed = handle != null;
                if (!resumed) {
                    try {
                        CallApi.Result r = CallApi.post(ctx, "reconnect", new JSONObject().put("call_id", callId));
                        JSONObject fresh = r.ok() ? r.body.optJSONObject("session") : null;
                        if (fresh != null) session = fresh;
                        else if (r.status == 409) break; // the call is over on the server
                    } catch (JSONException ignored) { }
                }
                open(resumed ? handle : null);
                if (awaitReady(12000) == null) {
                    if (!resumed) sendText(session.optString("reconnect"));
                    listener.onTalking();
                    return;
                }
                handle = null; // the handle may be invalid: next try is a fresh session
                try { Thread.sleep(Math.min(4000, 500L * reconnects)); } catch (InterruptedException e) { break; }
            }
            hangup(why);
        } finally {
            recovering = false;
        }
    }

    private void handle(String text, CountDownLatch latch) {
        if (closed) return;
        JSONObject msg;
        try { msg = new JSONObject(text); } catch (JSONException e) { return; }
        if (msg.has("setupComplete") && !ready) {
            ready = true;
            latch.countDown();
            return;
        }
        JSONObject sru = msg.optJSONObject("sessionResumptionUpdate");
        if (sru != null && sru.optBoolean("resumable") && !sru.optString("newHandle").isEmpty()) handle = sru.optString("newHandle");
        if (msg.has("goAway")) {
            // The server renews connections (about every 10 minutes): move to a new one, keep talking.
            final WebSocket old = ws;
            timers.schedule(() -> {
                if (old != ws || closed) return;
                ws = null;
                try { old.close(1000, "renew"); } catch (Exception ignored) { }
                if (answered) recover("goAway");
            }, 300, TimeUnit.MILLISECONDS);
        }
        JSONObject sc = msg.optJSONObject("serverContent");
        if (sc != null) {
            if (sc.optBoolean("interrupted")) stopPlayback();
            JSONObject turn = sc.optJSONObject("modelTurn");
            JSONArray parts = turn == null ? null : turn.optJSONArray("parts");
            for (int i = 0; parts != null && i < parts.length(); i++) {
                JSONObject inline = parts.optJSONObject(i) == null ? null : parts.optJSONObject(i).optJSONObject("inlineData");
                if (inline != null && inline.optString("mimeType").startsWith("audio/")) {
                    playQueue.offer(Base64.decode(inline.optString("data"), Base64.DEFAULT));
                }
            }
            JSONObject in = sc.optJSONObject("inputTranscription"), out = sc.optJSONObject("outputTranscription");
            if (in != null && !in.optString("text").isEmpty()) addT("user", in.optString("text"));
            if (out != null && !out.optString("text").isEmpty()) addT("ai", out.optString("text"));
            if (sc.optBoolean("turnComplete") && endRequested) hangupWhenQuiet();
        }
        JSONObject tc = msg.optJSONObject("toolCall");
        JSONArray calls = tc == null ? null : tc.optJSONArray("functionCalls");
        runActions(calls);
        for (int i = 0; calls != null && i < calls.length(); i++) {
            JSONObject fc = calls.optJSONObject(i);
            if (fc == null || !"finish_call".equals(fc.optString("name"))) continue;
            JSONObject args = fc.optJSONObject("args");
            boolean end = args != null && args.optBoolean("end_call", false);
            try {
                JSONObject merged = outcome == null ? new JSONObject() : new JSONObject(outcome.toString());
                if (args != null) for (java.util.Iterator<String> k = args.keys(); k.hasNext(); ) { String key = k.next(); if (!"end_call".equals(key)) merged.put(key, args.get(key)); }
                outcome = merged;
                JSONObject resp = new JSONObject().put("id", fc.optString("id")).put("name", "finish_call")
                        .put("response", new JSONObject().put("result", end ? "saved; the call will end after your goodbye" : "saved; stay on the call and keep talking with the user"));
                WebSocket w = ws;
                if (w != null) w.send(new JSONObject().put("toolResponse", new JSONObject().put("functionResponses", new JSONArray().put(resp))).toString());
            } catch (JSONException ignored) { }
            if (end) {
                endRequested = true;
                if (byeTimer != null) byeTimer.cancel(false);
                byeTimer = timers.schedule(() -> hangup("ai ended"), 10, TimeUnit.SECONDS);
            }
        }
    }

    /**
     * Support assistant calls: the AI asked for app actions (attendance, reminders, call back…).
     * Each one runs on the server (voice-call "tool", for this linked device's own user) and the
     * honest result goes back to the AI. Off the WebSocket thread; the microphone pauses meanwhile.
     */
    private void runActions(JSONArray calls) {
        if (calls == null) return;
        final JSONArray actions = new JSONArray();
        for (int i = 0; i < calls.length(); i++) {
            JSONObject fc = calls.optJSONObject(i);
            if (fc != null && !"finish_call".equals(fc.optString("name"))) actions.put(fc);
        }
        if (actions.length() == 0) return;
        toolPending = true;
        final WebSocket socket = ws;
        new Thread(() -> {
            JSONArray responses = new JSONArray();
            for (int i = 0; i < actions.length(); i++) {
                JSONObject fc = actions.optJSONObject(i);
                try {
                    JSONObject args = fc.optJSONObject("args");
                    JSONObject req = new JSONObject().put("call_id", callId).put("name", fc.optString("name"))
                            .put("args", args == null ? new JSONObject() : args);
                    CallApi.Result r = CallApi.post(ctx, "tool", req);
                    JSONObject result = r.body.optJSONObject("result");
                    if (result == null) result = new JSONObject().put("ok", false).put("error", r.error());
                    responses.put(new JSONObject().put("id", fc.optString("id")).put("name", fc.optString("name"))
                            .put("response", new JSONObject().put("result", result)));
                } catch (JSONException ignored) { }
            }
            toolPending = false;
            WebSocket w = ws;
            if (!closed && w != null && w == socket) {
                try { w.send(new JSONObject().put("toolResponse", new JSONObject().put("functionResponses", responses)).toString()); }
                catch (JSONException ignored) { }
            }
        }, "hw-call-actions").start();
    }

    private synchronized void addT(String role, String text) {
        String[] last = transcript.isEmpty() ? null : transcript.get(transcript.size() - 1);
        if (last != null && last[0].equals(role)) last[1] = (last[1] + text).replaceAll("\\s+", " ");
        else transcript.add(new String[]{role, text.replaceAll("^\\s+", "")});
        if (transcript.size() > 200) transcript.remove(0);
        List<String[]> copy = new ArrayList<>();
        for (String[] t : transcript) copy.add(new String[]{t[0], t[1].trim()});
        listener.onTranscript(copy);
    }

    @SuppressLint("MissingPermission") // RECORD_AUDIO is checked by InCallActivity before the call starts
    private void startAudio() {
        int inMin = AudioRecord.getMinBufferSize(IN_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        // VOICE_COMMUNICATION = the phone's call-grade capture path (hardware echo cancellation on most phones).
        rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, IN_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(inMin * 2, 6400));
        int sid = rec.getAudioSessionId();
        if (AcousticEchoCanceler.isAvailable()) { AcousticEchoCanceler a = AcousticEchoCanceler.create(sid); if (a != null) a.setEnabled(true); }
        if (NoiseSuppressor.isAvailable()) { NoiseSuppressor n = NoiseSuppressor.create(sid); if (n != null) n.setEnabled(true); }
        if (AutomaticGainControl.isAvailable()) { AutomaticGainControl g = AutomaticGainControl.create(sid); if (g != null) g.setEnabled(true); }
        int outMin = AudioTrack.getMinBufferSize(OUT_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        // Same audio session as the microphone: the echo canceller knows exactly what the AI is saying.
        track = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(OUT_RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(Math.max(outMin * 2, OUT_RATE)).setTransferMode(AudioTrack.MODE_STREAM)
                .setSessionId(sid).build();
        track.play();
        rec.startRecording();
        micThread = new Thread(() -> {
            byte[] buf = new byte[1280]; // 40 ms
            while (!closed) {
                AudioRecord r = rec;
                if (r == null) return;
                int n = r.read(buf, 0, buf.length);
                WebSocket w = ws;
                if (n <= 0 || muted || w == null || !ready || toolPending) continue;
                try {
                    JSONObject audio = new JSONObject().put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)).put("mimeType", "audio/pcm;rate=" + IN_RATE);
                    w.send(new JSONObject().put("realtimeInput", new JSONObject().put("audio", audio)).toString());
                } catch (JSONException ignored) { }
            }
        }, "hw-ai-mic");
        playThread = new Thread(() -> {
            boolean primed = false;
            java.util.ArrayDeque<byte[]> pending = new java.util.ArrayDeque<>();
            int pendingBytes = 0;
            while (!closed) {
                try {
                    byte[] b = playQueue.poll(primed ? 200 : 60, TimeUnit.MILLISECONDS);
                    AudioTrack t = track;
                    if (t == null) return;
                    if (b == null) {
                        // Queue ran dry: flush what we have, then prebuffer again for the next words.
                        while (!pending.isEmpty()) { byte[] p = pending.poll(); t.write(p, 0, p.length); }
                        pendingBytes = 0;
                        primed = false;
                        continue;
                    }
                    if (primed) { t.write(b, 0, b.length); continue; }
                    pending.add(b); pendingBytes += b.length;
                    if (pendingBytes >= PREBUFFER_BYTES) {
                        while (!pending.isEmpty()) { byte[] p = pending.poll(); t.write(p, 0, p.length); }
                        pendingBytes = 0;
                        primed = true;
                    }
                } catch (InterruptedException e) { return; } catch (IllegalStateException e) { return; }
            }
        }, "hw-ai-play");
        micThread.start();
        playThread.start();
    }

    private void stopPlayback() {
        playQueue.clear();
        try { if (track != null) { track.pause(); track.flush(); track.play(); } } catch (IllegalStateException ignored) { }
    }

    /** The user asked to end and the AI said goodbye: hang up once its last words have played. */
    private void hangupWhenQuiet() {
        timers.execute(() -> {
            long until = System.currentTimeMillis() + 10000;
            while (!playQueue.isEmpty() && System.currentTimeMillis() < until) {
                try { Thread.sleep(100); } catch (InterruptedException e) { break; }
            }
            try { Thread.sleep(900); } catch (InterruptedException ignored) { }
            hangup("ai ended");
        });
    }

    /** Drops a warm (never answered) connection silently: nothing is saved for the call. */
    public void dispose() {
        synchronized (this) { if (closed) return; closed = true; }
        release();
    }

    public void hangup(String reason) {
        synchronized (this) {
            if (closed) return;
            closed = true;
        }
        release();
        JSONArray t = new JSONArray();
        synchronized (this) {
            for (String[] line : transcript) {
                try { t.put(new JSONObject().put("role", line[0]).put("text", line[1].trim())); } catch (JSONException ignored) { }
            }
        }
        listener.onFinish(reason, outcome, t);
    }

    private void release() {
        WebSocket w = ws; ws = null;
        try { if (w != null) w.close(1000, "bye"); } catch (Exception ignored) { }
        try { if (rec != null) { rec.stop(); rec.release(); } } catch (Exception ignored) { }
        try { if (track != null) { track.stop(); track.release(); } } catch (Exception ignored) { }
        rec = null;
        track = null;
        readyLatch.countDown();
        timers.shutdownNow();
        http.dispatcher().executorService().shutdown();
    }
}
