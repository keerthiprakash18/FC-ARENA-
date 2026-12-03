-- Expand enum readers before scoped announcements can create these values.
-- No existing row is changed and no notification is sent by this migration.
ALTER TYPE "NotificationType" ADD VALUE 'ANNOUNCEMENT_PUBLISHED';
ALTER TYPE "AnnouncementStatus" ADD VALUE 'PUBLISHED_SCOPED';
