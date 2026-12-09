package org.alahsan.hafizulwaqt.call;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.TimeZone;
import java.util.HashSet;
import java.util.Set;

/**
 * Keeps one exact alarm per upcoming AI call (one minute before the task, as planned by the
 * server's existing reminder engine). The server stays the single scheduler: this phone only
 * mirrors its "scheduled" calls so it can ring on time even in Doze, and the dispatcher's own
 * ring at the same minute is idempotent (hw_voice_ring), so a call never rings twice.
 */
public final class CallScheduler {
    private static final String TAG = "HwCallScheduler";
    private CallScheduler() {}

    /** Fetch upcoming calls and (re)arm alarms. Blocking; call from a worker thread. */
    public static boolean sync(Context c) {
        if (!CallStore.linked(c)) return false;
        try {
            JSONObject info = CallApi.deviceInfo()
                    .put("can_exact_alarm", canExact(c))
                    .put("can_full_screen", canFullScreen(c))
                    .put("can_notify", NotificationManagerCompat.from(c).areNotificationsEnabled());
            CallApi.post(c, "device_update", info);
        } catch (JSONException ignored) { }
        CallApi.Result r = CallApi.post(c, "upcoming", null);
        if (!r.ok()) { Log.w(TAG, "upcoming failed: " + r.error()); return false; }
        JSONArray calls = r.body.optJSONArray("calls");
        Set<String> want = new HashSet<>();
        StringBuilder keep = new StringBuilder();
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        for (int i = 0; calls != null && i < calls.length(); i++) {
            JSONObject call = calls.optJSONObject(i);
            if (call == null) continue;
            String id = call.optString("id");
            long at;
            at = parseIso(call.optString("scheduled_at"));
            if (at <= 0) continue;
            if ("ringing".equals(call.optString("status"))) {
                // Already ringing (e.g. phone was asleep at the minute): show it now.
                IncomingCall.ring(c, id, call.optString("title"));
                continue;
            }
            want.add(id);
            if (keep.length() > 0) keep.append(',');
            keep.append(id).append('@').append(at);
            arm(c, am, id, call.optString("title"), Math.max(at, System.currentTimeMillis() + 1000));
        }
        // Cancel alarms for calls that were removed, switched off or rescheduled away.
        for (String entry : CallStore.scheduled(c).split(",")) {
            if (entry.isEmpty()) continue;
            String id = entry.split("@")[0];
            if (!want.contains(id)) am.cancel(alarmIntent(c, id, null));
        }
        CallStore.setScheduled(c, keep.toString());
        CallStore.setLastSync(c, System.currentTimeMillis());
        return true;
    }

    /** "2026-12-16T01:00:00+00:00" / "...Z" / with fractions -> epoch ms (Android 6+ without java.time). */
    static long parseIso(String s) {
        if (s == null || s.length() < 19) return -1;
        try {
            String base = s.substring(0, 19);
            String rest = s.substring(19).replaceAll("^\\.\\d+", "");
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            long t = f.parse(base).getTime();
            if (rest.isEmpty() || rest.equals("Z")) return t;
            int sign = rest.charAt(0) == '-' ? -1 : 1;
            String[] hm = rest.substring(1).split(":");
            long off = (Long.parseLong(hm[0]) * 60 + (hm.length > 1 ? Long.parseLong(hm[1]) : 0)) * 60000L;
            return t - sign * off;
        } catch (Exception e) {
            return -1;
        }
    }

    static PendingIntent alarmIntent(Context c, String id, String title) {
        Intent i = new Intent(c, CallAlarmReceiver.class).setAction("org.alahsan.hafizulwaqt.AI_CALL_ALARM")
                .setData(android.net.Uri.parse("hwcall://alarm/" + id)).putExtra("call_id", id);
        if (title != null) i.putExtra("title", title);
        return PendingIntent.getBroadcast(c, id.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void arm(Context c, AlarmManager am, String id, String title, long at) {
        PendingIntent pi = alarmIntent(c, id, title);
        try {
            if (canExact(c)) {
                // setAlarmClock is exempt from Doze and fires on the minute.
                PendingIntent show = PendingIntent.getActivity(c, 0, c.getPackageManager().getLaunchIntentForPackage(c.getPackageName()), PendingIntent.FLAG_IMMUTABLE);
                am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), pi);
            } else if (Build.VERSION.SDK_INT >= 23) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi); // may be a few minutes late
            } else {
                am.set(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    public static boolean canExact(Context c) {
        if (Build.VERSION.SDK_INT < 31) return true;
        return ((AlarmManager) c.getSystemService(Context.ALARM_SERVICE)).canScheduleExactAlarms();
    }

    public static boolean canFullScreen(Context c) {
        if (Build.VERSION.SDK_INT < 34) return true;
        return ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).canUseFullScreenIntent();
    }
}
