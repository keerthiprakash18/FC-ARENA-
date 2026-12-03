package in.fcarena.app;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;

/** Debug-only entry point for synthetic notification screenshots in emulators. */
public final class NotificationPreviewActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (!BuildConfig.DEBUG) { finish(); return; }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel("announcements", "League & tournament announcements", NotificationManager.IMPORTANCE_DEFAULT));
        }
        manager.notify("synthetic-brand-preview", 901, ArenaNotificationFactory.create(this,
                "synthetic-brand-preview", "Finals kickoff updated", "Arena Cup · Kickoff is at 8pm. Please be ready 10 minutes early.",
                "/notifications", "ANNOUNCEMENT_PUBLISHED"));
        finish();
    }
}
