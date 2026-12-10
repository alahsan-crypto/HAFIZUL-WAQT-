package org.alahsan.hafizulwaqt.call;

import android.content.Context;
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

import org.alahsan.hafizulwaqt.BuildConfig;

/** Blocking JSON calls to the voice-call Edge Function (run off the main thread). */
public final class CallApi {
    private CallApi() {}

    public static final class Result {
        public final int status;
        public final JSONObject body;
        Result(int status, JSONObject body) { this.status = status; this.body = body; }
        public boolean ok() { return status >= 200 && status < 300 && body.optBoolean("ok", false); }
        public String error() { return body.optString("error", "HTTP " + status); }
    }

    public static Result post(Context c, String action, JSONObject args) {
        JSONObject req = args == null ? new JSONObject() : args;
        HttpURLConnection con = null;
        try {
            req.put("action", action);
            con = (HttpURLConnection) new URL(CallStore.apiUrl()).openConnection();
            con.setConnectTimeout(15000);
            con.setReadTimeout(20000);
            con.setRequestMethod("POST");
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type", "application/json");
            String id = CallStore.deviceId(c), secret = CallStore.secret(c);
            if (id != null && secret != null && !"link_claim".equals(action)) {
                con.setRequestProperty("x-hw-device", id);
                con.setRequestProperty("x-hw-device-secret", secret);
            }
            try (OutputStream os = con.getOutputStream()) { os.write(req.toString().getBytes(StandardCharsets.UTF_8)); }
            int status = con.getResponseCode();
            InputStream is = status >= 400 ? con.getErrorStream() : con.getInputStream();
            String text = is == null ? "{}" : read(is);
            JSONObject body;
            try { body = new JSONObject(text); } catch (JSONException e) { body = new JSONObject().put("error", "bad response"); }
            // Device removed in the portal (or the secret is wrong): forget it, the user links again.
            if (status == 401 && body.optBoolean("relink", false)) CallStore.clear(c);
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
                .put("app_version", BuildConfig.VERSION_NAME).put("os_version", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
    }

    private static String read(InputStream is) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toString("UTF-8");
    }
}
