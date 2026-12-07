package de.lias.jimmypanel;

import android.app.admin.DeviceAdminReceiver;

/** Nur fuer "Bildschirm aus" (lockNow). Aktivieren per ADB: dpm set-active-admin de.lias.jimmypanel/.AdminReceiver */
public class AdminReceiver extends DeviceAdminReceiver { }
