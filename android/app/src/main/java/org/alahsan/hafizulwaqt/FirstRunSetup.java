package org.alahsan.hafizulwaqt;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import java.util.ArrayList;
import java.util.List;

/**
 * First start: asks for everything the app needs in one go, then never blocks again.
 *  1. One Android permission dialog sequence for notifications (Android 13+), microphone and camera.
 *  2. The "special access" switches Android only allows on its own settings screens, one after another,
 *     each with a short explanation: exact alarms (Android 12+), full-screen call screen (Android 14+),
 *     and "no battery restriction" so reminders and calls keep working in the background.
 * Whatever the user declines is skipped; the portal's Settings can open this flow again (HwNative.openSetup()).
 */
public final class FirstRunSetup {
    public static final int REQ_PERMISSIONS = 7301;
    private static final String PREFS = "first_run_setup";
    private static final String DONE = "done_v1";
    private static final String STEP = "step";
    // Special-access steps, in order.
    private static final int STEP_RUNTIME = 0, STEP_EXACT = 1, STEP_FULLSCREEN = 2, STEP_BATTERY = 3, STEP_DONE = 4;

    private FirstRunSetup() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    public static boolean done(Context c) { return prefs(c).getBoolean(DONE, false); }

    /** Called from MainActivity.onCreate: runs once per install. */
    public static void startIfNeeded(AppCompatActivity a) {
        if (done(a)) return;
        start(a);
    }

    /** Starts (again) from the beginning: runtime permissions, then the special-access screens. */
    public static void start(AppCompatActivity a) {
        prefs(a).edit().putInt(STEP, STEP_RUNTIME).putBoolean("waiting", false).apply();
        String[] missing = missingRuntime(a);
        if (missing.length == 0) { next(a, STEP_EXACT); return; }
        new AlertDialog.Builder(a)
                .setTitle(R.string.setupTitle)
                .setMessage(R.string.setupRuntime)
                .setCancelable(false)
                .setPositiveButton(R.string.setupAllow, (d, w) -> ActivityCompat.requestPermissions(a, missing, REQ_PERMISSIONS))
                .setNegativeButton(R.string.setupLater, (d, w) -> next(a, STEP_EXACT))
                .show();
    }

    /** MainActivity.onRequestPermissionsResult forwards here. */
    public static void onPermissionsResult(AppCompatActivity a, int requestCode) {
        if (requestCode == REQ_PERMISSIONS) next(a, STEP_EXACT);
    }

    /** MainActivity.onResume: continue after the user comes back from a settings screen. */
    public static void onResume(AppCompatActivity a) {
        SharedPreferences p = prefs(a);
        if (!p.getBoolean("waiting", false)) return;
        p.edit().putBoolean("waiting", false).apply();
        next(a, p.getInt(STEP, STEP_DONE) + 1);
    }

    private static void next(AppCompatActivity a, int step) {
        for (int s = step; s < STEP_DONE; s++) {
            Intent i = settingsFor(a, s);
            if (i == null) continue;
            final int at = s;
            final Intent intent = i;
            new AlertDialog.Builder(a)
                    .setTitle(R.string.setupTitle)
                    .setMessage(s == STEP_EXACT ? R.string.setupExact : s == STEP_FULLSCREEN ? R.string.setupFullScreen : R.string.setupBattery)
                    .setCancelable(false)
                    .setPositiveButton(R.string.setupOpen, (d, w) -> {
                        prefs(a).edit().putInt(STEP, at).putBoolean("waiting", true).apply();
                        try { a.startActivity(intent); }
                        catch (Exception e) { prefs(a).edit().putBoolean("waiting", false).apply(); next(a, at + 1); }
                    })
                    .setNegativeButton(R.string.setupSkip, (d, w) -> next(a, at + 1))
                    .show();
            return;
        }
        prefs(a).edit().putInt(STEP, STEP_DONE).putBoolean(DONE, true).apply();
    }

    /** The settings screen for a special-access step, or null when it is already allowed / not needed. */
    @SuppressLint("BatteryLife")
    private static Intent settingsFor(Context c, int step) {
        Uri pkg = Uri.parse("package:" + c.getPackageName());
        if (step == STEP_EXACT && !canExactAlarm(c) && Build.VERSION.SDK_INT >= 31) {
            return new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg);
        }
        if (step == STEP_FULLSCREEN && !canFullScreen(c) && Build.VERSION.SDK_INT >= 34) {
            return new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg);
        }
        if (step == STEP_BATTERY && !batteryUnrestricted(c)) {
            return new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg);
        }
        return null;
    }

    static String[] missingRuntime(Context c) {
        List<String> want = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33) want.add(Manifest.permission.POST_NOTIFICATIONS);
        want.add(Manifest.permission.RECORD_AUDIO);
        want.add(Manifest.permission.CAMERA);
        List<String> missing = new ArrayList<>();
        for (String p : want) if (ContextCompat.checkSelfPermission(c, p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        return missing.toArray(new String[0]);
    }

    static boolean granted(Context c, String permission) {
        return ContextCompat.checkSelfPermission(c, permission) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean notificationsOn(Context c) { return NotificationManagerCompat.from(c).areNotificationsEnabled(); }

    static boolean canExactAlarm(Context c) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager am = c.getSystemService(AlarmManager.class);
        return am != null && am.canScheduleExactAlarms();
    }

    static boolean canFullScreen(Context c) {
        if (Build.VERSION.SDK_INT < 34) return true;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        return nm != null && nm.canUseFullScreenIntent();
    }

    static boolean batteryUnrestricted(Context c) {
        PowerManager pm = c.getSystemService(PowerManager.class);
        return pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName());
    }
}
