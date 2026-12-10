package org.alahsan.hafizulwaqt.call;

import android.content.Context;
import android.content.SharedPreferences;

import org.alahsan.hafizulwaqt.BuildConfig;

/**
 * Linked-device credentials and the API address. The device secret is issued once by the
 * voice-call Edge Function when the user links this phone from the portal; it only lets this
 * phone read and answer its own user's AI calls (never the Gemini key, which stays on the server).
 */
public final class CallStore {
    private static final String PREFS = "hw_ai_call";
    public static final String CALLER_NAME = "HAFIZUL WAQT";
    public static final String CALLER_ID = "09000000000";

    private CallStore() {}

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String apiUrl() { return BuildConfig.HW_VOICE_API; }

    public static String deviceId(Context c) { return prefs(c).getString("device_id", null); }
    public static String secret(Context c) { return prefs(c).getString("secret", null); }
    public static boolean linked(Context c) { return deviceId(c) != null && secret(c) != null; }

    public static void save(Context c, String id, String secret) {
        prefs(c).edit().putString("device_id", id).putString("secret", secret).apply();
    }

    static void clear(Context c) {
        prefs(c).edit().remove("device_id").remove("secret").remove("scheduled").apply();
    }

    /** Call ids that currently have an exact alarm (comma-separated "id@epochMillis"). */
    static String scheduled(Context c) { return prefs(c).getString("scheduled", ""); }
    static void setScheduled(Context c, String v) { prefs(c).edit().putString("scheduled", v).apply(); }

    static long lastSync(Context c) { return prefs(c).getLong("last_sync", 0); }
    static void setLastSync(Context c, long t) { prefs(c).edit().putLong("last_sync", t).apply(); }
}
