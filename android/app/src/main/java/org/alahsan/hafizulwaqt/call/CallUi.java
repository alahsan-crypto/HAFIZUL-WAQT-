package org.alahsan.hafizulwaqt.call;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Small helpers for the call screens (built in code: no extra layout libraries). */
final class CallUi {
    static final int BG = Color.parseColor("#0F2F5C");
    static final int BRAND = Color.parseColor("#4A90E2");
    private CallUi() {}

    static int dp(Activity a, int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, a.getResources().getDisplayMetrics());
    }

    /** Show over the lock screen and turn the screen on (incoming / active call). */
    static void overLockScreen(Activity a) {
        if (Build.VERSION.SDK_INT >= 27) { a.setShowWhenLocked(true); a.setTurnScreenOn(true); }
        else a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        a.getWindow().setStatusBarColor(BG);
    }

    static LinearLayout column(Activity a) {
        LinearLayout l = new LinearLayout(a);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER_HORIZONTAL);
        l.setBackgroundColor(BG);
        int p = dp(a, 24);
        l.setPadding(p, dp(a, 56), p, dp(a, 40));
        return l;
    }

    static TextView text(Activity a, String s, int sp, boolean bold, int color) {
        TextView t = new TextView(a);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(a, 4), 0, dp(a, 4));
        return t;
    }

    static Button round(Activity a, String label, int color) {
        Button b = new Button(a);
        b.setText(label);
        b.setTextColor(Color.WHITE);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setAllCaps(false);
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(a, 40));
        b.setBackground(g);
        b.setMinHeight(dp(a, 64));
        b.setPadding(dp(a, 20), 0, dp(a, 20), 0);
        return b;
    }

    static LinearLayout.LayoutParams weight(Activity a) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        lp.setMargins(dp(a, 8), dp(a, 8), dp(a, 8), dp(a, 8));
        return lp;
    }
}
