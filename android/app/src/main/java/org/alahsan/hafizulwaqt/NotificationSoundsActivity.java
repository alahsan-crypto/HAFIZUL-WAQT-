package org.alahsan.hafizulwaqt;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * "Notification sounds": one button per HAFIZUL WAQT channel that opens Android's own settings
 * for it (choose the ringtone/sound, turn it off, Do Not Disturb override, pop-up). Also links to
 * battery optimisation, because some phones stop background delivery when the app is optimised.
 * Opened from the portal (hafizulwaqt://notification-sounds) or the app's long-press shortcut.
 */
public class NotificationSoundsActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        HwChannels.ensure(this);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);

        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText(R.string.soundsTitle);
        title.setTextSize(20);
        title.setPadding(0, 0, 0, pad / 2);
        list.addView(title);

        TextView hint = new TextView(this);
        hint.setText(R.string.soundsHint);
        hint.setPadding(0, 0, 0, pad);
        list.addView(hint);

        for (String id : HwChannels.ALL) {
            Button b = new Button(this);
            b.setText(HwChannels.name(this, id));
            b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            b.setOnClickListener(v -> openChannel(id));
            list.addView(b, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }

        Button battery = new Button(this);
        battery.setText(R.string.batterySettings);
        battery.setOnClickListener(v -> open(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        list.addView(battery);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(list);
        setContentView(scroll);
    }

    private void openChannel(String id) {
        Intent i;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            i = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())
                    .putExtra(Settings.EXTRA_CHANNEL_ID, id);
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
        }
        open(i);
    }

    private void open(Intent i) {
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        }
    }
}
