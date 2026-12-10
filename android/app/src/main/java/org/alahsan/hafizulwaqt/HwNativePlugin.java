package org.alahsan.hafizulwaqt;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import org.alahsan.hafizulwaqt.call.CallApi;
import org.alahsan.hafizulwaqt.call.CallStore;
import org.alahsan.hafizulwaqt.call.CallSyncWorker;
import org.json.JSONObject;

/**
 * Bridge between the portal page and this app's native side (window.Capacitor.Plugins.HwNative).
 * The page uses it to link this phone to the signed-in account automatically (no manual "link this phone"
 * step), to show the permission state, and to reopen the first-run permission flow.
 */
@CapacitorPlugin(name = "HwNative")
public class HwNativePlugin extends Plugin {

    @PluginMethod
    public void getStatus(PluginCall call) {
        android.content.Context c = getContext();
        JSObject r = new JSObject();
        r.put("app", "hafizul_waqt");
        r.put("version", BuildConfig.VERSION_NAME);
        r.put("linked", CallStore.linked(c));
        r.put("firebase", !BuildConfig.FIREBASE_APP_ID.isEmpty());
        r.put("notifications", FirstRunSetup.notificationsOn(c));
        r.put("microphone", FirstRunSetup.granted(c, Manifest.permission.RECORD_AUDIO));
        r.put("camera", FirstRunSetup.granted(c, Manifest.permission.CAMERA));
        r.put("exactAlarm", FirstRunSetup.canExactAlarm(c));
        r.put("fullScreen", FirstRunSetup.canFullScreen(c));
        r.put("batteryUnrestricted", FirstRunSetup.batteryUnrestricted(c));
        r.put("setupDone", FirstRunSetup.done(c));
        call.resolve(r);
    }

    /** Claims a one-time link code made by the voice-call function for the signed-in user. */
    @PluginMethod
    public void link(PluginCall call) {
        String code = call.getString("code", "");
        if (code == null || code.trim().isEmpty()) { call.reject("code missing"); return; }
        new Thread(() -> {
            try {
                CallApi.Result r = CallApi.post(getContext(), "link_claim", CallApi.deviceInfo().put("code", code.trim()));
                JSONObject body = r.body;
                if (!r.ok() || body.optString("device_id").isEmpty() || body.optString("secret").isEmpty()) { call.reject(r.error()); return; }
                if ("al_ahsan_message".equals(body.optString("app"))) { call.reject("this code is for AL AHSAN MESSAGE"); return; }
                CallStore.save(getContext(), body.optString("device_id"), body.optString("secret"));
                HwFirebaseMessagingService.registerToken(getContext());
                CallSyncWorker.schedule(getContext());
                CallSyncWorker.now(getContext());
                JSObject ok = new JSObject();
                ok.put("ok", true);
                call.resolve(ok);
            } catch (JSONException e) {
                call.reject("error");
            }
        }).start();
    }

    /** Opens the first-run permission flow again (from the portal's Settings). */
    @PluginMethod
    public void openSetup(PluginCall call) {
        getActivity().runOnUiThread(() -> FirstRunSetup.start(getActivity()));
        call.resolve();
    }

    /** Android's battery optimisation list, for phones that still stop background work. */
    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try { getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
        catch (Exception e) { openAppDetails(); }
        call.resolve();
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) { openAppDetails(); call.resolve(); }

    private void openAppDetails() {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())));
        } catch (Exception ignored) { }
    }

    /** Re-read upcoming AI calls now (a reminder saved minutes before its start). */
    @PluginMethod
    public void syncCalls(PluginCall call) {
        if (CallStore.linked(getContext())) CallSyncWorker.now(getContext());
        call.resolve();
    }

    /** Android ringtone / sound per notification kind (prayer, routine, messages, calls ...). */
    @PluginMethod
    public void openNotificationSounds(PluginCall call) {
        getActivity().startActivity(new Intent(getContext(), NotificationSoundsActivity.class));
        call.resolve();
    }

    /** Native call setup screen (link state, permissions, phone-specific battery advice). */
    @PluginMethod
    public void openCallSetup(PluginCall call) {
        getActivity().startActivity(new Intent(getContext(), org.alahsan.hafizulwaqt.call.CallSetupActivity.class));
        call.resolve();
    }

}
