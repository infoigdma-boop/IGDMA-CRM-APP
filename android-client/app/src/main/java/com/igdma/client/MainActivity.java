package com.igdma.client;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.SystemClock;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.Settings;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import androidx.webkit.WebViewAssetLoader;

import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {

    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + APP_HOST + "/index.html";
    private static final String UPDATE_CHANNEL_ID = "iclient_updates";
    private static final String ALERTS_CHANNEL_ID = "iclient_alerts";
    private static final int UPDATE_NOTIFICATION_ID = 2048;
    private static final int REQ_POST_NOTIFICATIONS = 1042;
    private static final String PREFS_NAME = "iclient_prefs";
    private static final String PREF_LAST_NOTIFIED_VERSION = "last_notified_update_version";
    private static final String PREF_NOTIFIED_ALERT_IDS = "notified_alert_ids_csv";
    private static final String PREF_ASKED_NOTIF_PERM = "asked_post_notifications";
    private static final String PREF_LAST_LAUNCHED_VERSION_CODE = "last_launched_version_code";
    private static final String EXTRA_NAV_TAB = "extra_nav_tab";
    private static final int MAX_REMEMBERED_ALERT_IDS = 60;
    private static final int MAX_PENDING_ALERTS = 3;

    private static final class PendingAlert {
        final String id;
        final String title;
        final String body;
        final String linkTab;
        final String priority;

        PendingAlert(String id, String title, String body, String linkTab, String priority) {
            this.id = id;
            this.title = title;
            this.body = body;
            this.linkTab = linkTab;
            this.priority = priority;
        }
    }

    private WebView webView;
    private LinearLayout offlineOverlay;
    private ValueCallback<Uri[]> filePathCallback;
    private CancellationSignal googleAuthCancellation;
    private byte[] pendingExportBytes;
    private String pendingEmailSignInLink;
    private String pendingNavTab;
    private String pendingJustUpdatedVersion;
    private String pendingUpdateVersion;
    private String pendingUpdateUrl;
    private long activeApkDownloadId = -1L;
    private String activeApkDownloadUrl;
    private File activeApkTargetFile;
    private File pendingInstallApkFile;
    private File lastDownloadedApkFile;
    private BroadcastReceiver apkDownloadReceiver;
    private BroadcastReceiver uiInstallFeedbackReceiver;
    private ExecutorService apkDownloadExecutor;
    private volatile boolean apkDownloadInProgress = false;
    private final List<PendingAlert> pendingAppAlerts = new ArrayList<>();
    private boolean pageReady = false;
    private long lastBackPressAt = 0L;
    private boolean mainFrameError = false;

    private final ActivityResultLauncher<Intent> unknownSourcesLauncher =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (pendingInstallApkFile != null && pendingInstallApkFile.exists()) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                    File ready = pendingInstallApkFile;
                    pendingInstallApkFile = null;
                    installWithPackageInstallerSession(ready);
                } else {
                    dispatchApkUpdateStatus(
                        "permission_required",
                        "Enable \"Install unknown apps\" for iClient to install updates inside the app."
                    );
                }
            }
        });

    private final ActivityResultLauncher<Intent> fileChooserLauncher =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                Intent data = result.getData();
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        });

    private final ActivityResultLauncher<Intent> exportFileLauncher =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            byte[] payload = pendingExportBytes;
            pendingExportBytes = null;
            if (payload == null) return;
            if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                Uri dest = result.getData().getData();
                if (dest != null) {
                    try (OutputStream out = getContentResolver().openOutputStream(dest)) {
                        if (out != null) {
                            out.write(payload);
                            out.flush();
                            Toast.makeText(this, "Saved to device", Toast.LENGTH_SHORT).show();
                            return;
                        }
                    } catch (Exception e) {
                        Toast.makeText(this, "Could not save file", Toast.LENGTH_SHORT).show();
                    }
                }
            }
        });

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        ensureNotificationChannels();
        ensureUiInstallFeedbackReceiver();
        checkAndHandlePostUpdateLaunch();
        requestNotificationPermissionOnce();
        captureIncomingIntent(getIntent(), false);
        applySystemBarsTheme(false);

        FrameLayout root = new FrameLayout(this);
        root.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.setBackgroundColor(Color.parseColor("#F8FAFC"));

        webView = new WebView(this);
        if (pendingJustUpdatedVersion != null) {
            webView.clearCache(true);
        }
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webView.setBackgroundColor(Color.parseColor("#F8FAFC"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        offlineOverlay = buildOfflineOverlay();
        offlineOverlay.setVisibility(View.GONE);

        root.addView(webView);
        root.addView(offlineOverlay);
        setContentView(root);

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
            .setDomain(APP_HOST)
            .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setMediaPlaybackRequiresUserGesture(false);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new IClientBridge(), "iClientAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (url != null && APP_HOST.equalsIgnoreCase(url.getHost())) {
                    return assetLoader.shouldInterceptRequest(url);
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String host = uri.getHost();
                if (APP_HOST.equalsIgnoreCase(host)) {
                    return false;
                }
                openExternalUri(uri);
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageReady = true;
                if (!mainFrameError && offlineOverlay != null) {
                    offlineOverlay.setVisibility(View.GONE);
                }
                dispatchPendingEmailLink();
                dispatchPendingNavTab();
                dispatchPendingJustUpdated();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    mainFrameError = true;
                    showOfflineOverlay();
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                WebView webView,
                ValueCallback<Uri[]> filePathCallback,
                FileChooserParams fileChooserParams
            ) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;
                try {
                    Intent intent = fileChooserParams.createIntent();
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    fileChooserLauncher.launch(intent);
                    return true;
                } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    return false;
                }
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(
                String url,
                String userAgent,
                String contentDisposition,
                String mimetype,
                long contentLength
            ) {
                if (url == null) return;
                if (url.startsWith("data:")) {
                    handleDataUriDownload(url, mimetype);
                } else if (url.startsWith("https://") || url.startsWith("http://")) {
                    openExternalUri(Uri.parse(url));
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (offlineOverlay != null && offlineOverlay.getVisibility() == View.VISIBLE) {
                    confirmExitOrFinish();
                    return;
                }
                if (webView == null) {
                    finish();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return window.__iClientBack?String(window.__iClientBack()):'pass';}catch(e){return 'pass';}})()",
                    result -> {
                        if (result != null && result.contains("handled")) {
                            return;
                        }
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            confirmExitOrFinish();
                        }
                    }
                );
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else if (isNetworkConnected()) {
            webView.loadUrl(START_URL);
        } else {
            // AssetLoader works offline for local bundle, but show reload banner if auth sync requires network
            webView.loadUrl(START_URL);
        }
    }

    private LinearLayout buildOfflineOverlay() {
        int pad = dp(24);
        LinearLayout container = new LinearLayout(this);
        container.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        container.setOrientation(LinearLayout.VERTICAL);
        container.setGravity(Gravity.CENTER);
        container.setBackgroundColor(Color.parseColor("#F8FAFC"));
        container.setPadding(pad, pad, pad, pad);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(24), dp(28), dp(24), dp(24));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.WHITE);
        cardBg.setCornerRadius(dp(20));
        cardBg.setStroke(dp(1), Color.parseColor("#E2E8F0"));
        card.setBackground(cardBg);

        TextView badge = new TextView(this);
        badge.setText("iClient");
        badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        badge.setTypeface(Typeface.DEFAULT_BOLD);
        badge.setTextColor(Color.WHITE);
        badge.setPadding(dp(16), dp(8), dp(16), dp(8));
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setColor(Color.parseColor("#0F172A"));
        badgeBg.setCornerRadius(dp(12));
        badge.setBackground(badgeBg);

        TextView title = new TextView(this);
        title.setText(R.string.offline_title);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(Color.parseColor("#0F172A"));
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        titleLp.topMargin = dp(18);
        title.setLayoutParams(titleLp);

        TextView msg = new TextView(this);
        msg.setText(R.string.offline_message);
        msg.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        msg.setTextColor(Color.parseColor("#475569"));
        msg.setGravity(Gravity.CENTER);
        msg.setLineSpacing(0f, 1.35f);
        LinearLayout.LayoutParams msgLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        msgLp.topMargin = dp(10);
        msg.setLayoutParams(msgLp);

        Button retryBtn = new Button(this);
        retryBtn.setText(R.string.offline_retry);
        retryBtn.setAllCaps(false);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        retryBtn.setTypeface(Typeface.DEFAULT_BOLD);
        retryBtn.setTextColor(Color.WHITE);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.parseColor("#0F172A"));
        btnBg.setCornerRadius(dp(12));
        retryBtn.setBackground(btnBg);
        retryBtn.setMinimumHeight(dp(48));
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(48)
        );
        btnLp.topMargin = dp(20);
        retryBtn.setLayoutParams(btnLp);
        retryBtn.setOnClickListener(v -> {
            mainFrameError = false;
            offlineOverlay.setVisibility(View.GONE);
            if (webView != null) {
                webView.loadUrl(START_URL);
            }
        });

        card.addView(badge);
        card.addView(title);
        card.addView(msg);
        card.addView(retryBtn);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        container.addView(card, cardLp);
        return container;
    }

    private void showOfflineOverlay() {
        runOnUiThread(() -> {
            if (offlineOverlay != null) {
                offlineOverlay.setVisibility(View.VISIBLE);
            }
        });
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    private void applySystemBarsTheme(boolean isDark) {
        int statusColor = isDark ? Color.parseColor("#020617") : Color.parseColor("#F8FAFC");
        int navColor = isDark ? Color.parseColor("#0F172A") : Color.parseColor("#FFFFFF");
        getWindow().setStatusBarColor(statusColor);
        getWindow().setNavigationBarColor(navColor);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            getWindow(),
            getWindow().getDecorView()
        );
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isDark);
            controller.setAppearanceLightNavigationBars(!isDark);
        }
    }

    private boolean isNetworkConnected() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return true;
        }
    }

    private void confirmExitOrFinish() {
        long now = SystemClock.uptimeMillis();
        if (now - lastBackPressAt < 2000L) {
            finish();
        } else {
            lastBackPressAt = now;
            Toast.makeText(this, "Press Back again to exit iClient", Toast.LENGTH_SHORT).show();
        }
    }

    private void handleDataUriDownload(String dataUrl, String fallbackMime) {
        try {
            int commaIdx = dataUrl.indexOf(',');
            if (commaIdx <= 5) return;
            String header = dataUrl.substring(5, commaIdx);
            String body = dataUrl.substring(commaIdx + 1);
            String mime = fallbackMime != null && !fallbackMime.isEmpty() ? fallbackMime : "application/octet-stream";
            int semiIdx = header.indexOf(';');
            if (semiIdx > 0) {
                mime = header.substring(0, semiIdx);
            }
            byte[] bytes;
            if (header.contains(";base64")) {
                bytes = Base64.decode(body, Base64.DEFAULT);
            } else {
                String decoded = URLDecoder.decode(body, StandardCharsets.UTF_8.name());
                bytes = decoded.getBytes(StandardCharsets.UTF_8);
            }
            launchSavePicker("iclient-export", mime, bytes);
        } catch (Exception e) {
            Toast.makeText(this, "Unable to export file", Toast.LENGTH_SHORT).show();
        }
    }

    private void launchSavePicker(String filename, String mimeType, byte[] bytes) {
        pendingExportBytes = bytes;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "application/octet-stream");
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        try {
            exportFileLauncher.launch(intent);
        } catch (Exception e) {
            pendingExportBytes = null;
            Toast.makeText(this, "No file picker available", Toast.LENGTH_SHORT).show();
        }
    }

    private void openExternalUri(Uri uri) {
        String scheme = uri.getScheme();
        if (scheme == null) return;
        String lower = scheme.toLowerCase();
        if (!("https".equals(lower) || "http".equals(lower) || "mailto".equals(lower) || "tel".equals(lower))) {
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (Exception ignored) {
        }
    }

    private final class IClientBridge {
        @JavascriptInterface
        public void setSystemBarsTheme(boolean isDark) {
            runOnUiThread(() -> applySystemBarsTheme(isDark));
        }

        @JavascriptInterface
        public void printDocument(String title) {
            runOnUiThread(() -> {
                if (webView == null) return;
                PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    Toast.makeText(MainActivity.this, "Print service unavailable", Toast.LENGTH_SHORT).show();
                    return;
                }
                String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "iClient Document";
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(safeTitle);
                printManager.print(safeTitle, adapter, new PrintAttributes.Builder().build());
            });
        }

        @JavascriptInterface
        public void saveBase64File(String filename, String mimeType, String base64Payload) {
            runOnUiThread(() -> {
                try {
                    byte[] bytes = Base64.decode(base64Payload, Base64.DEFAULT);
                    String safeName = (filename != null && !filename.trim().isEmpty()) ? filename.trim() : "iclient-file";
                    launchSavePicker(safeName, mimeType, bytes);
                } catch (IllegalArgumentException e) {
                    Toast.makeText(MainActivity.this, "Invalid export payload", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            if (url == null || url.trim().isEmpty()) return;
            runOnUiThread(() -> openExternalUri(Uri.parse(url.trim())));
        }

        @JavascriptInterface
        public void downloadAndInstallApk(String url, String version) {
            if (url == null || url.trim().isEmpty()) return;
            runOnUiThread(() -> startInAppApkDownload(url.trim(), version != null ? version.trim() : ""));
        }

        @JavascriptInterface
        public void openDownloadedApk() {
            runOnUiThread(() -> {
                if (lastDownloadedApkFile != null && lastDownloadedApkFile.exists()) {
                    launchApkInstaller(lastDownloadedApkFile);
                } else if (activeApkDownloadUrl != null && !activeApkDownloadUrl.isEmpty()) {
                    openExternalUri(Uri.parse(activeApkDownloadUrl));
                } else {
                    dispatchApkUpdateStatus("error", "No downloaded APK found yet. Tap Download & Update first.");
                }
            });
        }

        @JavascriptInterface
        public void signInWithGoogle(String serverClientId) {
            runOnUiThread(() -> startNativeGoogleSignIn(serverClientId));
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                String versionName = info.versionName != null ? info.versionName : "1.0.0";
                long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
                JSONObject obj = new JSONObject();
                obj.put("versionName", versionName);
                obj.put("versionCode", versionCode);
                return obj.toString();
            } catch (PackageManager.NameNotFoundException e) {
                return "{}";
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public boolean isOnline() {
            return isNetworkConnected();
        }

        @JavascriptInterface
        public void showUpdateNotification(String version, String downloadUrl) {
            runOnUiThread(() -> postUpdateNotification(version, downloadUrl));
        }

        @JavascriptInterface
        public void showAppNotification(String id, String title, String body, String linkTab, String priority) {
            runOnUiThread(() -> postAppNotification(id, title, body, linkTab, priority));
        }

        @JavascriptInterface
        public boolean areNotificationsEnabled() {
            if (!NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled()) {
                return false;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return ContextCompat.checkSelfPermission(
                    MainActivity.this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED;
            }
            return true;
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> requestOrOpenNotificationSettings());
        }

        @JavascriptInterface
        public String consumePendingEmailSignInLink() {
            String link = pendingEmailSignInLink;
            pendingEmailSignInLink = null;
            return link != null ? link : "";
        }

        @JavascriptInterface
        public String consumePendingNavTab() {
            String tab = pendingNavTab;
            pendingNavTab = null;
            return tab != null ? tab : "";
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureIncomingIntent(intent, true);
    }

    private void captureIncomingIntent(@Nullable Intent intent, boolean dispatchIfReady) {
        if (intent == null) return;

        // 1. Tap on mobile notification bar alert -> route straight to target tab
        String extraTab = intent.getStringExtra(EXTRA_NAV_TAB);
        if (extraTab != null && !extraTab.trim().isEmpty()) {
            String safeTab = extraTab.trim().toLowerCase();
            if (safeTab.matches("[a-z]{2,24}")) {
                pendingNavTab = safeTab;
                if (dispatchIfReady && pageReady) {
                    dispatchPendingNavTab();
                }
            }
        }

        // 2. Deep links (iclient://feed?post=... and iclient://auth?link=...)
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri data = intent.getData();
        if (data == null) return;
        String scheme = data.getScheme();
        String host = data.getHost();
        if (!"iclient".equalsIgnoreCase(scheme)) return;

        if ("feed".equalsIgnoreCase(host)) {
            String postId = data.getQueryParameter("post");
            if (postId != null && !postId.trim().isEmpty()) {
                String cleanPost = postId.trim();
                if (cleanPost.matches("[A-Za-z0-9_-]{3,120}")) {
                    pendingNavTab = "feed?post=" + cleanPost;
                } else {
                    pendingNavTab = "feed";
                }
            } else {
                pendingNavTab = "feed";
            }
            if (dispatchIfReady && pageReady) {
                dispatchPendingNavTab();
            }
            return;
        }

        if (!"auth".equalsIgnoreCase(host)) return;

        String rawLink = data.getQueryParameter("link");
        if (rawLink == null || rawLink.trim().isEmpty()) return;
        String cleanLink = rawLink.trim();
        Uri parsedLink = Uri.parse(cleanLink);
        if (parsedLink == null || !"https".equalsIgnoreCase(parsedLink.getScheme())) return;
        if (!cleanLink.contains("oobCode=")) return;

        pendingEmailSignInLink = cleanLink;
        if (dispatchIfReady && pageReady) {
            dispatchPendingEmailLink();
        }
    }

    private void dispatchPendingEmailLink() {
        if (webView == null || pendingEmailSignInLink == null) return;
        String linkArg = JSONObject.quote(pendingEmailSignInLink);
        String script = "if(window.__iClientEmailLinkCallback){window.__iClientEmailLinkCallback(" + linkArg + ");}";
        runOnUiThread(() -> {
            if (webView == null) return;
            webView.evaluateJavascript(script, result -> {
                if (result != null && result.contains("consumed")) {
                    pendingEmailSignInLink = null;
                }
            });
        });
    }

    private void dispatchPendingNavTab() {
        if (webView == null || pendingNavTab == null) return;
        String tabArg = JSONObject.quote(pendingNavTab);
        String script = "if(window.__iClientNavigateCallback){window.__iClientNavigateCallback(" + tabArg + ");}";
        runOnUiThread(() -> {
            if (webView == null) return;
            webView.evaluateJavascript(script, result -> {
                if (result != null && result.contains("consumed")) {
                    pendingNavTab = null;
                }
            });
        });
    }

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        NotificationChannel updatesChannel = new NotificationChannel(
            UPDATE_CHANNEL_ID,
            "iClient App Updates",
            NotificationManager.IMPORTANCE_HIGH
        );
        updatesChannel.setDescription("Alerts when a new iClient Android APK update is available.");
        manager.createNotificationChannel(updatesChannel);

        NotificationChannel alertsChannel = new NotificationChannel(
            ALERTS_CHANNEL_ID,
            "iClient Alerts & Messages",
            NotificationManager.IMPORTANCE_HIGH
        );
        alertsChannel.setDescription("Real-time messages, task updates, invoices, proposals, and announcements.");
        alertsChannel.enableVibration(true);
        alertsChannel.enableLights(true);
        alertsChannel.setLightColor(Color.parseColor("#2563EB"));
        manager.createNotificationChannel(alertsChannel);
    }

    private void ensureUpdateNotificationChannel() {
        ensureNotificationChannels();
    }

    private void requestNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED) {
            return;
        }
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (prefs.getBoolean(PREF_ASKED_NOTIF_PERM, false)) return;
        prefs.edit().putBoolean(PREF_ASKED_NOTIF_PERM, true).apply();
        ActivityCompat.requestPermissions(
            this,
            new String[]{Manifest.permission.POST_NOTIFICATIONS},
            REQ_POST_NOTIFICATIONS
        );
    }

    private void requestOrOpenNotificationSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            if (!ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.POST_NOTIFICATIONS)
                && getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean(PREF_ASKED_NOTIF_PERM, false)) {
                openAppNotificationSettings();
                return;
            }
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putBoolean(PREF_ASKED_NOTIF_PERM, true)
                .apply();
            ActivityCompat.requestPermissions(
                this,
                new String[]{Manifest.permission.POST_NOTIFICATIONS},
                REQ_POST_NOTIFICATIONS
            );
            return;
        }
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            openAppNotificationSettings();
        }
    }

    private void openAppNotificationSettings() {
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", getPackageName(), null));
            }
            startActivity(intent);
        } catch (Exception ignored) {
        }
    }

    private boolean hasNotifiedAlertId(String alertId) {
        String csv = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(PREF_NOTIFIED_ALERT_IDS, "");
        if (csv == null || csv.isEmpty()) return false;
        return Arrays.asList(csv.split(",")).contains(alertId);
    }

    private void rememberAlertId(String alertId) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String csv = prefs.getString(PREF_NOTIFIED_ALERT_IDS, "");
        List<String> ids = new ArrayList<>();
        if (csv != null && !csv.isEmpty()) {
            for (String item : csv.split(",")) {
                if (!item.isEmpty() && !item.equals(alertId)) {
                    ids.add(item);
                }
            }
        }
        ids.add(alertId);
        while (ids.size() > MAX_REMEMBERED_ALERT_IDS) {
            ids.remove(0);
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < ids.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append(ids.get(i));
        }
        prefs.edit().putString(PREF_NOTIFIED_ALERT_IDS, sb.toString()).apply();
    }

    private void postAppNotification(
        @Nullable String id,
        @Nullable String title,
        @Nullable String body,
        @Nullable String linkTab,
        @Nullable String priority
    ) {
        String cleanTitle = title != null ? title.trim() : "";
        String cleanBody = body != null ? body.trim() : "";
        if (cleanTitle.isEmpty()) return;

        String cleanId = (id != null && !id.trim().isEmpty())
            ? id.trim().replace(",", "_")
            : String.valueOf((cleanTitle + "|" + cleanBody).hashCode());
        if (hasNotifiedAlertId(cleanId)) return;

        String safeTab = (linkTab != null && linkTab.trim().toLowerCase().matches("[a-z]{2,24}"))
            ? linkTab.trim().toLowerCase()
            : "notifications";
        String cleanPriority = priority != null ? priority.trim().toLowerCase() : "normal";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            if (pendingAppAlerts.size() < MAX_PENDING_ALERTS) {
                pendingAppAlerts.add(new PendingAlert(cleanId, cleanTitle, cleanBody, safeTab, cleanPriority));
            }
            ActivityCompat.requestPermissions(
                this,
                new String[]{Manifest.permission.POST_NOTIFICATIONS},
                REQ_POST_NOTIFICATIONS
            );
            return;
        }

        showAppNotificationNow(cleanId, cleanTitle, cleanBody, safeTab, cleanPriority);
    }

    private void showAppNotificationNow(
        String id,
        String title,
        String body,
        String safeTab,
        String priority
    ) {
        try {
            ensureNotificationChannels();
            Intent openIntent = new Intent(this, MainActivity.class);
            openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            openIntent.putExtra(EXTRA_NAV_TAB, safeTab);

            int notifId = 3000 + (Math.abs(id.hashCode()) % 100000);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pendingIntent = PendingIntent.getActivity(this, notifId, openIntent, flags);

            String displayTitle = "urgent".equals(priority) ? "[Urgent] " + title : title;
            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, ALERTS_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_iclient)
                .setContentTitle(displayTitle)
                .setContentText(body.isEmpty() ? "Open iClient to view details." : body)
                .setStyle(new NotificationCompat.BigTextStyle()
                    .bigText(body.isEmpty() ? "Open iClient to view details." : body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent);

            NotificationManagerCompat.from(this).notify(notifId, builder.build());
            rememberAlertId(id);
        } catch (SecurityException ignored) {
            // Permission revoked between check and notify
        } catch (Exception ignored) {
            // Never crash on notification failure
        }
    }

    private void postUpdateNotification(@Nullable String version, @Nullable String downloadUrl) {
        if (version == null || version.trim().isEmpty() || downloadUrl == null || downloadUrl.trim().isEmpty()) {
            return;
        }
        String cleanVersion = version.trim();
        String cleanUrl = downloadUrl.trim();
        Uri parsed = Uri.parse(cleanUrl);
        if (parsed == null || !"https".equalsIgnoreCase(parsed.getScheme())) {
            return;
        }

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (cleanVersion.equals(prefs.getString(PREF_LAST_NOTIFIED_VERSION, ""))) {
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            pendingUpdateVersion = cleanVersion;
            pendingUpdateUrl = cleanUrl;
            ActivityCompat.requestPermissions(
                this,
                new String[]{Manifest.permission.POST_NOTIFICATIONS},
                REQ_POST_NOTIFICATIONS
            );
            return;
        }

        showUpdateNotificationNow(cleanVersion, cleanUrl);
    }

    private void showUpdateNotificationNow(String version, String downloadUrl) {
        try {
            ensureUpdateNotificationChannel();
            Intent downloadIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl));
            downloadIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, downloadIntent, flags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, UPDATE_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_iclient)
                .setContentTitle("iClient Update v" + version + " Available")
                .setContentText("Tap to download and install the latest iClient APK.")
                .setStyle(new NotificationCompat.BigTextStyle()
                    .bigText("Version " + version + " of iClient is ready. Tap to download the latest APK update."))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent);

            NotificationManagerCompat.from(this).notify(UPDATE_NOTIFICATION_ID, builder.build());
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString(PREF_LAST_NOTIFIED_VERSION, version)
                .apply();
        } catch (SecurityException ignored) {
            // Permission revoked between check and notify
        } catch (Exception ignored) {
            // Never crash on notification failure
        }
    }

    private void checkAndHandlePostUpdateLaunch() {
        try {
            NotificationManagerCompat.from(this).cancel(AppUpdatedReceiver.UPDATED_NOTIFICATION_ID);
        } catch (Exception ignored) {
            // Ignore
        }
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            String versionName = info.versionName != null ? info.versionName.trim() : "1.0.0";
            long currentCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;

            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            long lastCode = prefs.getLong(PREF_LAST_LAUNCHED_VERSION_CODE, 0L);
            String receiverMarkedVersion = prefs.getString(AppUpdatedReceiver.PREF_JUST_UPDATED_VERSION, "");

            boolean versionAdvanced = lastCode > 0L && currentCode > lastCode;
            boolean markedByReceiver = receiverMarkedVersion != null && !receiverMarkedVersion.isEmpty();

            if (versionAdvanced || markedByReceiver) {
                pendingJustUpdatedVersion = markedByReceiver ? receiverMarkedVersion : versionName;
                cleanupDownloadedApks();
            }

            prefs.edit()
                .putLong(PREF_LAST_LAUNCHED_VERSION_CODE, currentCode)
                .remove(AppUpdatedReceiver.PREF_JUST_UPDATED_VERSION)
                .remove(AppUpdatedReceiver.PREF_JUST_UPDATED_CODE)
                .apply();
        } catch (Exception ignored) {
            // Keep running
        }
    }

    private void dispatchPendingJustUpdated() {
        if (webView == null || pendingJustUpdatedVersion == null) return;
        String ver = pendingJustUpdatedVersion;
        pendingJustUpdatedVersion = null;
        dispatchApkUpdateStatus("updated", "Updated to iClient v" + ver + " with the latest changes!");
    }

    private void cleanupDownloadedApks() {
        try {
            File downloadDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (downloadDir == null || !downloadDir.exists()) return;
            File[] existingFiles = downloadDir.listFiles();
            if (existingFiles != null) {
                for (File f : existingFiles) {
                    if (f != null && f.getName().startsWith("iClient-update-") && f.getName().endsWith(".apk")) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }
        } catch (Exception ignored) {
            // Ignore cleanup failure
        }
    }

    private void ensureUiInstallFeedbackReceiver() {
        if (uiInstallFeedbackReceiver != null) return;
        uiInstallFeedbackReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || !ApkInstallResultReceiver.ACTION_UI_INSTALL_FEEDBACK.equals(intent.getAction())) {
                    return;
                }
                String status = intent.getStringExtra(ApkInstallResultReceiver.EXTRA_UI_STATUS);
                String message = intent.getStringExtra(ApkInstallResultReceiver.EXTRA_UI_MESSAGE);
                if (status != null) {
                    dispatchApkUpdateStatus(status, message);
                }
            }
        };
        ContextCompat.registerReceiver(
            this,
            uiInstallFeedbackReceiver,
            new IntentFilter(ApkInstallResultReceiver.ACTION_UI_INSTALL_FEEDBACK),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    private void startInAppApkDownload(String url, String version) {
        if (apkDownloadInProgress) {
            dispatchApkUpdateStatus("downloading", "Update download is already running...");
            return;
        }
        try {
            Uri parsed = Uri.parse(url);
            if (parsed == null || !"https".equalsIgnoreCase(parsed.getScheme())) {
                dispatchApkUpdateStatus("error", "Invalid APK download link (HTTPS required).");
                return;
            }

            File downloadDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (downloadDir == null) {
                dispatchApkUpdateStatus("browser_fallback", "Opening download in browser...");
                openExternalUri(parsed);
                return;
            }
            if (!downloadDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                downloadDir.mkdirs();
            }

            cleanupDownloadedApks();

            String safeVer = version.replaceAll("[^0-9A-Za-z._-]", "");
            if (safeVer.isEmpty()) safeVer = "latest";
            final String displayVer = safeVer;
            final File targetFile = new File(downloadDir, "iClient-update-" + safeVer + ".apk");

            activeApkDownloadUrl = url;
            activeApkTargetFile = targetFile;
            apkDownloadInProgress = true;

            if (apkDownloadExecutor == null || apkDownloadExecutor.isShutdown()) {
                apkDownloadExecutor = Executors.newSingleThreadExecutor();
            }

            dispatchApkUpdateProgress(0, 0L, 0L, "Connecting to iClient v" + displayVer + " download...");
            dispatchApkUpdateStatus("downloading", "Downloading iClient v" + displayVer + "...");

            apkDownloadExecutor.execute(() -> downloadApkDirectAndInstall(url, displayVer, targetFile));
        } catch (Exception e) {
            apkDownloadInProgress = false;
            dispatchApkUpdateStatus("error", "Could not start download: " + e.getMessage());
        }
    }

    private void downloadApkDirectAndInstall(String initialUrl, String displayVer, File targetFile) {
        HttpURLConnection conn = null;
        try {
            String currentUrl = initialUrl;
            int status = 0;
            for (int hop = 0; hop < 6; hop++) {
                URL u = new URL(currentUrl);
                if (!"https".equalsIgnoreCase(u.getProtocol())) {
                    throw new IllegalStateException("Blocked non-HTTPS download redirect.");
                }
                conn = (HttpURLConnection) u.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "iClient-Android/" + displayVer);
                conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");
                status = conn.getResponseCode();

                if (status == HttpURLConnection.HTTP_MOVED_TEMP
                    || status == HttpURLConnection.HTTP_MOVED_PERM
                    || status == HttpURLConnection.HTTP_SEE_OTHER
                    || status == 307
                    || status == 308) {
                    String nextLoc = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (nextLoc == null || nextLoc.trim().isEmpty()) {
                        throw new IllegalStateException("Empty redirect URL from download server.");
                    }
                    currentUrl = new URL(u, nextLoc.trim()).toString();
                    continue;
                }
                break;
            }

            if (conn == null || status < 200 || status >= 300) {
                throw new IllegalStateException("Download server returned HTTP " + status + ".");
            }

            long totalBytes = conn.getContentLengthLong();
            byte[] buffer = new byte[16 * 1024];
            long downloaded = 0L;
            long lastEmitAt = 0L;
            boolean headerChecked = false;

            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(targetFile)) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    if (!headerChecked && read >= 2) {
                        headerChecked = true;
                        if (buffer[0] != 0x50 || buffer[1] != 0x4B) {
                            throw new IllegalStateException("Downloaded file is not a valid APK package.");
                        }
                    }
                    out.write(buffer, 0, read);
                    downloaded += read;

                    long now = SystemClock.uptimeMillis();
                    if (now - lastEmitAt >= 220L) {
                        lastEmitAt = now;
                        int pct = totalBytes > 0
                            ? (int) Math.min(99L, Math.round((downloaded * 100.0) / totalBytes))
                            : -1;
                        dispatchApkUpdateProgress(
                            pct,
                            downloaded,
                            totalBytes,
                            formatProgressLabel(displayVer, pct, downloaded, totalBytes)
                        );
                    }
                }
                out.flush();
            }

            if (!headerChecked || downloaded < 100_000L) {
                throw new IllegalStateException("Downloaded APK appears incomplete (" + downloaded + " bytes).");
            }

            dispatchApkUpdateProgress(
                100,
                downloaded,
                downloaded,
                formatProgressLabel(displayVer, 100, downloaded, downloaded)
            );

            lastDownloadedApkFile = targetFile;
            apkDownloadInProgress = false;

            runOnUiThread(() -> proceedWithDownloadedApk(targetFile));
        } catch (Exception e) {
            apkDownloadInProgress = false;
            if (targetFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                targetFile.delete();
            }
            String msg = e.getMessage() != null && !e.getMessage().isEmpty()
                ? e.getMessage()
                : "Download interrupted.";
            dispatchApkUpdateStatus("error", "Download failed: " + msg + " You can tap \"Open in Browser\" below.");
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static String formatProgressLabel(String ver, int pct, long downloaded, long total) {
        double mbDown = downloaded / (1024.0 * 1024.0);
        if (total > 0 && pct >= 0) {
            double mbTotal = total / (1024.0 * 1024.0);
            return String.format(
                Locale.US,
                "Downloading v%s · %d%% (%.1f / %.1f MB)",
                ver,
                pct,
                mbDown,
                mbTotal
            );
        }
        return String.format(Locale.US, "Downloading v%s · %.1f MB", ver, mbDown);
    }

    private void proceedWithDownloadedApk(File apkFile) {
        if (apkFile == null || !apkFile.exists()) {
            dispatchApkUpdateStatus("error", "Downloaded APK file could not be found.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            pendingInstallApkFile = apkFile;
            dispatchApkUpdateStatus(
                "permission_required",
                "Allow \"Install unknown apps\" for iClient so updates apply inside the app."
            );
            Toast.makeText(
                this,
                "Enable \"Allow from this source\" to install the update",
                Toast.LENGTH_LONG
            ).show();
            Intent permIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getPackageName())
            );
            unknownSourcesLauncher.launch(permIntent);
            return;
        }
        installWithPackageInstallerSession(apkFile);
    }

    private void installWithPackageInstallerSession(File apkFile) {
        dispatchApkUpdateStatus("installing", "Preparing Android update installer...");
        if (apkDownloadExecutor == null || apkDownloadExecutor.isShutdown()) {
            apkDownloadExecutor = Executors.newSingleThreadExecutor();
        }
        apkDownloadExecutor.execute(() -> {
            PackageInstaller.Session session = null;
            try {
                PackageInstaller packageInstaller = getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params =
                    new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(getPackageName());

                int sessionId = packageInstaller.createSession(params);
                session = packageInstaller.openSession(sessionId);

                try (FileInputStream in = new FileInputStream(apkFile);
                     OutputStream out = session.openWrite("base.apk", 0, apkFile.length())) {
                    byte[] buffer = new byte[32 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                    session.fsync(out);
                }

                Intent callbackIntent = new Intent(this, ApkInstallResultReceiver.class);
                callbackIntent.setAction(ApkInstallResultReceiver.ACTION_INSTALL_RESULT);
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    piFlags |= PendingIntent.FLAG_MUTABLE;
                }
                PendingIntent statusIntent = PendingIntent.getBroadcast(
                    this,
                    sessionId,
                    callbackIntent,
                    piFlags
                );

                session.commit(statusIntent.getIntentSender());
                session.close();
                session = null;
            } catch (Exception e) {
                if (session != null) {
                    try {
                        session.abandon();
                    } catch (Exception ignored) {
                        // Ignore
                    }
                }
                runOnUiThread(() -> launchApkInstaller(apkFile));
            }
        });
    }

    private void ensureApkDownloadReceiver() {
        if (apkDownloadReceiver != null) return;
        apkDownloadReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || !DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) {
                    return;
                }
                long completedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                if (completedId != -1L && completedId == activeApkDownloadId) {
                    handleApkDownloadComplete(completedId);
                }
            }
        };
        ContextCompat.registerReceiver(
            this,
            apkDownloadReceiver,
            new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
            ContextCompat.RECEIVER_EXPORTED
        );
    }

    private void handleApkDownloadComplete(long downloadId) {
        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return;
        try (Cursor cursor = dm.query(new DownloadManager.Query().setFilterById(downloadId))) {
            if (cursor != null && cursor.moveToFirst()) {
                int statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS);
                int status = statusIdx >= 0 ? cursor.getInt(statusIdx) : DownloadManager.STATUS_FAILED;
                if (status == DownloadManager.STATUS_SUCCESSFUL && activeApkTargetFile != null && activeApkTargetFile.exists()) {
                    File readyApk = activeApkTargetFile;
                    activeApkDownloadId = -1L;
                    lastDownloadedApkFile = readyApk;
                    proceedWithDownloadedApk(readyApk);
                    return;
                }
            }
        } catch (Exception ignored) {
            // Fall through to browser fallback below
        }

        activeApkDownloadId = -1L;
        if (activeApkDownloadUrl != null && !activeApkDownloadUrl.isEmpty()) {
            dispatchApkUpdateStatus("browser_fallback", "Direct download failed — opening in browser...");
            openExternalUri(Uri.parse(activeApkDownloadUrl));
        } else {
            dispatchApkUpdateStatus("error", "Could not download the APK update.");
        }
    }

    private void launchApkInstaller(File apkFile) {
        try {
            Uri contentUri = FileProvider.getUriForFile(
                this,
                getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            dispatchApkUpdateStatus("confirming", "Opening Android package installer...");
            startActivity(installIntent);
        } catch (Exception e) {
            if (activeApkDownloadUrl != null && !activeApkDownloadUrl.isEmpty()) {
                dispatchApkUpdateStatus("browser_fallback", "Opening download in browser...");
                openExternalUri(Uri.parse(activeApkDownloadUrl));
            } else {
                dispatchApkUpdateStatus("error", "Unable to open the APK installer.");
            }
        }
    }

    private void dispatchApkUpdateProgress(int percent, long downloadedBytes, long totalBytes, String label) {
        runOnUiThread(() -> {
            if (webView == null) return;
            String labelArg = JSONObject.quote(label != null ? label : "");
            String script = "if(window.__iClientApkUpdateProgress){window.__iClientApkUpdateProgress("
                + percent + "," + downloadedBytes + "," + totalBytes + "," + labelArg + ");}";
            webView.evaluateJavascript(script, null);
        });
    }

    private void dispatchApkUpdateStatus(String status, @Nullable String detail) {
        runOnUiThread(() -> {
            if (webView == null) return;
            String statusArg = JSONObject.quote(status);
            String detailArg = detail != null ? JSONObject.quote(detail) : "null";
            String script = "if(window.__iClientApkUpdateStatus){window.__iClientApkUpdateStatus("
                + statusArg + "," + detailArg + ");}";
            webView.evaluateJavascript(script, null);
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_POST_NOTIFICATIONS) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            String ver = pendingUpdateVersion;
            String url = pendingUpdateUrl;
            pendingUpdateVersion = null;
            pendingUpdateUrl = null;
            List<PendingAlert> queued = new ArrayList<>(pendingAppAlerts);
            pendingAppAlerts.clear();
            if (granted) {
                if (ver != null && url != null) {
                    showUpdateNotificationNow(ver, url);
                }
                for (PendingAlert alert : queued) {
                    showAppNotificationNow(alert.id, alert.title, alert.body, alert.linkTab, alert.priority);
                }
            }
            if (webView != null) {
                webView.evaluateJavascript(
                    "if(window.__iClientNotificationPermCallback){window.__iClientNotificationPermCallback(" + granted + ");}",
                    null
                );
            }
        }
    }

    private void startNativeGoogleSignIn(String serverClientId) {
        if (serverClientId == null || serverClientId.trim().isEmpty()) {
            dispatchGoogleAuthResult(null, "Google OAuth Web Client ID is missing.");
            return;
        }
        if (googleAuthCancellation != null) {
            googleAuthCancellation.cancel();
        }
        googleAuthCancellation = new CancellationSignal();

        try {
            GetSignInWithGoogleOption googleOption =
                new GetSignInWithGoogleOption.Builder(serverClientId.trim())
                    .build();
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(googleOption)
                .build();

            CredentialManager credentialManager = CredentialManager.create(MainActivity.this);
            credentialManager.getCredentialAsync(
                MainActivity.this,
                request,
                googleAuthCancellation,
                ContextCompat.getMainExecutor(MainActivity.this),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        googleAuthCancellation = null;
                        Credential credential = result.getCredential();
                        if (credential instanceof CustomCredential &&
                            GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                            try {
                                GoogleIdTokenCredential tokenCred =
                                    GoogleIdTokenCredential.createFrom(credential.getData());
                                String idToken = tokenCred.getIdToken();
                                dispatchGoogleAuthResult(idToken, null);
                            } catch (IllegalArgumentException e) {
                                dispatchGoogleAuthResult(null, "Could not verify the Google sign-in token. Please try again.");
                            }
                        } else {
                            dispatchGoogleAuthResult(null, "Unsupported Google sign-in response.");
                        }
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        googleAuthCancellation = null;
                        if (e instanceof GetCredentialCancellationException) {
                            dispatchGoogleAuthResult(null, "Google sign-in was cancelled.");
                            return;
                        }
                        String raw = e.getMessage() != null ? e.getMessage() : "";
                        String lower = raw.toLowerCase();
                        if (e instanceof NoCredentialException) {
                            dispatchGoogleAuthResult(
                                null,
                                "No Google account available on this device or Android app SHA-1 is not registered in Firebase Console yet."
                            );
                        } else if (lower.contains("28444") || lower.contains("developer console") || lower.contains("reauth failed")) {
                            dispatchGoogleAuthResult(
                                null,
                                "Register Android app package com.igdma.client and its signing SHA-1 in Firebase Console -> Project Settings to finish enabling Google Sign-In."
                            );
                        } else {
                            dispatchGoogleAuthResult(
                                null,
                                raw.isEmpty() ? "Google sign-in failed on Android." : raw
                            );
                        }
                    }
                }
            );
        } catch (Exception e) {
            googleAuthCancellation = null;
            String msg = e.getMessage() != null && !e.getMessage().isEmpty()
                ? e.getMessage()
                : "Unable to open Google Sign-In sheet.";
            dispatchGoogleAuthResult(null, msg);
        }
    }

    private void dispatchGoogleAuthResult(@Nullable String idToken, @Nullable String errorMessage) {
        runOnUiThread(() -> {
            if (webView == null) return;
            String tokenArg = idToken != null ? JSONObject.quote(idToken) : "null";
            String errorArg = errorMessage != null ? JSONObject.quote(errorMessage) : "null";
            String script = "if(window.__iClientGoogleAuthCallback){window.__iClientGoogleAuthCallback("
                + tokenArg + "," + errorArg + ");}";
            webView.evaluateJavascript(script, null);
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onDestroy() {
        if (googleAuthCancellation != null) {
            googleAuthCancellation.cancel();
            googleAuthCancellation = null;
        }
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        pendingExportBytes = null;
        if (apkDownloadReceiver != null) {
            try {
                unregisterReceiver(apkDownloadReceiver);
            } catch (Exception ignored) {
                // Already unregistered
            }
            apkDownloadReceiver = null;
        }
        if (uiInstallFeedbackReceiver != null) {
            try {
                unregisterReceiver(uiInstallFeedbackReceiver);
            } catch (Exception ignored) {
                // Already unregistered
            }
            uiInstallFeedbackReceiver = null;
        }
        if (apkDownloadExecutor != null) {
            apkDownloadExecutor.shutdownNow();
            apkDownloadExecutor = null;
        }
        if (webView != null) {
            webView.removeJavascriptInterface("iClientAndroid");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
