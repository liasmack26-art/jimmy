package de.lias.jimmypanel;

import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.view.accessibility.AccessibilityEvent;

/**
 * Fire OS laesst den Amazon-Launcher ohne Root nicht abschalten.
 * Dieser Bedienungshilfe-Dienst sieht nur Fenster von com.amazon.firelauncher
 * (siehe res/xml/home_watcher.xml) und holt sofort Jimmy nach vorn.
 * Ausnahme: kurz nach "Amazon-Startseite" im Notfall-Menue (Pause).
 */
public class HomeWatcher extends AccessibilityService {
    static long pauseUntil = 0;

    @Override
    public void onAccessibilityEvent(AccessibilityEvent e) {
        if (e == null || e.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence pkg = e.getPackageName();
        if (pkg == null || !"com.amazon.firelauncher".contentEquals(pkg)) return;
        if (System.currentTimeMillis() < pauseUntil) return;
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        startActivity(i);
    }

    @Override
    public void onInterrupt() { }
}
