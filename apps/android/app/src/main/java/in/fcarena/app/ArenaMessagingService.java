package in.fcarena.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.concurrent.atomic.AtomicInteger;

public final class ArenaMessagingService extends FirebaseMessagingService {
    private static final AtomicInteger FALLBACK_NOTIFICATION_ID = new AtomicInteger(1000);

    @Override public void onNewToken(String token) {
        super.onNewToken(token);
        if (token == null || token.trim().isEmpty()) return;
        getSharedPreferences(PushSupport.PREFS, MODE_PRIVATE)
                .edit()
                .putString("pending_token", token.trim())
                .putBoolean("token_refresh_pending", true)
                .apply();
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        if (!PushSupport.enabled(this) || !PushSupport.initialize(this)) return;
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        String id = message.getData().get("notificationId");
        boolean hasId = id != null && !id.trim().isEmpty();
        int requestId = hasId ? id.hashCode() : FALLBACK_NOTIFICATION_ID.incrementAndGet();
        String safeTag = hasId ? id : "fc-arena-" + requestId;
        String title = "FC ARENA";
        String body = "Open FC ARENA to view your latest competition update.";
        if (message.getNotification() != null) {
            if (message.getNotification().getTitle() != null && !message.getNotification().getTitle().trim().isEmpty()) {
                title = message.getNotification().getTitle();
            }
            if (message.getNotification().getBody() != null && !message.getNotification().getBody().trim().isEmpty()) {
                body = message.getNotification().getBody();
            }
        }
        String dataTitle = message.getData().get("title");
        if ("FC ARENA".equals(title) && dataTitle != null && !dataTitle.trim().isEmpty()) {
            title = dataTitle.trim();
        }
        String dataBody = message.getData().get("body");
        if ("Open FC ARENA to view your latest competition update.".equals(body)
                && dataBody != null && !dataBody.trim().isEmpty()) {
            body = dataBody.trim();
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        manager.notify(safeTag, requestId,
                ArenaNotificationFactory.create(this, safeTag, title, body,
                        message.getData().get("href"), message.getData().get("notificationType")));
    }
}
