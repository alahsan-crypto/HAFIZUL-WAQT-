package bd.org.alahsan.message;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONException;

/**
 * alahsanmessage://link-device?code=XXXXXXXX (Messenger > Settings > "Link this phone"): exchanges the one-time
 * code for this phone's own device secret, then registers the FCM token so chats and calls arrive natively.
 */
public final class LinkActivity extends Activity {
    private TextView status;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        int pad = (int) (24 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);
        status = new TextView(this);
        status.setTextSize(16);
        status.setText(R.string.linking);
        Button open = new Button(this);
        open.setText(R.string.open);
        open.setOnClickListener(v -> { startActivity(MsgFirebaseService.openIntent(this, "/messages")); finish(); });
        box.addView(status);
        box.addView(open);
        setContentView(box);
        // Android 13+: native notifications need the runtime permission (the site's own prompt only covers Web Push).
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        handle(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); handle(intent); }

    private void handle(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        String code = data == null ? null : data.getQueryParameter("code");
        if (code == null || code.trim().isEmpty()) { status.setText(getString(R.string.linkFailed, "code missing")); return; }
        new Thread(() -> {
            MsgApi.Result r;
            try { r = MsgApi.post(this, "link_claim", MsgApi.deviceInfo().put("code", code)); }
            catch (JSONException e) { r = null; }
            final MsgApi.Result res = r;
            runOnUiThread(() -> {
                if (res == null || !res.ok()) { status.setText(getString(R.string.linkFailed, res == null ? "error" : res.error())); return; }
                if (!"al_ahsan_message".equals(res.body.optString("app"))) {
                    status.setText(getString(R.string.linkFailed, "this code is for the HAFIZUL WAQT app"));
                    return;
                }
                MsgApi.save(this, res.body.optString("device_id"), res.body.optString("secret"));
                MsgFirebaseService.registerToken(this);
                status.setText(BuildConfig.HAS_FIREBASE ? getString(R.string.linked) : getString(R.string.noFirebase));
            });
        }).start();
    }
}
