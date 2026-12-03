package in.fcarena.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class ArenaMessagingService extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        if (!PushSupport.enabled(this) || !PushSupport.initialize(this)) return;
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        String id = message.getData().get("notificationId");
        int requestId = id == null ? 1 : id.hashCode();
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
        getSystemService(NotificationManager.class).notify(id, requestId,
                ArenaNotificationFactory.create(this, id, title, body,
                        message.getData().get("href"), message.getData().get("notificationType")));
    }
}
