package bd.org.alahsan.message;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Linked-phone credentials and blocking calls to the shared voice-call Edge Function (run off the main thread).
 * The device secret only lets this phone report its push token and decline its own user's Messenger calls;
 * reading messages always happens in the signed-in site inside the app.
 */
public final class MsgApi {
    private static final String PREFS = "al_ahsan_message_device";
    private MsgApi() {}

    static SharedPreferences prefs(Context c) { return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    public static String deviceId(Context c) { return prefs(c).getString("device_id", null); }
    public static String secret(Context c) { return prefs(c).getString("secret", null); }
    public static boolean linked(Context c) { return deviceId(c) != null && secret(c) != null; }
    static void save(Context c, String id, String s) { prefs(c).edit().putString("device_id", id).putString("secret", s).apply(); }
    static void clear(Context c) { prefs(c).edit().clear().apply(); }

    public static final class Result {
        public final int status; public final JSONObject body;
        Result(int status, JSONObject body) { this.status = status; this.body = body; }
        public boolean ok() { return status >= 200 && status < 300 && body.optBoolean("ok", false); }
        public String error() { return body.optString("error", "HTTP " + status); }
    }

    public static Result post(Context c, String action, JSONObject args) {
        HttpURLConnection con = null;
        try {
            JSONObject req = args == null ? new JSONObject() : args;
            req.put("action", action);
            con = (HttpURLConnection) new URL(BuildConfig.HW_VOICE_API).openConnection();
            con.setConnectTimeout(15000);
            con.setReadTimeout(20000);
            con.setRequestMethod("POST");
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type", "application/json");
            String id = deviceId(c), s = secret(c);
            if (id != null && s != null && !"link_claim".equals(action)) {
                con.setRequestProperty("x-hw-device", id);
                con.setRequestProperty("x-hw-device-secret", s);
            }
            try (OutputStream os = con.getOutputStream()) { os.write(req.toString().getBytes(StandardCharsets.UTF_8)); }
            int status = con.getResponseCode();
            InputStream is = status >= 400 ? con.getErrorStream() : con.getInputStream();
            String text = is == null ? "{}" : read(is);
            JSONObject body;
            try { body = new JSONObject(text); } catch (JSONException e) { body = new JSONObject().put("error", "bad response"); }
            if (status == 401 && body.optBoolean("relink", false)) clear(c);
            return new Result(status, body);
        } catch (IOException | JSONException e) {
            JSONObject b = new JSONObject();
            try { b.put("ok", false).put("error", "network: " + e.getMessage()); } catch (JSONException ignored) { }
            return new Result(0, b);
        } finally {
            if (con != null) con.disconnect();
        }
    }

    public static JSONObject deviceInfo() throws JSONException {
        return new JSONObject().put("model", Build.MANUFACTURER + " " + Build.MODEL)
                .put("app_version", BuildConfig.VERSION_NAME)
                .put("os_version", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
    }

    private static String read(InputStream is) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toString("UTF-8");
    }
}
