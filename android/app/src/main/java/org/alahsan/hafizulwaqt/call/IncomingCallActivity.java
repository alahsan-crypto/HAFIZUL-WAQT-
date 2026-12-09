package org.alahsan.hafizulwaqt.call;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Space;

import java.lang.ref.WeakReference;

/** Full-screen incoming AI call (also over the lock screen): Answer / Decline, 60 s then missed. */
public class IncomingCallActivity extends Activity {
    private static WeakReference<IncomingCallActivity> current = new WeakReference<>(null);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String callId;

    static void closeFor(String id) {
        IncomingCallActivity a = current.get();
        if (a != null && id.equals(a.callId)) a.runOnUiThread(a::finish);
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        CallUi.overLockScreen(this);
        callId = getIntent().getStringExtra("call_id");
        String title = getIntent().getStringExtra("title");
        if (callId == null) { finish(); return; }
        current = new WeakReference<>(this);
        LinearLayout col = CallUi.column(this);
        col.addView(CallUi.text(this, "অফিসিয়াল সিস্টেম অ্যাকাউন্ট", 13, false, Color.parseColor("#B9D4F5")));
        col.addView(CallUi.text(this, "🤖", 64, false, Color.WHITE));
        col.addView(CallUi.text(this, CallStore.CALLER_NAME, 30, true, Color.WHITE));
        col.addView(CallUi.text(this, CallStore.CALLER_ID, 18, false, Color.parseColor("#B9D4F5")));
        col.addView(CallUi.text(this, "AI ইন্টারঅ্যাকটিভ ভয়েস কল", 16, false, Color.WHITE));
        if (title != null && !title.isEmpty()) col.addView(CallUi.text(this, "\"" + title + "\" — এক মিনিট পর শুরু", 18, true, Color.WHITE));
        Space s = new Space(this);
        col.addView(s, new LinearLayout.LayoutParams(1, 0, 1f));
        LinearLayout row = new LinearLayout(this);
        Button decline = CallUi.round(this, "কেটে দিন", Color.parseColor("#DC2626"));
        Button answer = CallUi.round(this, "ধরুন", Color.parseColor("#16A34A"));
        row.addView(decline, CallUi.weight(this));
        row.addView(answer, CallUi.weight(this));
        col.addView(row);
        setContentView(col);
        decline.setOnClickListener(v -> { IncomingCall.decline(this, callId); finish(); });
        answer.setOnClickListener(v -> {
            startActivity(new Intent(this, InCallActivity.class).putExtra("call_id", callId).putExtra("title", title).putExtra("answer", true));
            finish();
        });
        handler.postDelayed(() -> { IncomingCall.missed(this, callId); finish(); }, IncomingCall.RING_MS);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
