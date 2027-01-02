package in.fcarena.app;

import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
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
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.splashscreen.SplashScreen;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public final class MainActivity extends Activity {
    private static final String START_URL = "https://fcarena.in/dashboard";
    private static final String ALLOWED_HOST = "fcarena.in";
    private static final String DEFAULT_PLAY_STORE_URL =
            "https://play.google.com/store/apps/details?id=in.fcarena.app";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final String PREFS_NAME = "fc_arena_android";
    private static final String STARTUP_GUARD_KEY = "startup_guard";
    private static final String SAFE_STARTUP_GUARD_KEY = "safe_startup_guard";
    private static final String VERSION_CHECK_AT_KEY = "version_check_at";
    private static final String FORCE_FRESH_WEB_KEY = "force_fresh_web_after_update";
    private static final String FRESH_WEB_QUERY_KEY = "fc_native_refresh";
    private static final String VERSION_CHECK_URL =
            "https://api.fcarena.in/api/mobile/android/version?versionCode=";
    private static final long VERSION_CHECK_INTERVAL_MS = 12L * 60L * 60L * 1000L;
    private static final int MAX_CONNECTION_RETRIES = 5;
    private static final long PAGE_LOAD_TIMEOUT_MS = 20_000L;
    private static final long LAUNCH_INTRO_TIMEOUT_MS = 1_200L;
    private static final long LAUNCH_FILM_TIMEOUT_MS = 10_000L;
    private static final long LAUNCH_FILM_POST_START_TIMEOUT_MS =
            ArenaLaunchFilmView.FILM_DURATION_MS + 2_500L;
    private static final long LAUNCH_FILM_FINISH_WAIT_MS = 2_000L;
    private static final String LAUNCH_FILM_ENABLED_KEY = "launch_film_enabled";
    private static final String LAUNCH_FILM_SOUND_KEY = "launch_film_sound_enabled";
    private static final String LEGACY_LAUNCH_FILM_SEEN_KEY = "launch_film_seen";
    private static final long LAUNCH_INTRO_EXIT_MS = 120L;

    private FrameLayout root;
    private WebView webView;
    private ArenaLaunchView launchIntro;
    private FrameLayout launchPresentation;
    private ArenaLaunchFilmView launchFilm;
    private boolean launchFilmFinished;
    private long launchStartedAt = -1L;
    private TextView launchLoadingHint;
    private Runnable pendingVersionDialog;
    private long launchNavigation;
    private String launchNavigationUrl;
    private long launchVisualNavigation = -1L;
    private long launchRevealUntil = -1L;
    private boolean launchIntroExiting;
    private boolean launchDocumentCommitted;
    private final Runnable launchIntroTimeout = this::expireLaunchIntro;
    private final Runnable launchIntroHandoff = this::handoffLaunchIntro;
    private final Runnable launchIntroRemoval = this::removeLaunchIntro;
    private ProgressBar progressBar;
    private ValueCallback<Uri[]> fileChooserCallback;
    private SharedPreferences preferences;
    private AndroidUpdateSupport playUpdates;
    private final Runnable updateRefresh = new Runnable() {
        @Override public void run() {
            if (!resumed || isFinishing() || isDestroyed()) return;
            if (playUpdates == null) {
                try { playUpdates = new AndroidUpdateSupport(MainActivity.this); } catch (RuntimeException ignored) { }
            }
            if (playUpdates != null) playUpdates.check(() -> {
                if (!isFinishing() && !isDestroyed() && !showingOfflinePage) playUpdates.publish(webView);
            });
            if (playUpdates != null && !showingOfflinePage) playUpdates.publish(webView);
            root.postDelayed(this, 15L * 60L * 1000L);
        }
    };

    private int rendererCrashCount = 0;
    private boolean softwareRendering = false;
    private String lastAllowedUrl = START_URL;
    private boolean resumed = false;
    private boolean showingOfflinePage = false;
    private boolean networkValidated = false;
    private boolean pageLoadPending = false;
    private boolean rendererRecoveryPending = false;
    private int connectionRetries = 0;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private OnBackInvokedCallback predictiveBackCallback;
    private boolean predictiveBackRegistered = false;
    private final Runnable connectionRetry = this::retryConnection;
    private final Runnable rendererRecovery = this::recoverRenderer;
    private final Runnable pageLoadTimeout = () -> {
        if (!resumed || !pageLoadPending || webView == null || showingOfflinePage) return;
        pageLoadPending = false;
        webView.stopLoading();
        showOfflinePage();
    };

    private final class AuthPersistenceBridge {
        @JavascriptInterface
        public void flushCookies() {
            runOnUiThread(() -> CookieManager.getInstance().flush());
        }
    }

    private final class UiFeedbackBridge {
        @JavascriptInterface
        public void haptic(String kind) {
            runOnUiThread(() -> {
                if (root == null) return;
                int constant = "confirm".equals(kind) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                        ? HapticFeedbackConstants.CONFIRM
                        : HapticFeedbackConstants.CLOCK_TICK;
                root.performHapticFeedback(constant);
            });
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // One inset owner on every supported modern Android version.
            getWindow().setDecorFitsSystemWindows(false);
        }

        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.fc_navy));
        setContentView(root);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && getWindow().peekDecorView() != null) {
            android.view.WindowInsetsController insetsController = getWindow().getInsetsController();
            if (insetsController != null) {
                insetsController.setSystemBarsAppearance(
                        0,
                        android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                );
            }
        }

        // Keep WebView content outside system bars and the keyboard on SDK 35+.
        // The CSS safe-area remains zero because native insets are consumed here.
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(
                        android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout()
                        | android.view.WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return android.view.WindowInsets.CONSUMED;
            }
            return insets;
        });
        root.requestApplyInsets();

        preferences = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        // Reset only build-specific crash/update bookkeeping. Keep cookies,
        // fc_push consent, app settings and WebView data across in-place updates.
        if (preferences.getInt("installed_version_code", -1) != BuildConfig.VERSION_CODE) {
            preferences.edit()
                    .putInt("installed_version_code", BuildConfig.VERSION_CODE)
                    .putBoolean(FORCE_FRESH_WEB_KEY, true)
                    .remove(STARTUP_GUARD_KEY)
                    .remove(SAFE_STARTUP_GUARD_KEY)
                    .remove(VERSION_CHECK_AT_KEY)
                    .remove(LEGACY_LAUNCH_FILM_SEEN_KEY)
                    .commit();
        }
        scheduleVersionCheck();

        // The legacy marker also covered network loading and normal process
        // termination. Recover automatically once instead of treating it as
        // proof of a crash. Only an interrupted software initialization needs
        // the native fallback to prevent a repeated native startup failure.
        boolean interruptedStartup = preferences.getBoolean(STARTUP_GUARD_KEY, false);
        boolean interruptedSafeStartup = preferences.getBoolean(SAFE_STARTUP_GUARD_KEY, false);
        softwareRendering = interruptedStartup;
        clearStartupGuard();
        if (interruptedStartup && interruptedSafeStartup) {
            showNativeFallback(
                    "The in-app browser could not finish starting in recovery mode. "
                    + "Try again, or update Android System WebView and Chrome. "
                    + "You can also open FC Arena in your browser."
            );
            return;
        }

        addProgressBar();
        if (savedInstanceState == null) {
            showLaunchIntro();
            if (launchIntro.hasMotion() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                splashScreen.setOnExitAnimationListener(provider -> provider.remove());
            }
        }

        String initialUrl = resolveInitialUrl(getIntent());

        try {
            createWebView();
            if (shouldForceFreshWeb()) {
                // After an install/update, never restore an old WebView document.
                // Fetch the current production page once without the HTTP cache.
                // Cookies, DOM storage, push consent and user settings are preserved.
                webView.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
                webView.loadUrl(withFreshWebToken(initialUrl));
            } else if (savedInstanceState == null || interruptedStartup) {
                webView.loadUrl(initialUrl);
            } else if (webView.restoreState(savedInstanceState) == null) {
                webView.loadUrl(initialUrl);
            }
        } catch (Throwable error) {
            clearStartupGuard();
            showNativeFallback(
                    "FC Arena could not start the in-app browser on this device. "
                    + "You can still use the secure FC Arena website."
            );
        }
    }

    private void showLaunchIntro() {
        ActivityManager activityManager = getSystemService(ActivityManager.class);
        boolean animationsEnabled = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? ValueAnimator.areAnimatorsEnabled()
                : Settings.Global.getFloat(getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f;
        boolean motion = animationsEnabled && !softwareRendering
                && (activityManager == null || !activityManager.isLowRamDevice());
        boolean useFilm = motion
                && preferences.getBoolean(LAUNCH_FILM_ENABLED_KEY, true)
                && ArenaLaunchFilmView.hasBundledFilm(this);
        launchPresentation = new FrameLayout(this);
        launchPresentation.setBackgroundColor(getColor(R.color.fc_navy));
        launchFilmFinished = false;
        launchIntro = new ArenaLaunchView(this, motion, () -> {
            launchStartedAt = SystemClock.uptimeMillis();
            if (launchRevealUntil < 0L) {
                launchRevealUntil = launchStartedAt
                        + (launchFilm != null ? ArenaLaunchFilmView.FILM_DURATION_MS
                        : ArenaLaunchView.REVEAL_DURATION_MS);
                root.postDelayed(launchIntroTimeout,
                        launchFilm != null ? LAUNCH_FILM_TIMEOUT_MS : LAUNCH_INTRO_TIMEOUT_MS);
            }
            handoffLaunchIntro();
        });
        launchPresentation.addView(launchIntro, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        if (useFilm) {
            launchFilm = new ArenaLaunchFilmView(this,
                    preferences.getBoolean(LAUNCH_FILM_SOUND_KEY, true),
                    enabled -> preferences.edit()
                            .putBoolean(LAUNCH_FILM_SOUND_KEY, enabled).apply(),
                    this::onLaunchFilmFinished);
            launchFilm.setOnPlaybackStartedListener(this::onLaunchFilmPlaybackStarted);
            launchPresentation.addView(launchFilm, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        }
        root.addView(launchPresentation, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    private void onLaunchFilmPlaybackStarted() {
        if (launchFilm == null || launchIntro == null || launchIntroExiting) return;
        launchRevealUntil = SystemClock.uptimeMillis() + ArenaLaunchFilmView.FILM_DURATION_MS;
        root.removeCallbacks(launchIntroTimeout);
        root.postDelayed(launchIntroTimeout, LAUNCH_FILM_POST_START_TIMEOUT_MS);
    }

    private void onLaunchFilmFinished(boolean completed) {
        if (launchFilm == null || launchIntro == null) return;
        if (completed) {
            launchFilmFinished = true;
            launchRevealUntil = SystemClock.uptimeMillis();
            if (launchVisualNavigation != launchNavigation) {
                root.removeCallbacks(launchIntroTimeout);
                root.postDelayed(launchIntroTimeout, LAUNCH_FILM_FINISH_WAIT_MS);
            }
        } else {
            // Decode errors, unsupported devices or missing media never trap startup
            // and never permanently disable the opening film for later cold launches.
            ArenaLaunchFilmView failed = launchFilm;
            launchFilm = null;
            failed.release();
            if (launchPresentation != null) launchPresentation.removeView(failed);
            long startBase = launchStartedAt >= 0L ? launchStartedAt : SystemClock.uptimeMillis();
            launchRevealUntil = Math.max(SystemClock.uptimeMillis(),
                    startBase + ArenaLaunchView.REVEAL_DURATION_MS);
            root.removeCallbacks(launchIntroTimeout);
            root.postDelayed(launchIntroTimeout, LAUNCH_INTRO_TIMEOUT_MS);
        }
        handoffLaunchIntro();
    }

    private void finishLaunchIntro(WebView view) {
        launchDocumentCommitted = true;
        removeLaunchLoadingHint();
        if (launchIntro == null || launchIntroExiting) return;
        long navigation = launchNavigation;
        view.postVisualStateCallback(navigation, new WebView.VisualStateCallback() {
            @Override public void onComplete(long requestId) {
                if (view != webView || requestId != launchNavigation
                        || launchIntro == null || launchIntroExiting) return;

                launchVisualNavigation = requestId;
                handoffLaunchIntro();
            }
        });
    }

    private void handoffLaunchIntro() {
        if (launchIntro == null || launchIntroExiting || launchVisualNavigation != launchNavigation) return;
        if (!launchIntro.hasMotion()) {
            removeLaunchIntro();
            return;
        }
        if (launchRevealUntil < 0L) return;
        if (launchFilm != null && !launchFilmFinished) return;
        long remaining = launchRevealUntil - SystemClock.uptimeMillis();
        root.removeCallbacks(launchIntroHandoff);
        if (remaining > 0L) {
            root.postDelayed(launchIntroHandoff, remaining);
            return;
        }

        launchIntroExiting = true;
        launchIntro.finishReveal();
        if (launchPresentation != null) {
            launchPresentation.animate().alpha(0f).setDuration(LAUNCH_INTRO_EXIT_MS).start();
        }
        root.postDelayed(launchIntroRemoval, LAUNCH_INTRO_EXIT_MS);
    }

    private void expireLaunchIntro() {
        removeLaunchIntro();
        if (launchDocumentCommitted || showingOfflinePage || webView == null) return;

        launchLoadingHint = new TextView(this);
        launchLoadingHint.setText(R.string.launch_connecting);
        launchLoadingHint.setTextColor(getColor(R.color.fc_white));
        launchLoadingHint.setTextSize(14);
        launchLoadingHint.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(launchLoadingHint, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
    }

    private void removeLaunchIntro() {
        root.removeCallbacks(launchIntroTimeout);
        root.removeCallbacks(launchIntroHandoff);
        root.removeCallbacks(launchIntroRemoval);
        if (launchFilm != null) {
            ArenaLaunchFilmView film = launchFilm;
            launchFilm = null;
            film.release();
        }
        launchIntro = null;
        launchFilmFinished = false;
        launchStartedAt = -1L;
        launchRevealUntil = -1L;
        launchIntroExiting = false;
        FrameLayout presentation = launchPresentation;
        launchPresentation = null;
        if (presentation != null) {
            presentation.animate().cancel();
            presentation.removeAllViews();
            root.removeView(presentation);
        }
        flushPendingVersionDialog();
    }

    private void flushPendingVersionDialog() {
        if (launchIntro != null || pendingVersionDialog == null
                || !resumed || isFinishing() || isDestroyed()) {
            return;
        }
        Runnable action = pendingVersionDialog;
        pendingVersionDialog = null;
        action.run();
    }

    private void removeLaunchLoadingHint() {
        if (launchLoadingHint != null) {
            root.removeView(launchLoadingHint);
            launchLoadingHint = null;
        }
    }

    private void clearLaunchPresentation() {
        removeLaunchIntro();
        removeLaunchLoadingHint();
    }

    private void scheduleVersionCheck() {
        if (preferences == null) {
            return;
        }

        long now = System.currentTimeMillis();
        long lastCheckedAt = preferences.getLong(VERSION_CHECK_AT_KEY, 0L);

        if (now - lastCheckedAt < VERSION_CHECK_INTERVAL_MS) {
            return;
        }

        Thread worker = new Thread(() -> {
            HttpURLConnection connection = null;

            try {
                URL url = new URL(VERSION_CHECK_URL + BuildConfig.VERSION_CODE);
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(5000);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept", "application/json");

                int statusCode = connection.getResponseCode();

                if (statusCode < 200 || statusCode >= 300) {
                    return;
                }

                StringBuilder body = new StringBuilder();

                try (
                        BufferedReader reader = new BufferedReader(
                                new InputStreamReader(
                                        connection.getInputStream(),
                                        StandardCharsets.UTF_8
                                )
                        )
                ) {
                    String line;

                    while ((line = reader.readLine()) != null) {
                        body.append(line);
                    }
                }

                JSONObject payload = new JSONObject(body.toString());
                JSONObject data = payload.optJSONObject("data");

                if (data == null) {
                    return;
                }

                if (!data.optBoolean("updateAvailable", false)) {
                    preferences.edit()
                            .putLong(VERSION_CHECK_AT_KEY, System.currentTimeMillis())
                            .apply();
                    return;
                }

                JSONObject latest = data.optJSONObject("latest");

                if (latest == null) {
                    return;
                }

                final boolean forceUpdate = data.optBoolean("forceUpdate", false);

                if (!forceUpdate) {
                    preferences.edit()
                            .putLong(VERSION_CHECK_AT_KEY, System.currentTimeMillis())
                            .apply();
                }
                final String versionName =
                        latest.optString("versionName", "new version");
                final String releaseNotes =
                        latest.isNull("releaseNotes")
                                ? ""
                                : latest.optString("releaseNotes", "").trim();
                final String playStoreUrl = sanitizePlayStoreUrl(
                        latest.isNull("playStoreUrl")
                                ? null
                                : latest.optString("playStoreUrl", DEFAULT_PLAY_STORE_URL)
                );

                runOnUiThread(() ->
                        showVersionUpdateDialog(
                                versionName,
                                releaseNotes,
                                playStoreUrl,
                                forceUpdate
                        )
                );
            } catch (Throwable ignored) {
                // Version checks must never block app startup.
            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
        }, "fc-arena-version-check");

        worker.setDaemon(true);
        worker.start();
    }

    private void showVersionUpdateDialog(
            String latestVersionName,
            String releaseNotes,
            String playStoreUrl,
            boolean forceUpdate
    ) {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        if (launchIntro != null) {
            pendingVersionDialog = () -> showVersionUpdateDialog(
                    latestVersionName,
                    releaseNotes,
                    playStoreUrl,
                    forceUpdate
            );
            return;
        }

        StringBuilder message = new StringBuilder();
        message.append("FC Arena ")
                .append(latestVersionName)
                .append(" is available.");

        if (!releaseNotes.isEmpty()) {
            message.append("\n\n").append(releaseNotes);
        }

        final String safePlayStoreUrl = sanitizePlayStoreUrl(playStoreUrl);
        AlertDialog.Builder builder = new AlertDialog.Builder(this)
                .setTitle(forceUpdate ? "FC ARENA Update Required" : "FC ARENA Update Available")
                .setMessage(message.toString())
                .setPositiveButton(
                        "Update",
                        (dialog, which) -> openExternal(Uri.parse(safePlayStoreUrl))
                );

        if (forceUpdate) {
            builder.setCancelable(false);
        } else {
            builder.setNegativeButton("Later", null);
        }

        AlertDialog dialog = builder.create();
        dialog.setCanceledOnTouchOutside(!forceUpdate);
        dialog.show();
    }

    private void addProgressBar() {
        progressBar = new ProgressBar(
                this,
                null,
                android.R.attr.progressBarStyleHorizontal
        );
        progressBar.setMax(100);

        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                dp(3)
        );
        progressParams.gravity = Gravity.TOP;
        root.addView(progressBar, progressParams);
    }

    private void applyPushLink(Intent intent) {
        if (intent == null || intent.getData() != null) return;
        String href = intent.getStringExtra("href");
        if (href != null && href.startsWith("/") && !href.startsWith("//") && !href.contains("\\")) {
            Uri uri = Uri.parse("https://fcarena.in"+href);
            if (isAllowedUrl(uri)) intent.setData(uri);
        }
    }

    private String resolveInitialUrl(Intent intent) {
        applyPushLink(intent);
        if (intent != null && intent.getData() != null && isAllowedUrl(intent.getData())) {
            return intent.getData().toString();
        }
        return START_URL;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void createWebView() {
        destroyCurrentWebView();
        showingOfflinePage = false;
        connectionRetries = 0;

        // Cover native initialization only. A slow/offline document or a normal
        // background kill must never become a persistent startup failure.
        preferences.edit()
                .putBoolean(STARTUP_GUARD_KEY, true)
                .putBoolean(SAFE_STARTUP_GUARD_KEY, softwareRendering)
                .commit();

        webView = new WebView(this);
        // Cache policy: LOAD_DEFAULT enables HTTP cache for performance.
        // Legacy clearCache(true) removed to avoid startup stalls and unnecessary network requests.
        // HTTP cache is managed by the browser (WebView) and persists across sessions for optimal
        // offline support and load performance. Auth/session cache invalidation handled
        // separately (e.g., on logout, token refresh) where actually required. No blanket cache
        // clearing on startup or navigation to maintain performance.
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        webView.setBackgroundColor(getColor(R.color.fc_navy));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);

        // After a renderer crash, use software composition for the recovery
        // WebView. This avoids repeating device-specific GPU/WebView failures.
        if (softwareRendering) {
            webView.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        }

        FrameLayout.LayoutParams webParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        );
        root.addView(webView, 0, webParams);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(
                settings.getUserAgentString() + " FC-Arena-Android/" + BuildConfig.VERSION_NAME
        );

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        webView.addJavascriptInterface(
                new AuthPersistenceBridge(),
                "FC_ARENA_ANDROID_AUTH"
        );
        webView.addJavascriptInterface(
                new UiFeedbackBridge(),
                "FC_ARENA_ANDROID_UI"
        );

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(
                    WebView view,
                    WebResourceRequest request
            ) {
                if (!request.isForMainFrame()) {
                    return !isAllowedUrl(request.getUrl());
                }
                Uri uri = request.getUrl();
                if (handlePushAction(uri)) return true;
                if (isAllowedUrl(uri)) {
                    lastAllowedUrl = uri.toString();
                    return false;
                }
                openExternal(uri);
                return true;
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                Uri uri = Uri.parse(url);
                if (handlePushAction(uri)) return true;
                if (isAllowedUrl(uri)) {
                    lastAllowedUrl = uri.toString();
                    return false;
                }
                openExternal(uri);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (view != webView) return;
                if (launchIntro != null) {
                    launchNavigation++;
                    launchNavigationUrl = url;
                    launchDocumentCommitted = false;
                    if (launchIntroExiting) {
                        root.removeCallbacks(launchIntroRemoval);
                        if (launchPresentation != null) {
                            launchPresentation.animate().cancel();
                            launchPresentation.setAlpha(1f);
                        }
                        launchIntroExiting = false;
                    }
                }
                Uri uri = Uri.parse(url);
                if (!showingOfflinePage && isAllowedUrl(uri)) {
                    lastAllowedUrl = url;
                    pageLoadPending = true;
                    root.removeCallbacks(pageLoadTimeout);
                    if (resumed) root.postDelayed(pageLoadTimeout, PAGE_LOAD_TIMEOUT_MS);
                }
                if (progressBar != null) {
                    progressBar.setVisibility(View.VISIBLE);
                }
                super.onPageStarted(view, url, favicon);
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                if (view != webView) return;
                if (!showingOfflinePage && !isAllowedUrl(Uri.parse(url))) return;
                if (launchIntro != null && !showingOfflinePage && launchNavigationUrl != null
                        && !launchNavigationUrl.equals(url)
                        && !(url.equals(view.getUrl()) && launchNavigationUrl.equals(view.getOriginalUrl()))) return;
                finishLaunchIntro(view);
                pageLoadPending = false;
                root.removeCallbacks(pageLoadTimeout);
                if (progressBar != null) progressBar.setVisibility(View.GONE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (view != webView) return;
                Uri uri = Uri.parse(url);
                if (!showingOfflinePage && !isAllowedUrl(uri)) return;
                pageLoadPending = false;
                root.removeCallbacks(pageLoadTimeout);
                if (!showingOfflinePage) {
                    lastAllowedUrl = url;
                    connectionRetries = 0;
                    root.removeCallbacks(connectionRetry);
                    if (shouldForceFreshWeb()) {
                        preferences.edit()
                                .putBoolean(FORCE_FRESH_WEB_KEY, false)
                                .apply();
                        view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
                    }
                }
                if (progressBar != null) {
                    progressBar.setVisibility(View.GONE);
                }
                CookieManager.getInstance().flush();
                clearStartupGuard();
                super.onPageFinished(view, url);
                updateBackCallback();
                if (!showingOfflinePage) PushSupport.publish(MainActivity.this,view);
                if (!showingOfflinePage && playUpdates != null) playUpdates.publish(view);
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                super.doUpdateVisitedHistory(view, url, isReload);
                if (view == webView) updateBackCallback();
            }

            @Override
            public void onReceivedError(
                    WebView view,
                    WebResourceRequest request,
                    WebResourceError error
            ) {
                if (view != webView || request == null || !request.isForMainFrame() || error == null) {
                    return;
                }
                if (!isAllowedUrl(request.getUrl()) || !isRetryableNetworkError(error.getErrorCode())) {
                    return;
                }
                clearStartupGuard();
                showOfflinePage();
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(
                    WebView view,
                    int errorCode,
                    String description,
                    String failingUrl
            ) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M && view == webView) {
                    if (failingUrl == null || !isAllowedUrl(Uri.parse(failingUrl)) || !isRetryableNetworkError(errorCode)) {
                        return;
                    }
                    clearStartupGuard();
                    showOfflinePage();
                }
            }

            @Override
            public void onReceivedHttpError(
                    WebView view, WebResourceRequest request,
                    WebResourceResponse response
            ) {
                if (view == webView && request != null && request.isForMainFrame() && response != null
                        && isAllowedUrl(request.getUrl())
                        && (response.getStatusCode() >= 500 || response.getStatusCode() == 408)) {
                    clearStartupGuard();
                    showOfflinePage();
                }
            }

            @Override
            public boolean onRenderProcessGone(
                    WebView view,
                    RenderProcessGoneDetail detail
            ) {
                if (view != webView) return true;
                clearLaunchPresentation();
                if (isFinishing() || isDestroyed()) {
                    destroyCurrentWebView();
                    return true;
                }
                rendererCrashCount++;
                pageLoadPending = false;
                root.removeCallbacks(pageLoadTimeout);
                root.removeCallbacks(connectionRetry);
                // A picker result must never be delivered to a dead renderer.
                fileChooserCallback = null;

                if (view != null) {
                    try {
                        root.removeView(view);
                    } catch (Throwable ignored) {
                    }

                    if (view == webView) {
                        webView = null;
                        updateBackCallback();
                    }

                    try {
                        view.destroy();
                    } catch (Throwable ignored) {
                    }
                }

                if (rendererCrashCount == 1) {
                    softwareRendering = true;
                    rendererRecoveryPending = true;
                    if (resumed) root.postDelayed(rendererRecovery, 250L);
                } else {
                    clearStartupGuard();
                    showNativeFallback(
                            "The Android WebView renderer stopped more than once. "
                            + "FC Arena switched to a safe native fallback so the app will not keep crashing."
                    );
                }

                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar == null) {
                    return;
                }
                progressBar.setProgress(newProgress);
                progressBar.setVisibility(
                        newProgress >= 100 ? View.GONE : View.VISIBLE
                );
            }

            @Override
            public boolean onShowFileChooser(
                    WebView currentWebView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (fileChooserCallback != null) {
                    fileChooserCallback.onReceiveValue(null);
                }

                fileChooserCallback = filePathCallback;

                Intent chooserIntent;
                try {
                    chooserIntent = fileChooserParams.createIntent();
                    chooserIntent.addCategory(Intent.CATEGORY_OPENABLE);
                } catch (Exception error) {
                    // Complete the WebView's pending request. Clearing the
                    // reference without notifying it can leave file inputs
                    // stuck after an unavailable document provider.
                    ValueCallback<Uri[]> callback = fileChooserCallback;
                    fileChooserCallback = null;
                    if (callback != null) callback.onReceiveValue(null);
                    toast("Unable to open file picker.");
                    // We completed filePathCallback above, so WebView must
                    // not also run its default cancellation callback.
                    return true;
                }

                try {
                    startActivityForResult(chooserIntent, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (ActivityNotFoundException | SecurityException error) {
                    ValueCallback<Uri[]> callback = fileChooserCallback;
                    fileChooserCallback = null;
                    if (callback != null) callback.onReceiveValue(null);
                    toast("No file picker is available on this device.");
                    // We completed filePathCallback above, so WebView must
                    // not also run its default cancellation callback.
                    return true;
                }
            }
        });

        webView.setDownloadListener(
                (url, userAgent, contentDisposition, mimetype, contentLength) ->
                        openExternal(Uri.parse(url))
        );
        clearStartupGuard();
    }

    private void recoverRenderer() {
        if (!resumed || !rendererRecoveryPending || isFinishing() || isDestroyed()) return;
        rendererRecoveryPending = false;
        try {
            createWebView();
            String target = isAllowedUrl(Uri.parse(lastAllowedUrl)) ? lastAllowedUrl : START_URL;
            webView.loadUrl(shouldForceFreshWeb() ? withFreshWebToken(target) : target);
        } catch (Throwable error) {
            showNativeFallback(
                    "The in-app browser could not restart. Try again, or update "
                    + "Android System WebView and Chrome. You can also use your browser."
            );
        }
    }

    private void destroyCurrentWebView() {
        if (root != null) {
            root.removeCallbacks(connectionRetry);
            root.removeCallbacks(rendererRecovery);
            root.removeCallbacks(pageLoadTimeout);
        }
        pageLoadPending = false;
        if (webView == null) {
            return;
        }

        try {
            root.removeView(webView);
        } catch (Throwable ignored) {
        }

        try {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
        } catch (Throwable ignored) {
        }

        webView = null;
    }

    private boolean handlePushAction(Uri uri) {
        if (webView == null || !isAllowedUrl(uri) || webView.getUrl() == null || !isAllowedUrl(Uri.parse(webView.getUrl()))) return false;
        if ("/native/retry-connection".equals(uri.getPath())) {
            connectionRetries = 0;
            retryConnection(true);
            return true;
        }
        if ("/native/push-enable".equals(uri.getPath())) { PushSupport.enable(this,webView); return true; }
        if ("/native/push-disable".equals(uri.getPath())) { PushSupport.disable(this,webView); return true; }
        return false;
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode,permissions,grantResults);
        if (requestCode == PushSupport.REQUEST && webView != null) {
            if (grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) PushSupport.enable(this,webView);
            else PushSupport.emit(webView,false,"","Notifications were not allowed. You can enable them in Android Settings.");
        }
    }

    private boolean shouldForceFreshWeb() {
        return preferences != null
                && preferences.getBoolean(FORCE_FRESH_WEB_KEY, false);
    }

    private String withFreshWebToken(String url) {
        Uri uri = Uri.parse(url);

        if (!isAllowedUrl(uri)) {
            return START_URL;
        }

        return uri.buildUpon()
                .appendQueryParameter(
                        FRESH_WEB_QUERY_KEY,
                        String.valueOf(BuildConfig.VERSION_CODE)
                )
                .build()
                .toString();
    }

    private static String sanitizePlayStoreUrl(String raw) {
        if (raw == null) return DEFAULT_PLAY_STORE_URL;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return DEFAULT_PLAY_STORE_URL;
        try {
            Uri uri = Uri.parse(trimmed);
            if ("https".equalsIgnoreCase(uri.getScheme())
                    && "play.google.com".equalsIgnoreCase(uri.getHost())
                    && (uri.getPort() == -1 || uri.getPort() == 443)
                    && uri.getUserInfo() == null
                    && "/store/apps/details".equals(uri.getPath())
                    && "in.fcarena.app".equals(uri.getQueryParameter("id"))) {
                return uri.toString();
            }
        } catch (RuntimeException ignored) {
            // Fall back to the hardcoded official Play Store listing.
        }
        return DEFAULT_PLAY_STORE_URL;
    }

    private static boolean isRetryableNetworkError(int errorCode) {
        return errorCode == WebViewClient.ERROR_HOST_LOOKUP
                || errorCode == WebViewClient.ERROR_CONNECT
                || errorCode == WebViewClient.ERROR_TIMEOUT
                || errorCode == WebViewClient.ERROR_IO
                || errorCode == WebViewClient.ERROR_UNKNOWN;
    }

    private boolean isAllowedUrl(Uri uri) {
        if (uri == null) {
            return false;
        }

        String scheme = uri.getScheme();
        String host = uri.getHost();
        int port = uri.getPort();

        return "https".equalsIgnoreCase(scheme)
                && host != null
                && ALLOWED_HOST.equalsIgnoreCase(host)
                && (port == -1 || port == 443)
                && uri.getUserInfo() == null;
    }

    private void openExternal(Uri uri) {
        if (uri == null || !("https".equalsIgnoreCase(uri.getScheme())
                || "mailto".equalsIgnoreCase(uri.getScheme())
                || "tel".equalsIgnoreCase(uri.getScheme()))) {
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException error) {
            toast("No app can open this link.");
        }
    }

    private void openWebsiteInBrowser() {
        // Resolve browsers using a generic URL, then target their package.
        // An ordinary FC Arena ACTION_VIEW can resolve straight back to this
        // Activity through verified App Links, trapping users on the fallback.
        Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.example.com/"));
        probe.addCategory(Intent.CATEGORY_BROWSABLE);
        PackageManager manager = getPackageManager();
        List<ResolveInfo> browsers = manager.queryIntentActivities(probe, PackageManager.MATCH_DEFAULT_ONLY);
        ResolveInfo preferred = manager.resolveActivity(probe, PackageManager.MATCH_DEFAULT_ONLY);
        List<Intent> choices = new ArrayList<>();
        for (ResolveInfo browser : browsers) {
            if (browser.activityInfo == null || getPackageName().equals(browser.activityInfo.packageName)) continue;
            Intent target = new Intent(Intent.ACTION_VIEW, Uri.parse(START_URL));
            target.addCategory(Intent.CATEGORY_BROWSABLE);
            target.setPackage(browser.activityInfo.packageName);
            if (preferred != null && preferred.activityInfo != null
                    && browser.activityInfo.packageName.equals(preferred.activityInfo.packageName)) {
                choices.add(0, target);
            } else {
                choices.add(target);
            }
        }
        if (choices.isEmpty()) {
            toast("Install or enable a web browser to open FC Arena.");
            return;
        }
        for (Intent choice : choices) {
            try {
                startActivity(choice);
                return;
            } catch (ActivityNotFoundException | SecurityException ignored) {
                // A browser may have been disabled since it was resolved.
            }
        }
        toast("No browser could open FC Arena.");
    }

    private void showOfflinePage() {
        clearLaunchPresentation();
        pageLoadPending = false;
        root.removeCallbacks(pageLoadTimeout);
        if (webView == null) {
            showNativeFallback(
                    "FC Arena could not connect right now. "
                    + "You can open the secure website and try again."
            );
            return;
        }

        if (showingOfflinePage) {
            scheduleConnectionRetry();
            return;
        }
        showingOfflinePage = true;

        String html =
                "<!doctype html><html><head>"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<style>"
                + "body{margin:0;background:#0C1722;color:#F5F6F4;font-family:-apple-system,BlinkMacSystemFont,sans-serif;"
                + "min-height:100vh;display:flex;align-items:center;justify-content:center;text-align:center}"
                + ".card{margin:20px;padding:28px 24px;max-width:400px;background:#14222E;"
                + "border:1px solid rgba(217,185,119,0.22);border-radius:18px}"
                + ".crest{display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(217,185,119,0.12);"
                + "color:#D9B977;font-size:11px;font-weight:700;letter-spacing:.14em;margin-bottom:10px}"
                + "h2{margin:0 0 10px;color:#F5F6F4;letter-spacing:.08em;font-size:20px}"
                + "p{margin:0 0 22px;color:#B7C4D3;line-height:1.55;font-size:14px}"
                + "button{background:#D9B977;color:#17202A;border:0;border-radius:12px;"
                + "padding:13px 22px;font-weight:800;font-size:15px;width:100%}"
                + "</style></head><body><div class=\"card\">"
                + "<div class=\"crest\">OFFLINE RECOVERY</div>"
                + "<h2>FC ARENA</h2><p>FC Arena or your connection is temporarily unavailable. "
                + "We will retry automatically once signal returns. You can also try again below.</p>"
                + "<button onclick=\"location.href='https://fcarena.in/native/retry-connection'\">Try again</button>"
                + "</div></body></html>";

        webView.loadDataWithBaseURL(
                START_URL,
                html,
                "text/html",
                "UTF-8",
                null
        );
        scheduleConnectionRetry();
    }

    private boolean hasInternetConnection() {
        if (connectivityManager == null) return true;
        try {
            NetworkCapabilities capabilities = connectivityManager.getNetworkCapabilities(
                    connectivityManager.getActiveNetwork());
            return capabilities != null
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        } catch (RuntimeException ignored) {
            return true;
        }
    }

    private void scheduleConnectionRetry() {
        root.removeCallbacks(connectionRetry);
        if (!resumed || !showingOfflinePage || connectionRetries >= MAX_CONNECTION_RETRIES
                || !hasInternetConnection()) return;
        long delay = Math.min(30_000L, 2_000L << connectionRetries);
        connectionRetries++;
        root.postDelayed(connectionRetry, delay);
    }

    private void retryConnection() {
        retryConnection(false);
    }

    private void retryConnection(boolean userInitiated) {
        if (!resumed || !showingOfflinePage || webView == null
                || isFinishing() || isDestroyed() || (!userInitiated && !hasInternetConnection())) return;
        root.removeCallbacks(connectionRetry);
        showingOfflinePage = false;
        String target = isAllowedUrl(Uri.parse(lastAllowedUrl)) ? lastAllowedUrl : START_URL;
        webView.loadUrl(shouldForceFreshWeb() ? withFreshWebToken(target) : target);
    }

    private void startNetworkRecovery() {
        if (networkCallback != null) return;
        connectivityManager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (connectivityManager == null) return;
        networkValidated = false;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
                boolean validated = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                runOnUiThread(() -> {
                    boolean recovered = validated && !networkValidated;
                    networkValidated = validated;
                    if (resumed && recovered && showingOfflinePage) {
                        connectionRetries = 0;
                        root.removeCallbacks(connectionRetry);
                        root.postDelayed(connectionRetry, 500L);
                    }
                });
            }

            @Override
            public void onLost(Network network) {
                runOnUiThread(() -> networkValidated = false);
            }
        };
        try { connectivityManager.registerDefaultNetworkCallback(networkCallback); }
        catch (RuntimeException ignored) { networkCallback = null; }
        if (showingOfflinePage) scheduleConnectionRetry();
    }

    private void stopNetworkRecovery() {
        if (root != null) root.removeCallbacks(connectionRetry);
        if (connectivityManager != null && networkCallback != null) {
            try { connectivityManager.unregisterNetworkCallback(networkCallback); }
            catch (RuntimeException ignored) { /* The Activity may already be stopped. */ }
        }
        networkCallback = null;
    }

    private void showNativeFallback(String messageText) {
        clearLaunchPresentation();
        rendererRecoveryPending = false;
        destroyCurrentWebView();
        clearStartupGuard();

        root.removeAllViews();
        progressBar = null;

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dp(26), dp(28), dp(26), dp(28));
        panel.setBackgroundColor(0xFF0C1722);

        TextView title = new TextView(this);
        title.setText("FC ARENA");
        title.setTextColor(0xFFD9B977);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setLetterSpacing(0.08f);
        title.setTextSize(26);
        title.setGravity(Gravity.CENTER);

        TextView message = new TextView(this);
        message.setText(messageText);
        message.setTextColor(0xFFD7E0EA);
        message.setTextSize(15);
        message.setGravity(Gravity.CENTER);
        message.setPadding(0, dp(14), 0, dp(22));

        Button openButton = styleFallbackButton(new Button(this), false);
        openButton.setText("Open FC Arena Website");
        openButton.setOnClickListener(
                view -> openWebsiteInBrowser()
        );

        Button retryButton = styleFallbackButton(new Button(this), true);
        retryButton.setText("Try FC Arena Again");
        retryButton.setOnClickListener(view -> {
            rendererCrashCount = 0;
            softwareRendering = true;
            root.removeAllViews();
            addProgressBar();

            try {
                createWebView();
                String target = isAllowedUrl(Uri.parse(lastAllowedUrl)) ? lastAllowedUrl : START_URL;
                webView.loadUrl(shouldForceFreshWeb() ? withFreshWebToken(target) : target);
            } catch (Throwable error) {
                showNativeFallback(
                        "The in-app browser still cannot start on this device. "
                        + "Please use the secure website button."
                );
            }
        });

        Button updateButton = styleFallbackButton(new Button(this), false);
        updateButton.setText("Update Android System WebView");
        updateButton.setOnClickListener(view -> openExternal(Uri.parse(
                "https://play.google.com/store/apps/details?id=com.google.android.webview")));

        panel.addView(title);
        panel.addView(message);
        panel.addView(retryButton);
        panel.addView(openButton);
        panel.addView(updateButton);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(panel);
        root.addView(
                scroll,
                new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                )
        );
    }

    private void clearStartupGuard() {
        if (preferences != null) {
            preferences.edit()
                    .remove(STARTUP_GUARD_KEY)
                    .remove(SAFE_STARTUP_GUARD_KEY)
                    .commit();
        }
    }

    private Button styleFallbackButton(Button button, boolean primary) {
        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(12));
        if (primary) {
            background.setColor(0xFFD9B977);
            button.setTextColor(0xFF17202A);
        } else {
            background.setColor(0xFF14222E);
            background.setStroke(dp(1), 0x44D9B977);
            button.setTextColor(0xFFF5F6F4);
        }
        button.setBackground(background);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setPadding(dp(18), dp(12), dp(18), dp(12));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = dp(10);
        button.setLayoutParams(params);
        return button;
    }

    private void updateBackCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        boolean shouldIntercept = webView != null && webView.canGoBack() && !showingOfflinePage;
        try {
            OnBackInvokedDispatcher dispatcher = getOnBackInvokedDispatcher();
            if (shouldIntercept && !predictiveBackRegistered) {
                if (predictiveBackCallback == null) {
                    predictiveBackCallback = () -> {
                        if (webView != null && webView.canGoBack()) {
                            showingOfflinePage = false;
                            connectionRetries = 0;
                            if (root != null) root.removeCallbacks(connectionRetry);
                            webView.goBack();
                        }
                        updateBackCallback();
                    };
                }
                dispatcher.registerOnBackInvokedCallback(
                        OnBackInvokedDispatcher.PRIORITY_DEFAULT, predictiveBackCallback);
                predictiveBackRegistered = true;
            } else if (!shouldIntercept && predictiveBackRegistered && predictiveBackCallback != null) {
                dispatcher.unregisterOnBackInvokedCallback(predictiveBackCallback);
                predictiveBackRegistered = false;
            }
        } catch (RuntimeException ignored) {
            // Best-effort registration; legacy onBackPressed handles fallback.
        }
    }

    private int dp(int value) {
        return Math.round(
                value * getResources().getDisplayMetrics().density
        );
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        applyPushLink(intent);
        setIntent(intent);

        if (
            webView != null
            && intent != null
            && intent.getData() != null
            && isAllowedUrl(intent.getData())
        ) {
            lastAllowedUrl = intent.getData().toString();
            showingOfflinePage = false;
            connectionRetries = 0;
            root.removeCallbacks(connectionRetry);
            webView.loadUrl(lastAllowedUrl);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        root.removeCallbacks(updateRefresh);
        updateRefresh.run();
        startNetworkRecovery();
        if (rendererRecoveryPending) root.postDelayed(rendererRecovery, 250L);
        if (pageLoadPending) root.postDelayed(pageLoadTimeout, PAGE_LOAD_TIMEOUT_MS);
        if (webView != null) {
            webView.onResume();
        }
        flushPendingVersionDialog();
        // FCM may rotate its token while the app is backgrounded or updated.
        // Publish the current token using the existing authenticated web bridge.
        if (!showingOfflinePage && webView != null && webView.getUrl() != null
                && isAllowedUrl(Uri.parse(webView.getUrl()))) {
            try {
                PushSupport.publish(this, webView);
            } catch (RuntimeException ignored) {
                // Push refresh is optional and must not interrupt app resume.
            }
        }
    }

    @Override
    protected void onPause() {
        clearLaunchPresentation();
        resumed = false;
        root.removeCallbacks(updateRefresh);
        root.removeCallbacks(rendererRecovery);
        root.removeCallbacks(pageLoadTimeout);
        stopNetworkRecovery();
        if (webView != null) {
            // Pause this view's animations/location work while another app or
            // the photo picker is foregrounded. Do not pause global JS timers:
            // uploads/auth callbacks must still be allowed to complete.
            webView.onPause();
            // No browser APIs are needed while the native fallback is showing:
            // the WebView provider itself may be unavailable on this device.
            // Persist the refresh cookie before Android can kill this process.
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null && !showingOfflinePage) {
            webView.saveState(outState);
        }
        super.onSaveInstanceState(outState);
    }

    @Override
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            showingOfflinePage = false;
            connectionRetries = 0;
            if (root != null) root.removeCallbacks(connectionRetry);
            webView.goBack();
            updateBackCallback();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (
            requestCode == FILE_CHOOSER_REQUEST
            && fileChooserCallback != null
        ) {
            Uri[] result = WebChromeClient.FileChooserParams.parseResult(
                    resultCode,
                    data
            );
            fileChooserCallback.onReceiveValue(result);
            fileChooserCallback = null;
            return;
        }

        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && predictiveBackRegistered && predictiveBackCallback != null) {
            try {
                getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(predictiveBackCallback);
            } catch (RuntimeException ignored) { }
            predictiveBackRegistered = false;
        }
        clearLaunchPresentation();
        pendingVersionDialog = null;
        root.removeCallbacks(updateRefresh);
        stopNetworkRecovery();
        clearStartupGuard();

        if (fileChooserCallback != null) {
            fileChooserCallback.onReceiveValue(null);
            fileChooserCallback = null;
        }

        destroyCurrentWebView();

        super.onDestroy();
    }
}
