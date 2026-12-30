package com.igdma.client;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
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
import android.os.SystemClock;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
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
import androidx.core.content.ContextCompat;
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
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

public class MainActivity extends AppCompatActivity {

    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + APP_HOST + "/index.html";

    private WebView webView;
    private LinearLayout offlineOverlay;
    private ValueCallback<Uri[]> filePathCallback;
    private CancellationSignal googleAuthCancellation;
    private byte[] pendingExportBytes;
    private long lastBackPressAt = 0L;
    private boolean mainFrameError = false;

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

        applySystemBarsTheme(false);

        FrameLayout root = new FrameLayout(this);
        root.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.setBackgroundColor(Color.parseColor("#F8FAFC"));

        webView = new WebView(this);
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
                if (!mainFrameError && offlineOverlay != null) {
                    offlineOverlay.setVisibility(View.GONE);
                }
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
                            } catch (GoogleIdTokenParsingException e) {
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
        if (webView != null) {
            webView.removeJavascriptInterface("iClientAndroid");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
