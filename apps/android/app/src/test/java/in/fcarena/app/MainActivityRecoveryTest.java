package in.fcarena.app;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.widget.Button;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.annotation.LooperMode;
import org.robolectric.shadow.api.Shadow;
import org.robolectric.shadows.ShadowWebView;

import java.lang.reflect.Field;
import java.time.Duration;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 35}, application = Application.class)
@LooperMode(LooperMode.Mode.PAUSED)
public class MainActivityRecoveryTest {
    private SharedPreferences preferences;
    private ActivityController<MainActivity> controller;

    @Before public void prepare() {
        preferences = RuntimeEnvironment.getApplication()
                .getSharedPreferences("fc_arena_android", Context.MODE_PRIVATE);
        preferences.edit().clear()
                .putInt("installed_version_code", BuildConfig.VERSION_CODE)
                .putLong("version_check_at", System.currentTimeMillis())
                // Existing recovery tests exercise the legacy Canvas fallback.
                // The cinematic MP4 has a separate immutable-file acceptance test.
                .putBoolean("launch_film_enabled", false)
                .commit();
        ConnectivityManager manager = RuntimeEnvironment.getApplication()
                .getSystemService(ConnectivityManager.class);
        NetworkCapabilities capabilities = new NetworkCapabilities();
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        shadowOf(manager).setNetworkCapabilities(manager.getActiveNetwork(), capabilities);
    }

    @After public void close() {
        if (controller != null) controller.pause().stop().destroy();
    }

    private MainActivity launch() {
        controller = Robolectric.buildActivity(MainActivity.class).create().start().resume().visible();
        return controller.get();
    }

