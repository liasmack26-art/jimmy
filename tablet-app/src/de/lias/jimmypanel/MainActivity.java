package de.lias.jimmypanel;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Jimmy-Panel: Vollbild-WebView als Startbildschirm des Fire-Tablets.
 * URL aendern per ADB:  am start -n de.lias.jimmypanel/.MainActivity --es url https://...
 * Notfall-Menue: 5x schnell oben links in die Ecke tippen.
 */
public class MainActivity extends Activity {
    static final String DEFAULT_URL = "https://jarvis-pi.tailbbb2af.ts.net/jimmy/tablet/";

    private WebView web;
    private String url;
    private String origin;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private int cornerTaps = 0;
    private long firstCornerTap = 0;
    private boolean showingError = false;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        w.setStatusBarColor(Color.BLACK);
        w.setNavigationBarColor(Color.BLACK);

        url = prefs().getString("url", DEFAULT_URL);
        takeUrl(getIntent());

        WebView.setWebContentsDebuggingEnabled(true); // chrome://inspect ueber ADB
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(6, 7, 9));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " JimmyPanel/1.0");
        web.addJavascriptInterface(new Bridge(), "JimmyPanel");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest r) {
                // Mikrofon/Kamera nur fuer die eigene Jimmy-Seite (spaeter "Hey Jimmy")
                Uri o = r.getOrigin();
                if (o != null && ours(o)) r.grant(r.getResources());
                else r.deny();
            }
        });
        setContentView(web);
        immersive();
        load();
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (takeUrl(i)) load();
    }

    private boolean takeUrl(Intent i) {
        String u = i == null ? null : i.getStringExtra("url");
        if (u == null || !u.startsWith("https://")) return false;
        url = u;
        prefs().edit().putString("url", u).apply();
        return true;
    }

    private SharedPreferences prefs() { return getSharedPreferences("panel", MODE_PRIVATE); }

    private void load() {
        Uri u = Uri.parse(url);
        origin = u.getScheme() + "://" + u.getAuthority();
        final String probe = origin + "/";
        new Thread(new Runnable() { public void run() {
            final boolean ok = CertCheck.verify(MainActivity.this, probe);
            ui.post(new Runnable() { public void run() {
                if (ok) { showingError = false; web.loadUrl(url); }
                else showError("Jimmy nicht erreichbar");
            }});
        }}).start();
    }

    private void showError(String why) {
        showingError = true;
        String html = "<html><body style='margin:0;background:#060709;color:#cfe8ff;font-family:sans-serif;"
                + "display:flex;align-items:center;justify-content:center;height:100vh'>"
                + "<div style='text-align:center'><div style='font-size:42px;font-weight:300'>" + why + "</div>"
                + "<div style='opacity:.55;margin-top:14px;font-size:20px'>Neuer Versuch in 15 Sekunden …</div></div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
        ui.removeCallbacks(retry);
        ui.postDelayed(retry, 15000);
    }

    private final Runnable retry = new Runnable() { public void run() { load(); } };

    private boolean ours(Uri u) {
        return u != null && origin.equals(u.getScheme() + "://" + u.getAuthority());
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, String u) {
            return !ours(Uri.parse(u)); // fremde Seiten nie im Panel oeffnen
        }

        @Override
        public void onReceivedSslError(WebView v, final SslErrorHandler h, final SslError e) {
            if (e.getPrimaryError() != SslError.SSL_UNTRUSTED || !ours(Uri.parse(e.getUrl()))) { h.cancel(); return; }
            if (CertCheck.matches(e.getCertificate())) { h.proceed(); return; }
            // Zertifikat evtl. gerade erneuert: einmal neu pruefen, dann entscheiden
            new Thread(new Runnable() { public void run() {
                CertCheck.verify(MainActivity.this, origin + "/");
                final boolean ok = CertCheck.matches(e.getCertificate());
                ui.post(new Runnable() { public void run() {
                    if (ok) h.proceed(); else { h.cancel(); showError("Zertifikat passt nicht"); }
                }});
            }}).start();
        }

        @Override
        public void onReceivedError(WebView v, int code, String desc, String failing) {
            if (failing != null && failing.equals(v.getUrl()) || failing != null && failing.equals(url)) showError("Keine Verbindung");
        }
    }

    /** Fuer die Seite: window.JimmyPanel.* */
    private class Bridge {
        @JavascriptInterface public String version() { return "1.1"; }

        /** Bildschirm wirklich aus (Geraeteadministrator). Wecken: Power-Taste + Wischen oder wakeAt(). */
        @JavascriptInterface public boolean screenOff() {
            android.app.admin.DevicePolicyManager dpm =
                    (android.app.admin.DevicePolicyManager) getSystemService(DEVICE_POLICY_SERVICE);
            android.content.ComponentName admin = new android.content.ComponentName(MainActivity.this, AdminReceiver.class);
            if (!dpm.isAdminActive(admin)) return false;
            dpm.lockNow();
            return true;
        }

        /** Weckt den Bildschirm zur Zeit (ms seit 1970). 0 = Wecker loeschen. */
        @JavascriptInterface public void wakeAt(double whenMs) {
            android.app.AlarmManager am = (android.app.AlarmManager) getSystemService(ALARM_SERVICE);
            android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(MainActivity.this, 1,
                    new Intent(MainActivity.this, WakeReceiver.class), android.app.PendingIntent.FLAG_UPDATE_CURRENT);
            am.cancel(pi);
            if (whenMs > System.currentTimeMillis()) am.setExact(android.app.AlarmManager.RTC_WAKEUP, (long) whenMs, pi);
        }

        /** {"battery":87,"charging":true,"admin":true} */
        @JavascriptInterface public String info() {
            Intent b = registerReceiver(null, new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int lvl = b == null ? -1 : b.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1) * 100
                    / Math.max(1, b.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, 100));
            boolean chg = b != null && b.getIntExtra(android.os.BatteryManager.EXTRA_PLUGGED, 0) != 0;
            android.app.admin.DevicePolicyManager dpm =
                    (android.app.admin.DevicePolicyManager) getSystemService(DEVICE_POLICY_SERVICE);
            boolean adm = dpm.isAdminActive(new android.content.ComponentName(MainActivity.this, AdminReceiver.class));
            return "{\"battery\":" + lvl + ",\"charging\":" + chg + ",\"admin\":" + adm + "}";
        }
        @JavascriptInterface public void reload() { ui.post(new Runnable() { public void run() { load(); } }); }
        /** 0.0 = ganz dunkel, 1.0 = hell, -1 = System */
        @JavascriptInterface public void setBrightness(final float b) {
            ui.post(new Runnable() { public void run() {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = b < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : Math.max(0.01f, Math.min(1f, b));
                getWindow().setAttributes(lp);
            }});
        }
    }

    // ---- Notfall-Menue: 5x oben links tippen ----
    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (ev.getActionMasked() == MotionEvent.ACTION_DOWN && ev.getX() < 120 && ev.getY() < 120) {
            long now = System.currentTimeMillis();
            if (now - firstCornerTap > 3000) { firstCornerTap = now; cornerTaps = 0; }
            if (++cornerTaps >= 5) { cornerTaps = 0; menu(); }
        }
        return super.dispatchTouchEvent(ev);
    }

    private void menu() {
        String[] items = {"Neu laden", "Android-Einstellungen", "Amazon-Startseite (10 min)", "Abbrechen"};
        new AlertDialog.Builder(this, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
                .setTitle("Jimmy-Panel")
                .setItems(items, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int which) {
                        if (which == 0) load();
                        else if (which == 1) { pause(); startActivity(new Intent(Settings.ACTION_SETTINGS)); }
                        else if (which == 2) {
                            pause();
                            Intent i = new Intent(Intent.ACTION_MAIN);
                            i.addCategory(Intent.CATEGORY_HOME);
                            i.setPackage("com.amazon.firelauncher");
                            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            try { startActivity(i); } catch (Exception ignored) { }
                        }
                    }
                }).show();
    }

    private void pause() { HomeWatcher.pauseUntil = System.currentTimeMillis() + 10 * 60 * 1000; }

    // ---- Vollbild ----
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        if (has) immersive();
    }

    @Override
    protected void onResume() {
        super.onResume();
        HomeWatcher.pauseUntil = 0;
        immersive();
        web.onResume();
        // Seite informieren (z. B. nach Wecken/Entsperren): window.onJimmyPanel && onJimmyPanel('resume')
        web.evaluateJavascript("window.onJimmyPanel && window.onJimmyPanel('resume')", null);
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack() && !showingError) web.goBack(); // nie die App verlassen
    }
}
