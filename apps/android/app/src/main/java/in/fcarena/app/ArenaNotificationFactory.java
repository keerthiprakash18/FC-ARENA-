package in.fcarena.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import java.util.concurrent.atomic.AtomicInteger;

final class ArenaNotificationFactory {
    private static final AtomicInteger FALLBACK_REQUEST_ID = new AtomicInteger(1000);
    private ArenaNotificationFactory() {}

    static String safeHref(String href) {
        if (href == null || !href.startsWith("/") || href.startsWith("//") || href.contains("\\")) return "/notifications";
        Uri target = Uri.parse("https://fcarena.in" + href);
        return "https".equals(target.getScheme()) && "fcarena.in".equals(target.getHost())
                && (target.getPort() == -1 || target.getPort() == 443) ? href : "/notifications";
    }

    static Notification create(Context context, String id, String title, String body, String href, String type) {
        String channel = "ANNOUNCEMENT_PUBLISHED".equals(type) ? "announcements" : "competition";
        Intent intent = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_VIEW).setData(Uri.parse("https://fcarena.in" + safeHref(href)))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int requestCode = (id != null && !id.trim().isEmpty()) ? id.hashCode() : FALLBACK_REQUEST_ID.incrementAndGet();
        PendingIntent pending = PendingIntent.getActivity(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(context, channel) : new Notification.Builder(context);
        return builder.setSmallIcon(R.drawable.ic_notification)
                .setLargeIcon(Icon.createWithResource(context, R.drawable.fc_arena_launcher))
                .setColor(context.getColor(R.color.fc_gold))
                .setContentTitle(title).setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setSubText("announcements".equals(channel) ? "Announcements" : "Competition update")
                .setCategory(Notification.CATEGORY_EVENT)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                // Let Android group multiple alerts; a manual child group needs a summary.
                .setOnlyAlertOnce(true)
                .setContentIntent(pending).setAutoCancel(true).build();
    }
}
