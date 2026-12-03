import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export const NOTIFICATION_PREFERENCE_KEYS = [
  'announcements',
  'matchReminders',
  'leagueActivity',
  'tournamentActivity',
  'resultUpdates',
  'disputeUpdates',
  'achievements',
  'fairPlayUpdates',
] as const;

export type NotificationPreferenceKey = (typeof NOTIFICATION_PREFERENCE_KEYS)[number];

export type NotificationPreferences = Record<NotificationPreferenceKey, boolean>;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  announcements: true,
  matchReminders: true,
  leagueActivity: true,
  tournamentActivity: true,
  resultUpdates: true,
  disputeUpdates: true,
  achievements: true,
  fairPlayUpdates: true,
};

export class UpdateNotificationPreferencesDto {
  @IsOptional()
  @IsBoolean()
  announcements?: boolean;

  @IsOptional()
  @IsBoolean()
  matchReminders?: boolean;

  @IsOptional()
  @IsBoolean()
  leagueActivity?: boolean;

  @IsOptional()
  @IsBoolean()
  tournamentActivity?: boolean;

  @IsOptional()
  @IsBoolean()
  resultUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  disputeUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  achievements?: boolean;

  @IsOptional()
  @IsBoolean()
  fairPlayUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  quietHoursEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  quietHoursStartHour?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  quietHoursEndHour?: number;
}
