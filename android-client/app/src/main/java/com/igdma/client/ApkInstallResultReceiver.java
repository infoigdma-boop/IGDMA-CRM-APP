package com.igdma.client;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/**
 * Receives Android PackageInstaller session results so iClient can prompt
 * the system confirmation dialog cleanly and report exact install outcomes
 * (including signature conflicts or user cancellations) back to the UI.
 */
public class ApkInstallResultReceiver extends BroadcastReceiver {

    static final String ACTION_INSTALL_RESULT = "com.igdma.client.ACTION_APK_INSTALL_RESULT";
    static final String ACTION_UI_INSTALL_FEEDBACK = "com.igdma.client.ACTION_UI_INSTALL_FEEDBACK";
    static final String EXTRA_UI_STATUS = "extra_ui_status";
    static final String EXTRA_UI_MESSAGE = "extra_ui_message";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String rawMsg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);

        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmIntent = getConfirmIntent(intent);
            if (confirmIntent != null) {
                confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(confirmIntent);
                    sendUiFeedback(
                        context,
                        "confirming",
                        "Tap \"Update\" in the Android prompt to finish applying the new version."
                    );
                    return;
                } catch (Exception e) {
                    sendUiFeedback(
                        context,
                        "error",
                        "Could not open Android update prompt. Tap \"Open Downloaded APK\" below."
                    );
                    return;
                }
            }
            sendUiFeedback(
                context,
                "error",
                "Missing confirmation intent from Android installer. Tap \"Open Downloaded APK\" below."
            );
            return;
        }

        if (status == PackageInstaller.STATUS_SUCCESS) {
            sendUiFeedback(context, "installing", "Update installed! Reopening iClient...");
            return;
        }

        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            sendUiFeedback(context, "cancelled", "Update was cancelled. You can tap Update again anytime.");
            return;
        }

        if (status == PackageInstaller.STATUS_FAILURE_CONFLICT) {
            sendUiFeedback(
                context,
                "error",
                "Signing certificate mismatch: your installed APK uses a different signing key than this update. Uninstall the old iClient once, then install the new APK."
            );
            return;
        }

        if (status == PackageInstaller.STATUS_FAILURE_STORAGE) {
            sendUiFeedback(context, "error", "Not enough free device storage to install this update.");
            return;
        }

        if (status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE
            || status == PackageInstaller.STATUS_FAILURE_INVALID) {
            sendUiFeedback(
                context,
                "error",
                "This APK could not replace your installed version ("
                    + (rawMsg != null && !rawMsg.isEmpty() ? rawMsg : "version or package conflict")
                    + "). Tap \"Open Downloaded APK\" or reinstall the latest build."
            );
            return;
        }

        String fallbackMsg = rawMsg != null && !rawMsg.isEmpty()
            ? "Android installer error: " + rawMsg
            : "Android installer could not apply the update automatically. Tap \"Open Downloaded APK\" below.";
        sendUiFeedback(context, "error", fallbackMsg);
    }

    @SuppressWarnings("deprecation")
    private static Intent getConfirmIntent(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
        }
        return intent.getParcelableExtra(Intent.EXTRA_INTENT);
    }

    private static void sendUiFeedback(Context context, String status, String message) {
        Intent uiIntent = new Intent(ACTION_UI_INSTALL_FEEDBACK);
        uiIntent.setPackage(context.getPackageName());
        uiIntent.putExtra(EXTRA_UI_STATUS, status);
        uiIntent.putExtra(EXTRA_UI_MESSAGE, message);
        context.sendBroadcast(uiIntent);
    }
}
