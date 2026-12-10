package org.alahsan.hafizulwaqt.call;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.List;
import java.util.Locale;

/** The active AI call: status, timer, live transcript, Mute / Speaker / End. */
public class InCallActivity extends Activity implements VoiceCallService.Ui {
    private static final int REQ_MIC = 41;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String callId;
    private TextView status, timer, lines;
    private ScrollView scroll;
    private Button mute, speaker, end;
    private boolean muted, speakerOn;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        CallUi.overLockScreen(this);
        callId = getIntent().getStringExtra("call_id");
        String title = getIntent().getStringExtra("title");
        if (callId == null) { finish(); return; }
        IncomingCall.stopRinging(this, callId);
        IncomingCallActivity.closeFor(callId);

        LinearLayout col = CallUi.column(this);
        col.addView(CallUi.text(this, CallStore.CALLER_NAME, 28, true, Color.WHITE));
        col.addView(CallUi.text(this, CallStore.CALLER_ID, 16, false, Color.parseColor("#B9D4F5")));
        if (title != null && !title.isEmpty()) col.addView(CallUi.text(this, title, 17, false, Color.WHITE));
        status = CallUi.text(this, "সংযোগ হচ্ছে…", 15, false, Color.parseColor("#B9D4F5"));
        timer = CallUi.text(this, "", 16, false, Color.WHITE);
        col.addView(status);
        col.addView(timer);
        scroll = new ScrollView(this);
        lines = new TextView(this);
        lines.setTextColor(Color.WHITE);
        lines.setTextSize(15);
        lines.setPadding(CallUi.dp(this, 12), CallUi.dp(this, 12), CallUi.dp(this, 12), CallUi.dp(this, 12));
        lines.setBackgroundColor(Color.parseColor("#22000000"));
        scroll.addView(lines);
        col.addView(scroll, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        LinearLayout row = new LinearLayout(this);
        mute = CallUi.round(this, "মাইক বন্ধ", Color.parseColor("#33FFFFFF"));
        speaker = CallUi.round(this, "স্পিকার", Color.parseColor("#33FFFFFF"));
        end = CallUi.round(this, "শেষ করুন", Color.parseColor("#DC2626"));
        row.addView(mute, CallUi.weight(this));
        row.addView(speaker, CallUi.weight(this));
        row.addView(end, CallUi.weight(this));
        col.addView(row);
        setContentView(col);

        mute.setOnClickListener(v -> { muted = !muted; VoiceCallService.setMuted(muted); mute.setText(muted ? "মাইক চালু" : "মাইক বন্ধ"); });
        speaker.setOnClickListener(v -> { speakerOn = !speakerOn; VoiceCallService.setSpeaker(speakerOn); speaker.setText(speakerOn ? "ইয়ারপিস" : "স্পিকার"); });
        end.setOnClickListener(v -> {
            String s = VoiceCallService.state();
            if (callId.equals(VoiceCallService.activeId())) VoiceCallService.hangup(this, "user ended");
            else if (!"talking".equals(s) && !"connecting".equals(s) && !"reconnecting".equals(s)) finish();
        });

        if (getIntent().getBooleanExtra("answer", false) && VoiceCallService.activeId() == null) {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) begin();
            else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }
        tick();
    }

    private void begin() { VoiceCallService.start(this, callId); }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code != REQ_MIC) return;
        if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) begin();
        else {
            status.setText("মাইক্রোফোনের অনুমতি ছাড়া কলে কথা বলা যাবে না।");
            new Thread(() -> {
                try { CallApi.post(this, "fail", new org.json.JSONObject().put("call_id", callId).put("error", "microphone permission denied")); }
                catch (org.json.JSONException ignored) { }
            }).start();
            HwTelecom.ended(callId);
            end.setText("বন্ধ করুন");
        }
    }

    @Override protected void onStart() { super.onStart(); VoiceCallService.setUi(this); }
    @Override protected void onStop() { VoiceCallService.clearUi(this); super.onStop(); }
    @Override protected void onDestroy() { handler.removeCallbacksAndMessages(null); super.onDestroy(); }

    private void tick() {
        long since = VoiceCallService.talkingSince();
        if (since > 0 && callId.equals(VoiceCallService.activeId())) {
            long s = (System.currentTimeMillis() - since) / 1000;
            timer.setText(String.format(Locale.US, "%d:%02d", s / 60, s % 60));
        }
        handler.postDelayed(this::tick, 1000);
    }

    @Override
    public void onState(String state, String detail) {
        runOnUiThread(() -> {
            switch (state) {
                case "connecting": status.setText("সংযোগ হচ্ছে…"); break;
                case "talking": status.setText("কথা চলছে — বাংলা বা ইংরেজিতে উত্তর দিন"); break;
                case "reconnecting": status.setText("লাইন কেটে গেছে — আবার যুক্ত হচ্ছে…"); break;
                case "saving": status.setText("কথোপকথন সংরক্ষণ হচ্ছে…"); break;
                case "ended":
                    status.setText("কল শেষ হয়েছে");
                    if (!detail.isEmpty()) lines.setText(detail);
                    end.setText("বন্ধ করুন");
                    break;
                case "error":
                    status.setText("কল সংযোগ করা যায়নি: " + detail);
                    end.setText("বন্ধ করুন");
                    break;
                default: break;
            }
        });
    }

    @Override
    public void onTranscript(List<String[]> t) {
        StringBuilder sb = new StringBuilder();
        for (String[] l : t) sb.append(l[0].equals("user") ? "আপনি: " : "হাফিজুল ওয়াক্ত: ").append(l[1]).append("\n\n");
        runOnUiThread(() -> { lines.setText(sb.toString()); scroll.post(() -> scroll.fullScroll(ScrollView.FOCUS_DOWN)); });
    }
}
