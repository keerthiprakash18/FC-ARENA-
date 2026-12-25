import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const ALLOWED_GROWTH_EVENTS = [
  'PLAY_STORE_CLICK',
  'SHARE_CARD_DOWNLOAD',
  'SHARE_CARD_SHARE',
  'PROMO_COPY',
  'PUBLIC_TOURNAMENT_VIEW',
  'PUBLIC_PLAYER_VIEW',
  'PUBLIC_H2H_VIEW',
  'REFERRAL_LINK_COPY',
] as const;

export type GrowthEventType = (typeof ALLOWED_GROWTH_EVENTS)[number];

export class GrowthEventDto {
  @IsIn(ALLOWED_GROWTH_EVENTS)
  event!: GrowthEventType;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-zA-Z0-9._-]+$/)
  source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-zA-Z0-9._-]+$/)
  medium?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Matches(/^[a-zA-Z0-9._-]+$/)
  campaign?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[a-zA-Z0-9_-]+$/)
  refCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  path?: string;
}