    @Test public void signedHttpsCardDownloadOpensAnExternalViewer() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        String url = "https://api.fcarena.in/api/players/card-exports/81fb40f4-7e4f-40a6-a429-c87dd7242ae2?grant=fixture.signature";
        assertNotNull(shadowOf(view).getDownloadListener());
        shadowOf(view).getDownloadListener().onDownloadStart(url, "FC-Arena-Android/1.0.17", "attachment; filename=FC-ARENA.png", "image/png", 2048);
        Intent download = shadowOf(activity).getNextStartedActivity();
        assertNotNull("An HTTPS card must reach the Android viewer", download);
        assertEquals(Intent.ACTION_VIEW, download.getAction());
        assertEquals(Uri.parse(url), download.getData());
        assertEquals("api.fcarena.in", download.getData().getHost());
        assertFalse((boolean) field(activity, "showingOfflinePage"));
    }

    private static Object field(MainActivity activity, String name) throws Exception {
        Field field = MainActivity.class.getDeclaredField(name);
        field.setAccessible(true);
        return field.get(activity);
    }

    private static WebView web(MainActivity activity) throws Exception {
        return (WebView) field(activity, "webView");
    }

    private static void drawLaunchFrame(ArenaLaunchView intro) {
        intro.layout(0, 0, 360, 800);
        intro.draw(new Canvas(Bitmap.createBitmap(360, 800, Bitmap.Config.ARGB_8888)));
        shadowOf(Looper.getMainLooper()).idle();
    }

    @Test public void coldIntroExpiresWithoutBlockingLoadAndDoesNotReplayOnResume() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        ArenaLaunchView intro = (ArenaLaunchView) field(activity, "launchIntro");
        assertNotNull(intro);
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO, intro.getImportantForAccessibility());
        assertEquals("https://fcarena.in/dashboard", shadowOf(view).getLastLoadedUrl());

        view.getWebViewClient().onPageStarted(view, "https://fcarena.in/dashboard", null);
        drawLaunchFrame(intro);
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1_200));
        assertNull(field(activity, "launchIntro"));
        assertNull(intro.getParent());
        assertNotNull(field(activity, "launchLoadingHint"));
        assertTrue((boolean) field(activity, "pageLoadPending"));
        view.getWebViewClient().onPageCommitVisible(view, "https://fcarena.in/dashboard");
        assertNull(field(activity, "launchLoadingHint"));

        controller.pause().resume();
        assertSame(view, web(activity));
        assertNull(field(activity, "launchIntro"));
    }

    @Test @Config(shadows = LaunchWebViewShadow.class)
    public void introWaitsForCurrentVisualFrameAndIgnoresSupersededNavigation() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        LaunchWebViewShadow visualState = Shadow.extract(view);
        String dashboard = "https://fcarena.in/dashboard";
        String login = "https://fcarena.in/login";
        drawLaunchFrame((ArenaLaunchView) field(activity, "launchIntro"));

        view.getWebViewClient().onPageCommitVisible(view, "about:blank");
        assertNull(visualState.callback);
        assertNotNull(field(activity, "launchIntro"));

        view.getWebViewClient().onPageStarted(view, dashboard, null);
        view.getWebViewClient().onPageFinished(view, "about:blank");
        assertTrue((boolean) field(activity, "pageLoadPending"));
        view.getWebViewClient().onPageCommitVisible(view, dashboard);
        assertNotNull(field(activity, "launchIntro"));
        WebView.VisualStateCallback earlierFrame = visualState.callback;
        long earlierNavigation = visualState.requestId;

        view.getWebViewClient().onPageStarted(view, login, null);
        view.getWebViewClient().onPageCommitVisible(view, dashboard);
        assertSame(earlierFrame, visualState.callback);
        assertTrue((boolean) field(activity, "pageLoadPending"));
        earlierFrame.onComplete(earlierNavigation);
        assertNotNull(field(activity, "launchIntro"));

        view.getWebViewClient().onPageCommitVisible(view, login);
        visualState.callback.onComplete(visualState.requestId);
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ArenaLaunchView.REVEAL_DURATION_MS + 240));
        assertNull(field(activity, "launchIntro"));
    }

    @Test @Config(shadows = LaunchWebViewShadow.class)
    public void fastWebViewWaitsForTheVisiblePitchRevealBeforeFading() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        LaunchWebViewShadow visualState = Shadow.extract(view);
        ArenaLaunchView intro = (ArenaLaunchView) field(activity, "launchIntro");
        assertTrue(intro.hasMotion());
        String dashboard = "https://fcarena.in/dashboard";

        view.getWebViewClient().onPageStarted(view, dashboard, null);
        view.getWebViewClient().onPageCommitVisible(view, dashboard);
        visualState.callback.onComplete(visualState.requestId);
        assertFalse((boolean) field(activity, "launchIntroExiting"));

        drawLaunchFrame(intro);
        long remaining = (long) field(activity, "launchRevealUntil") - SystemClock.uptimeMillis();
        assertTrue("The reveal must still have time to play", remaining > 100L);
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(remaining - 100L));
        assertSame(intro, field(activity, "launchIntro"));
        assertFalse((boolean) field(activity, "launchIntroExiting"));

        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(350));
        assertNull(field(activity, "launchIntro"));
    }

    @Test @Config(shadows = LaunchWebViewShadow.class)
    public void aNewNavigationDuringFadeWaitsForItsOwnVisibleFrame() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        LaunchWebViewShadow visualState = Shadow.extract(view);
        ArenaLaunchView intro = (ArenaLaunchView) field(activity, "launchIntro");
        drawLaunchFrame(intro);
        String dashboard = "https://fcarena.in/dashboard";
        String login = "https://fcarena.in/login";

        view.getWebViewClient().onPageStarted(view, dashboard, null);
        view.getWebViewClient().onPageCommitVisible(view, dashboard);
        long remaining = (long) field(activity, "launchRevealUntil") - SystemClock.uptimeMillis();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(Math.max(0L, remaining) + 1L));
        visualState.callback.onComplete(visualState.requestId);
        assertTrue((boolean) field(activity, "launchIntroExiting"));
        assertSame(intro, field(activity, "launchIntro"));

        view.getWebViewClient().onPageStarted(view, login, null);
        assertFalse((boolean) field(activity, "launchIntroExiting"));
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(165));
        assertSame(intro, field(activity, "launchIntro"));
        assertEquals(1f, intro.getAlpha(), 0f);

        view.getWebViewClient().onPageCommitVisible(view, login);
        visualState.callback.onComplete(visualState.requestId);
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(240));
        assertNull(field(activity, "launchIntro"));
    }

    @Test public void recreatedActivitySkipsTheColdIntro() throws Exception {
        controller = Robolectric.buildActivity(MainActivity.class)
                .create(new android.os.Bundle()).start().resume().visible();
        assertNull(field(controller.get(), "launchIntro"));
    }

    @Implements(WebView.class)
    public static class LaunchWebViewShadow extends ShadowWebView {
        private long requestId;
        private WebView.VisualStateCallback callback;

        @Implementation protected void postVisualStateCallback(long id, WebView.VisualStateCallback callback) {
            requestId = id;
            this.callback = callback;
        }
    }

    private static Button button(View view, String text) {
        if (view instanceof Button && text.contentEquals(((Button) view).getText())) return (Button) view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                Button found = button(group.getChildAt(i), text);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static RenderProcessGoneDetail crashedRenderer() {
        return new RenderProcessGoneDetail() {
            @Override public boolean didCrash() { return true; }
            @Override public int rendererPriorityAtExit() { return 2; }
        };
    }

    @Test public void legacyStartupMarkerRecoversWithoutBlockingScreen() throws Exception {
        preferences.edit().putBoolean("startup_guard", true).commit();
        MainActivity activity = launch();
        assertNotNull("Legacy flag must automatically retry the in-app browser", web(activity));
        assertEquals(View.LAYER_TYPE_SOFTWARE, web(activity).getLayerType());
        assertEquals("https://fcarena.in/dashboard", shadowOf(web(activity)).getLastLoadedUrl());
        assertFalse(preferences.getBoolean("startup_guard", false));
        assertNull(button(activity.getWindow().getDecorView(), "Try FC Arena Again"));
    }

    @Test public void slowDocumentDoesNotLeaveCrashMarker() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        view.getWebViewClient().onPageStarted(view, "https://fcarena.in/dashboard", null);
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(4));
        assertFalse("Network loading must not be classified as a native startup crash",
                preferences.getBoolean("startup_guard", false));
        assertFalse((boolean) field(activity, "showingOfflinePage"));
    }

    @Test public void hungDocumentShowsRecoveryAndKeepsRetryDestination() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        view.getWebViewClient().onPageStarted(view, "https://fcarena.in/fixtures", null);
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(20));
        assertTrue((boolean) field(activity, "showingOfflinePage"));
        assertEquals("https://fcarena.in/fixtures", field(activity, "lastAllowedUrl"));
        assertFalse(preferences.getBoolean("startup_guard", false));
        // A user retry must load the failed page, not the offline HTML document.
        view.loadUrl("https://fcarena.in/dashboard");
        assertTrue(view.getWebViewClient().shouldOverrideUrlLoading(
                view, "https://fcarena.in/native/retry-connection"));
        assertFalse((boolean) field(activity, "showingOfflinePage"));
        assertEquals("https://fcarena.in/fixtures", shadowOf(view).getLastLoadedUrl());
    }

    @Test public void visibleDocumentDoesNotTimeoutOnSlowSubresources() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        view.getWebViewClient().onPageStarted(view, "https://fcarena.in/dashboard", null);
        view.getWebViewClient().onPageCommitVisible(view, "https://fcarena.in/dashboard");
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(25));
        assertFalse((boolean) field(activity, "showingOfflinePage"));
    }

    @Test public void timeoutPausesWhileAppIsInBackground() throws Exception {
        MainActivity activity = launch();
        WebView view = web(activity);
        view.getWebViewClient().onPageStarted(view, "https://fcarena.in/dashboard", null);
        controller.pause();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(30));
        assertFalse((boolean) field(activity, "showingOfflinePage"));
        controller.resume();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(20));
        assertTrue((boolean) field(activity, "showingOfflinePage"));
    }

    @Test public void rendererRecoversOnceAndBoundsRepeatedFailures() throws Exception {
        MainActivity activity = launch();
        WebView first = web(activity);
        first.getWebViewClient().onRenderProcessGone(first, crashedRenderer());
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(250));
        WebView recovered = web(activity);
        assertNotNull(recovered);
        assertNotSame(first, recovered);
        assertNull(field(activity, "launchIntro"));
        assertEquals(View.LAYER_TYPE_SOFTWARE, recovered.getLayerType());
        assertEquals("https://fcarena.in/dashboard", shadowOf(recovered).getLastLoadedUrl());
        recovered.getWebViewClient().onRenderProcessGone(recovered, crashedRenderer());
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1));
        assertNull(web(activity));
        assertNotNull(button(activity.getWindow().getDecorView(), "Try FC Arena Again"));
    }

    @Test public void rendererRecoveryWaitsUntilForeground() throws Exception {
        MainActivity activity = launch();
        WebView first = web(activity);
        controller.pause();
        first.getWebViewClient().onRenderProcessGone(first, crashedRenderer());
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1));
        assertNull("Do not create a replacement renderer in background", web(activity));
        controller.resume();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(250));
        assertNotNull(web(activity));
    }

    @Test public void retryFromNativeFallbackPreservesSessionAndFreshUpdate() throws Exception {
        preferences.edit().putBoolean("startup_guard", true).putBoolean("safe_startup_guard", true)
                .putBoolean("force_fresh_web_after_update", true).putString("user_setting", "kept").commit();
        CookieManager.getInstance().setCookie("https://fcarena.in", "session=retained; Secure");
        MainActivity activity = launch();
        assertNull(web(activity));
        Button retry = button(activity.getWindow().getDecorView(), "Try FC Arena Again");
        assertNotNull(retry);
        retry.performClick();
        assertNotNull(web(activity));
        assertTrue(shadowOf(web(activity)).getLastLoadedUrl().contains("fc_native_refresh=" + BuildConfig.VERSION_CODE));
        assertTrue(CookieManager.getInstance().getCookie("https://fcarena.in").contains("session=retained"));
        assertEquals("kept", preferences.getString("user_setting", ""));
        assertFalse(preferences.getBoolean("startup_guard", false));
    }

    @Test public void websiteFallbackTargetsBrowserInsteadOfVerifiedAppLink() throws Exception {
        preferences.edit().putBoolean("startup_guard", true).putBoolean("safe_startup_guard", true).commit();
        MainActivity activity = launch();
        Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.example.com/"));
        probe.addCategory(Intent.CATEGORY_BROWSABLE);
        ResolveInfo browser = new ResolveInfo();
        browser.activityInfo = new ActivityInfo();
        browser.activityInfo.name = "BrowserActivity";
        browser.activityInfo.packageName = "test.browser";
        shadowOf(activity.getPackageManager()).addResolveInfoForIntent(probe, browser);
        button(activity.getWindow().getDecorView(), "Open FC Arena Website").performClick();
        Intent opened = shadowOf(activity).getNextStartedActivity();
        assertNotNull(opened);
        assertEquals("test.browser", opened.getPackage());
        assertEquals("https://fcarena.in/dashboard", opened.getDataString());
    }

    @Test public void updateClearsLegacyFailureWithoutClearingUserPreferences() throws Exception {
        preferences.edit().putInt("installed_version_code", BuildConfig.VERSION_CODE - 1)
                .putBoolean("startup_guard", true).putBoolean("safe_startup_guard", true)
                .putString("user_setting", "kept").commit();
        MainActivity activity = launch();
        assertNotNull(web(activity));
        assertEquals("kept", preferences.getString("user_setting", ""));
        assertTrue(shadowOf(web(activity)).getLastLoadedUrl().contains("fc_native_refresh=" + BuildConfig.VERSION_CODE));
        assertEquals(View.LAYER_TYPE_NONE, web(activity).getLayerType());
    }

    @Test public void launchFilmPlaysOnEveryColdOpenEvenWithLegacySeenFlagAndSkipsOnResume() throws Exception {
        preferences.edit()
                .putInt("installed_version_code", BuildConfig.VERSION_CODE - 1)
                .putBoolean("launch_film_enabled", true)
                .putBoolean("launch_film_seen", true)
                .commit();
        MainActivity firstLaunch = launch();
        assertFalse("Upgrade must clear legacy launch_film_seen lockout",
                preferences.contains("launch_film_seen"));
        ArenaLaunchFilmView film = (ArenaLaunchFilmView) field(firstLaunch, "launchFilm");
        assertNotNull("Cold launch must present the 7-second brand film", film);
        View skipButton = null;
        for (int i = 0; i < film.getChildCount(); i++) {
            View child = film.getChildAt(i);
            if (child instanceof android.widget.TextView
                    && "Skip the FC ARENA opening film".contentEquals(child.getContentDescription())) {
                skipButton = child;
                break;
            }
        }
        assertNotNull("Opening film must provide a Skip control", skipButton);
        skipButton.performClick();
        assertTrue((boolean) field(firstLaunch, "launchFilmFinished"));
        assertFalse("Skipping the film must not permanently disable future cold opens",
                preferences.getBoolean("launch_film_seen", false));

        controller.pause().resume();
        assertNull("Warm resume must never replay the opening film",
                field(firstLaunch, "launchFilm"));
        controller.pause().stop().destroy();

        controller = Robolectric.buildActivity(MainActivity.class).create().start().resume().visible();
        assertNotNull("Repeat cold opens must still present the 7-second brand film",
                field(controller.get(), "launchFilm"));
        assertNotNull(field(controller.get(), "launchIntro"));
    }

    @Test public void failedLaunchFilmKeepsFallbackRevealAndDoesNotLockOutFutureLaunches() throws Exception {
        preferences.edit().putBoolean("launch_film_enabled", true).remove("launch_film_seen").commit();
        MainActivity activity = launch();
        assertNotNull(field(activity, "launchFilm"));

        java.lang.reflect.Method onFinished =
                MainActivity.class.getDeclaredMethod("onLaunchFilmFinished", boolean.class);
        onFinished.setAccessible(true);
        onFinished.invoke(activity, false);

        assertNull("Failed film must release immediately", field(activity, "launchFilm"));
        assertFalse("Playback failure must not persist launch_film_seen",
                preferences.getBoolean("launch_film_seen", false));
        long remaining = (long) field(activity, "launchRevealUntil") - SystemClock.uptimeMillis();
        assertTrue("Fallback crest reveal must keep visible duration when film fails before first frame",
                remaining > 100L);
        controller.pause().stop().destroy();

        controller = Robolectric.buildActivity(MainActivity.class).create().start().resume().visible();
        assertNotNull("Next cold open must retry the 7-second brand film",
                field(controller.get(), "launchFilm"));
    }

    @Test public void playbackStartExtendsWatchdogWithoutTrappingStartup() throws Exception {
        preferences.edit().putBoolean("launch_film_enabled", true).commit();
        MainActivity activity = launch();
        ArenaLaunchFilmView film = (ArenaLaunchFilmView) field(activity, "launchFilm");
        assertNotNull(film);
        drawLaunchFrame((ArenaLaunchView) field(activity, "launchIntro"));

        // Simulate a slower decoder taking 4s before playback actually starts.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(4));
        java.lang.reflect.Method onStarted =
                MainActivity.class.getDeclaredMethod("onLaunchFilmPlaybackStarted");
        onStarted.setAccessible(true);
        onStarted.invoke(activity);

        // At 10s total (6s into playback), the film must still be running.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6));
        assertSame(film, field(activity, "launchFilm"));

        // Once the bounded post-start watchdog expires, startup must never stay trapped.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(4));
        assertNull(field(activity, "launchFilm"));
        assertNull(field(activity, "launchIntro"));
        assertNotNull(field(activity, "launchLoadingHint"));
    }

    @Test public void versionUpdateDialogWaitsUntilLaunchIntroFinishes() throws Exception {
        MainActivity activity = launch();
        assertNotNull(field(activity, "launchIntro"));

        java.lang.reflect.Method showDialog = MainActivity.class.getDeclaredMethod(
                "showVersionUpdateDialog",
                String.class, String.class, String.class, boolean.class);
        showDialog.setAccessible(true);
        showDialog.invoke(activity, "1.0.24", "Intro fix",
                "https://play.google.com/store/apps/details?id=in.fcarena.app", false);

        assertNull("Update dialog must not interrupt the active launch intro",
                org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog());
        assertNotNull(field(activity, "pendingVersionDialog"));

        drawLaunchFrame((ArenaLaunchView) field(activity, "launchIntro"));
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1_250));
        assertNull(field(activity, "launchIntro"));
        assertNotNull("Queued update dialog must appear after the launch intro ends",
                org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog());
    }
}
