package de.lias.jimmypanel;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;

/** Weckt den Bildschirm zur geplanten Zeit (Ende Nacht-Block) und holt Jimmy nach vorn. */
public class WakeReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent in) {
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        @SuppressWarnings("deprecation")
        PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.FULL_WAKE_LOCK
                | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE, "jimmy:wake");
        wl.acquire(10000);
        Intent i = new Intent(c, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        i.putExtra("woke", true);
        c.startActivity(i);
    }
}
