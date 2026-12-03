package in.fcarena.app;

import static org.junit.Assert.*;
import android.app.Notification;
import android.app.Application;
import android.os.Build;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.Shadows;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {24, 33}, application = Application.class)
public class ArenaNotificationFactoryTest {
    @Test public void competitionAlertCarriesTheApprovedBrandAndActualContent() {
        Notification item = ArenaNotificationFactory.create(RuntimeEnvironment.getApplication(), "result-1",
                "Result confirmed", "Arena Cup: 3–1", "/matches/test-match", "RESULT_CONFIRMED");
        assertNotNull(item.getSmallIcon()); assertNotNull(item.getLargeIcon());
        if (Build.VERSION.SDK_INT >= 28) {
            assertEquals(R.drawable.ic_notification, item.getSmallIcon().getResId());
            assertEquals(R.drawable.fc_arena_launcher, item.getLargeIcon().getResId());
        }
        assertEquals("Result confirmed", item.extras.getCharSequence(Notification.EXTRA_TITLE));
        assertEquals("Arena Cup: 3–1", item.extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
        assertEquals(Notification.VISIBILITY_PRIVATE, item.visibility);
        assertEquals(Notification.CATEGORY_EVENT, item.category);
        assertEquals("https://fcarena.in/matches/test-match", Shadows.shadowOf(item.contentIntent).getSavedIntent().getDataString());
    }
    @Test public void aSingleAnnouncementIsStandaloneAndPreservesThePostLink() {
        Notification item = ArenaNotificationFactory.create(RuntimeEnvironment.getApplication(), "announcement-1",
                "Finals schedule", "Kickoff is at 8pm", "/announcements?announcementId=test", "ANNOUNCEMENT_PUBLISHED");
        assertNull("A lone child group without a summary can be hidden by Android", item.getGroup());
        if (Build.VERSION.SDK_INT >= 26) assertEquals("announcements", item.getChannelId());
        assertEquals("Announcements", item.extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
        assertEquals("https://fcarena.in/announcements?announcementId=test", Shadows.shadowOf(item.contentIntent).getSavedIntent().getDataString());
    }
    @Test public void untrustedLinksCannotLeaveTheAppOrigin() {
        for (String href : new String[]{null, "https://outside.invalid", "//outside.invalid", "/\\outside.invalid", "javascript:alert(1)"}) {
            assertEquals("/notifications", ArenaNotificationFactory.safeHref(href));
        }
        assertEquals("/notifications", ArenaNotificationFactory.safeHref("/notifications"));
    }
}
