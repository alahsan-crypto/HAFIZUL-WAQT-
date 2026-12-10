package org.alahsan.hafizulwaqt.call;

import android.Manifest;
import android.app.AlertDialog;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.app.NotificationManagerCompat;

import org.alahsan.hafizulwaqt.BuildConfig;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * AI voice call setup: links this phone to the signed-in portal account
 * (hafizulwaqt://link-device?code=XXXX, created in Routine settings) and walks through the
 * Android permissions a reliable incoming call needs. Also opened as hafizulwaqt://call-setup.
 */
public class CallSetupActivity extends Activity {
    private static final int REQ = 42;
    private LinearLayout list;
    private TextView state;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(CallUi.BG);
        ScrollView sv = new ScrollView(this);
        list = CallUi.column(this);
        list.setPadding(CallUi.dp(this, 20), CallUi.dp(this, 32), CallUi.dp(this, 20), CallUi.dp(this, 32));
        sv.addView(list);
        setContentView(sv);
        handle(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); handle(i); }

    @Override
    protected void onResume() { super.onResume(); render(); }

    private void handle(Intent i) {
        Uri u = i.getData();
        String code = u != null && "link-device".equals(u.getHost()) ? u.getQueryParameter("code") : null;
        if (code != null && !code.isEmpty()) link(code);
        render();
    }

    private void link(String code) {
        Toast.makeText(this, "ফোন যুক্ত হচ্ছে…", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            CallApi.Result r;
            try { r = CallApi.post(this, "link_claim", CallApi.deviceInfo().put("code", code)); }
            catch (JSONException e) { return; }
            JSONObject body = r.body;
            if (r.ok() && body.optString("device_id").length() > 0 && body.optString("secret").length() > 0) {
                CallStore.save(this, body.optString("device_id"), body.optString("secret"));
                org.alahsan.hafizulwaqt.HwFirebaseMessagingService.registerToken(this);
                CallSyncWorker.schedule(this);
                runOnUiThread(() -> { Toast.makeText(this, "ফোন যুক্ত হয়েছে ✅", Toast.LENGTH_LONG).show(); render(); askMissing(); });
            } else {
                runOnUiThread(() -> Toast.makeText(this, "যুক্ত করা যায়নি: " + r.error(), Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    private void render() {
        if (list == null) return;
        list.removeAllViews();
        list.addView(CallUi.text(this, "ভয়েস কল সেটআপ", 24, true, Color.WHITE));
        list.addView(CallUi.text(this, CallStore.CALLER_NAME + " · " + CallStore.CALLER_ID, 15, false, Color.parseColor("#B9D4F5")));
        boolean linked = CallStore.linked(this);
        state = CallUi.text(this, linked ? "✅ এই ফোন আপনার অ্যাকাউন্টে যুক্ত" : "❌ ফোন যুক্ত নয় — পোর্টালের রুটিন সেটিংসে \"এই অ্যাপটি যুক্ত করুন\" চাপুন", 16, false, Color.WHITE);
        list.addView(state);
        boolean notify = NotificationManagerCompat.from(this).areNotificationsEnabled();
        boolean mic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        row("নোটিফিকেশন (কল বাজার জন্য)", notify, () -> {
            if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ);
            else if (Build.VERSION.SDK_INT >= 26) open(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            else open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        });
        row("মাইক্রোফোন (কলে কথা বলতে)", mic, () -> requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ));
        row("নির্ধারিত সময়ে কলের অ্যালার্ম", CallScheduler.canExact(this), () -> {
            if (Build.VERSION.SDK_INT >= 31) open(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName())));
        });
        row("লক স্ক্রিনে ফুল-স্ক্রিন কল", CallScheduler.canFullScreen(this), () -> {
            if (Build.VERSION.SDK_INT >= 34) open(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName())));
        });
        Button battery = CallUi.round(this, "ব্যাটারি অপটিমাইজেশন থেকে বাদ দিন (ঐচ্ছিক)", Color.parseColor("#33FFFFFF"));
        battery.setOnClickListener(v -> open(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        list.addView(battery, full());
        list.addView(CallUi.text(this,
                "কল দেরিতে এলে ফোনের ব্যাটারি সেটিংসও দেখুন: Xiaomi-তে Autostart চালু ও Battery saver-এ No restrictions দিন; OPPO/realme-তে Auto launch এবং Allow background activity চালু করুন; Vivo-তে Autostart ও High background power consumption অনুমতি দিন; Samsung-এ Background usage limits → Never sleeping apps-এ HAFIZUL WAQT যোগ করুন। মেনুর নাম ফোনভেদে বদলাতে পারে।",
                12, false, Color.parseColor("#B9D4F5")));
        if (linked) {
            Button sync = CallUi.round(this, "এখনই কল তালিকা হালনাগাদ করুন", CallUi.BRAND);
            sync.setOnClickListener(v -> { CallSyncWorker.now(this); Toast.makeText(this, "হালনাগাদ হচ্ছে", Toast.LENGTH_SHORT).show(); });
            list.addView(sync, full());
            Button unlink = CallUi.round(this, "এই ফোন সরিয়ে দিন", Color.parseColor("#7F1D1D"));
            unlink.setOnClickListener(v -> { CallStore.clear(this); render(); });
            list.addView(unlink, full());
        }
        Button back = CallUi.round(this, "পোর্টালে ফিরে যান", Color.parseColor("#16A34A"));
        back.setOnClickListener(v -> {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://" + BuildConfig.TWA_HOST + "/routine/settings?source=android#ai-call")).setPackage(getPackageName());
            open(i);
            finish();
        });
        list.addView(back, full());
        list.addView(CallUi.text(this, "ফোন বন্ধ থাকলে, ইন্টারনেট না থাকলে, অ্যাপ Force stop করা হলে বা নোটিফিকেশন/মাইক্রোফোনের অনুমতি বন্ধ থাকলে কল আসার নিশ্চয়তা নেই। মেসেজ ও অন্যান্য রিমাইন্ডার যথারীতি আসবে।", 12, false, Color.parseColor("#B9D4F5")));
    }

    /** Right after linking: the app asks for the call permissions itself (one system dialog). */
  private void askMissing() {
    java.util.List<String> need = new java.util.ArrayList<>();
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO);
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.POST_NOTIFICATIONS);
    if (!need.isEmpty()) {
        new AlertDialog.Builder(this)
                .setTitle("কলের জন্য অনুমতি")
                .setMessage("নোটিফিকেশন দিলে ফোনে কলের পর্দা ও রিমাইন্ডার দেখাবে। মাইক্রোফোনের অনুমতি দিলে কলে আপনার কথা শোনা যাবে। Gemini-র লাইভ কথোপকথন চালাতে ইন্টারনেটও লাগবে।")
                .setPositiveButton("অনুমতি দিন", (dialog, which) -> requestPermissions(need.toArray(new String[0]), REQ))
                .setNegativeButton("এখন নয়", (dialog, which) -> render())
                .show();
    }
    else if (!CallScheduler.canExact(this) && Build.VERSION.SDK_INT >= 31) {
            Toast.makeText(this, "নির্ধারিত সময়ে কল পেতে \"Alarms & reminders\" চালু করুন", Toast.LENGTH_LONG).show();
            open(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName())));
        }
    }

    private LinearLayout.LayoutParams full() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, CallUi.dp(this, 8), 0, 0);
        return lp;
    }

    private void row(String label, boolean ok, Runnable fix) {
        Button btn = CallUi.round(this, (ok ? "✅ " : "⚠️ ") + label + (ok ? "" : " — চালু করুন"), ok ? Color.parseColor("#1E5FAF") : Color.parseColor("#B45309"));
        btn.setEnabled(!ok);
        btn.setOnClickListener(v -> fix.run());
        list.addView(btn, full());
    }

    private void open(Intent i) {
        try { startActivity(i); } catch (Exception e) { Toast.makeText(this, "সেটিংস খোলা যায়নি", Toast.LENGTH_SHORT).show(); }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] p, int[] r) {
        render();
        if (CallStore.linked(this)) {
            CallSyncWorker.now(this);
            if (!CallScheduler.canExact(this) && Build.VERSION.SDK_INT >= 31) {
                Toast.makeText(this, "নির্ধারিত সময়ে কল পেতে \"Alarms & reminders\" চালু করুন", Toast.LENGTH_LONG).show();
                open(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName())));
            }
        }
    }
}
