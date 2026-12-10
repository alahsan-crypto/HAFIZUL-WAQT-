package org.alahsan.hafizulwaqt.call;

import android.annotation.SuppressLint;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.NoiseSuppressor;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;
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
 * live transcription both ways. The session uses a short-lived, single-use token minted by the
 * voice-call Edge Function for this one call; the setup (model, Bengali-first instructions,
 * finish_call tool) is fixed on the server, so this app never holds an AI API key.
 */
public final class GeminiLiveSession {
    public interface Listener {
        void onTalking();
        void onTranscript(List<String[]> lines);
        void onFinish(String reason, JSONObject outcome, JSONArray transcript);
        void onError(String message);
    }

    private static final int IN_RATE = 16000;
    private static final int OUT_RATE = 24000;
    private final JSONObject session;
    private final int maxSeconds;
    private final Listener listener;
    private final OkHttpClient http = new OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).build();
    private final ScheduledExecutorService timers = Executors.newSingleThreadScheduledExecutor();
    private final LinkedBlockingQueue<byte[]> playQueue = new LinkedBlockingQueue<>();
    private final List<String[]> transcript = new ArrayList<>();
    private WebSocket ws;
    private AudioRecord rec;
    private AudioTrack track;
    private Thread micThread, playThread;
    private ScheduledFuture<?> byeTimer, setupTimer;
    private volatile boolean closed, ready, muted;
    private volatile JSONObject outcome;

    public GeminiLiveSession(JSONObject session, int maxSeconds, Listener listener) {
        this.session = session;
        this.maxSeconds = maxSeconds;
        this.listener = listener;
    }

    public void setMuted(boolean m) { muted = m; }

    private static String enc(String v) {
        try { return URLEncoder.encode(v, "UTF-8"); } catch (java.io.UnsupportedEncodingException e) { return v; }
    }

    public void start() {
        String url = session.optString("ws_url") + "?access_token=" + enc(session.optString("token"));
        setupTimer = timers.schedule(() -> fail("call did not connect in time"), 15, TimeUnit.SECONDS);
        ws = http.newWebSocket(new Request.Builder().url(url).build(), new WebSocketListener() {
            @Override public void onOpen(WebSocket w, Response r) {
                try { w.send(new JSONObject().put("setup", session.getJSONObject("setup")).toString()); }
                catch (JSONException e) { fail("bad session"); }
            }
            @Override public void onMessage(WebSocket w, String text) { handle(text); }
            @Override public void onMessage(WebSocket w, ByteString bytes) { handle(bytes.utf8()); }
            @Override public void onFailure(WebSocket w, Throwable t, Response r) {
                if (!ready) fail("could not connect the call: " + t.getMessage());
                else hangup("connection lost");
            }
            @Override public void onClosed(WebSocket w, int code, String reason) {
                if (!ready) fail("the call connection closed" + (reason.isEmpty() ? "" : ": " + reason));
                else hangup(outcome != null ? "ai ended" : "connection closed" + (reason.isEmpty() ? "" : ": " + reason));
            }
        });
    }

    private void handle(String text) {
        if (closed) return;
        JSONObject msg;
        try { msg = new JSONObject(text); } catch (JSONException e) { return; }
        if (msg.has("setupComplete") && !ready) {
            ready = true;
            if (setupTimer != null) setupTimer.cancel(false);
            try {
                JSONObject turn = new JSONObject().put("role", "user")
                        .put("parts", new JSONArray().put(new JSONObject().put("text", session.optString("opening"))));
                ws.send(new JSONObject().put("clientContent", new JSONObject().put("turns", new JSONArray().put(turn)).put("turnComplete", true)).toString());
            } catch (JSONException ignored) { }
            startAudio();
            timers.schedule(() -> hangup("time limit"), maxSeconds, TimeUnit.SECONDS);
            listener.onTalking();
            return;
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
            if (sc.optBoolean("turnComplete") && outcome != null) hangupWhenQuiet();
        }
        JSONObject tc = msg.optJSONObject("toolCall");
        JSONArray calls = tc == null ? null : tc.optJSONArray("functionCalls");
        for (int i = 0; calls != null && i < calls.length(); i++) {
            JSONObject fc = calls.optJSONObject(i);
            if (fc == null || !"finish_call".equals(fc.optString("name"))) continue;
            JSONObject args = fc.optJSONObject("args");
            outcome = args == null ? new JSONObject() : args;
            try {
                JSONObject resp = new JSONObject().put("id", fc.optString("id")).put("name", "finish_call").put("response", new JSONObject().put("result", "saved"));
                ws.send(new JSONObject().put("toolResponse", new JSONObject().put("functionResponses", new JSONArray().put(resp))).toString());
            } catch (JSONException ignored) { }
            if (byeTimer != null) byeTimer.cancel(false);
            byeTimer = timers.schedule(() -> hangup("ai ended"), 8, TimeUnit.SECONDS);
        }
        if (msg.has("goAway")) hangup("service ended the session");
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
        rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, IN_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(inMin, 6400));
        if (AcousticEchoCanceler.isAvailable()) { AcousticEchoCanceler a = AcousticEchoCanceler.create(rec.getAudioSessionId()); if (a != null) a.setEnabled(true); }
        if (NoiseSuppressor.isAvailable()) { NoiseSuppressor n = NoiseSuppressor.create(rec.getAudioSessionId()); if (n != null) n.setEnabled(true); }
        int outMin = AudioTrack.getMinBufferSize(OUT_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        track = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(OUT_RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(Math.max(outMin, OUT_RATE)).setTransferMode(AudioTrack.MODE_STREAM).build();
        track.play();
        rec.startRecording();
        micThread = new Thread(() -> {
            byte[] buf = new byte[1280]; // 40 ms
            while (!closed) {
                int n = rec.read(buf, 0, buf.length);
                if (n <= 0 || muted || ws == null) continue;
                try {
                    JSONObject audio = new JSONObject().put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)).put("mimeType", "audio/pcm;rate=" + IN_RATE);
                    ws.send(new JSONObject().put("realtimeInput", new JSONObject().put("audio", audio)).toString());
                } catch (JSONException ignored) { }
            }
        }, "hw-ai-mic");
        playThread = new Thread(() -> {
            while (!closed) {
                try {
                    byte[] b = playQueue.poll(200, TimeUnit.MILLISECONDS);
                    if (b != null && track != null) track.write(b, 0, b.length);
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

    /** The AI said goodbye: hang up once its last words have played. */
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

    private void fail(String message) {
        if (closed) return;
        closed = true;
        release();
        listener.onError(message);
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
        try { if (ws != null) ws.close(1000, "bye"); } catch (Exception ignored) { }
        try { if (rec != null) { rec.stop(); rec.release(); } } catch (Exception ignored) { }
        try { if (track != null) { track.stop(); track.release(); } } catch (Exception ignored) { }
        rec = null;
        track = null;
        timers.shutdownNow();
        http.dispatcher().executorService().shutdown();
    }
}
