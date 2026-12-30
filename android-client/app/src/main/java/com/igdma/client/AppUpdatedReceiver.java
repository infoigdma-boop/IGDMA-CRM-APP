package com.igdma.client;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Triggered by Android immediately after iClient APK replaces itself.
 * Marks the updated version so MainActivity clears WebView cache on launch,
 * tries to auto-reopen iClient with the new changes, and posts a tap-to-open
 * notification as a reliable fallback on strict Android 14+ devices.
 */
public class AppUpdatedReceiver extends BroadcastReceiver {

    static final String PREFS_NAME = "iclient_prefs";
    static final String PREF_JUST_UPDATED_VERSION = "just_updated_version";
    static final String PREF_JUST_UPDATED_CODE = "just_updated_code";
    static final String EXTRA_JUST_UPDATED = "extra_just_updated";
    static final int UPDATE_NOTIFICATION_ID = 2048;
    static final int UPDATED_NOTIFICATION_ID = 2049;
    private static final String UPDATE_CHANNEL_ID = "iclient_updates";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;

        String versionName = "";
        long versionCode = 0L;
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            if (info.versionName != null) {
                versionName = info.versionName.trim();
            }
            versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
        } catch (Exception ignored) {
            // Keep defaults
        }

        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(PREF_JUST_UPDATED_VERSION, versionName.isEmpty() ? "latest" : versionName)
            .putLong(PREF_JUST_UPDATED_CODE, versionCode)
            .apply();

        try {
            NotificationManagerCompat.from(context).cancel(UPDATE_NOTIFICATION_ID);
        } catch (Exception ignored) {
            // Ignore
        }

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setAction(Intent.ACTION_MAIN);
        launchIntent.addCategory(Intent.CATEGORY_LAUNCHER);
        launchIntent.putExtra(EXTRA_JUST_UPDATED, true);
        launchIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TASK
                | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
        );

        postUpdatedNotification(context, versionName, launchIntent);

        try {
            context.startActivity(launchIntent);
        } catch (Exception ignored) {
            // On Android 14+ OEMs that block background startActivity, the high-priority notification handles 1-tap launch.
        }
    }

    private void postUpdatedNotification(Context context, String versionName, Intent launchIntent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    NotificationChannel ch = new NotificationChannel(
                        UPDATE_CHANNEL_ID,
                        "iClient App Updates",
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    nm.createNotificationChannel(ch);
                }
            }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pendingIntent = PendingIntent.getActivity(
                context,
                UPDATED_NOTIFICATION_ID,
                launchIntent,
                flags
            );

            String label = versionName.isEmpty() ? "latest version" : "v" + versionName;
            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, UPDATE_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_iclient)
                .setContentTitle("iClient Updated to " + label)
                .setContentText("Tap to open iClient with the latest changes.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent);

            NotificationManagerCompat.from(context).notify(UPDATED_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Notification permission missing
        } catch (Exception ignored) {
            // Never crash receiver
        }
    }
}
