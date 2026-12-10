package org.alahsan.hafizulwaqt;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebSettings;

import androidx.annotation.NonNull;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;

/**
 * The app's only screen: the portal in this app's OWN WebView (Capacitor), not in Chrome. No Trusted Web
 * Activity and no Custom Tab is used. Native parts (FCM notifications, incoming AI calls, prayer and reminder alarms) live in this APK and
 * talk to the page through the HwNative Capacitor plugin.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(HwNativePlugin.class);
        config = new CapConfig.Builder(this)
                .setServerUrl("https://" + BuildConfig.WEB_HOST)
                .setStartPath(startPath(getIntent()))
                // Login stays inside the app: Supabase auth and GitHub / Google sign-in pages.
                .setAllowNavigation(new String[]{"*.supabase.co", "github.com", "*.github.com", "accounts.google.com"})
                // The page knows it runs in this app (no Web Push / service worker there; FCM is used instead).
                .setAppendedUserAgentString("HafizulWaqtApp/1")
                .setErrorPath("offline.html")
                .setBackgroundColor("#ffffff")
                .setAndroidScheme("https")
                .create();
        super.onCreate(savedInstanceState);
        WebSettings s = getBridge().getWebView().getSettings();
        s.setMediaPlaybackRequiresUserGesture(false); // ringtones and the AI's voice start without an extra tap
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        FirstRunSetup.startIfNeeded(this);
    }

    /** A notification tap or portal link: open that page of the portal in the running app. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null || getBridge() == null) return;
        Uri u = intent.getData();
        if (u != null && "https".equals(u.getScheme()) && BuildConfig.WEB_HOST.equals(u.getHost()) && intent != getIntent()) {
            getBridge().getWebView().loadUrl(u.toString());
        }
        setIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        FirstRunSetup.onResume(this);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        FirstRunSetup.onPermissionsResult(this, requestCode);
    }

    /** Cold start from a notification: start straight on that page instead of the home page. */
    private static String startPath(Intent intent) {
        Uri u = intent == null ? null : intent.getData();
        if (u != null && "https".equals(u.getScheme()) && BuildConfig.WEB_HOST.equals(u.getHost()) && u.getPath() != null) {
            String q = u.getEncodedQuery();
            return u.getEncodedPath() + (q == null ? "" : "?" + q);
        }
        return BuildConfig.START_PATH;
    }
}
