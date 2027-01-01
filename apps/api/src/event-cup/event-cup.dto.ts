import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  Matches,
} from 'class-validator';

export const EVENT_CUP_THEMES = ['TOTS', 'TOTY', 'UCL', 'CLASSIC'] as const;
export type EventCupTheme = (typeof EVENT_CUP_THEMES)[number];

export const EVENT_CUP_STATUSES = ['DRAFT', 'OPEN', 'LIVE', 'COMPLETED', 'ARCHIVED'] as const;
export type EventCupStatus = (typeof EVENT_CUP_STATUSES)[number];

export const EVENT_CUP_FORMATS = [
  'GROUP_STAGE_KNOCKOUT',
  'LEAGUE_ROUND_ROBIN',
  'DOUBLE_ROUND_ROBIN',
  'SINGLE_ELIMINATION',
  'UCL_CUP',
] as const;
export type EventCupFormat = (typeof EVENT_CUP_FORMATS)[number];

export const EVENT_CUP_LEG_TYPES = ['SINGLE_LEG', 'HOME_AWAY'] as const;
export type EventCupLegType = (typeof EVENT_CUP_LEG_TYPES)[number];

export const WALKOVER_DECISIONS = ['AWARD_WALKOVER', 'DOUBLE_FORFEIT', 'EXTEND', 'REJECT'] as const;
export type WalkoverDecision = (typeof WALKOVER_DECISIONS)[number];

export const REFERRAL_REVIEW_DECISIONS = ['VERIFIED', 'BLOCKED'] as const;
export type ReferralReviewDecision = (typeof REFERRAL_REVIEW_DECISIONS)[number];

export class CreateEventCampaignDto {
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Matches(/^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/i)
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  editionLabel?: string;

  @IsOptional()
  @IsIn(EVENT_CUP_THEMES)
  theme?: EventCupTheme;

  @IsOptional()
  @IsIn(EVENT_CUP_STATUSES)
  status?: EventCupStatus;

  @IsOptional()
  @IsInt()
  @Min(4)
  @Max(1024)
  slotCap?: number;

  @IsOptional()
  @IsIn(EVENT_CUP_FORMATS)
  competitionFormat?: EventCupFormat;

  @IsOptional()
  @IsIn(EVENT_CUP_LEG_TYPES)
  legType?: EventCupLegType;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  qualifiersPerGroup?: number;

  @IsOptional()
  @IsISO8601({ strict: true })
  registrationDeadlineAt?: string | null;

  @IsOptional()
  @IsISO8601({ strict: true })
  startAt?: string | null;

  @IsOptional()
  @IsISO8601({ strict: true })
  endAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  windowStartHourIst?: number;

  @IsOptional()
  @IsInt()
  @Min(6)
  @Max(72)
  matchWindowHours?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(60)
  graceMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  walkoverScore?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3)
  maxExtensionsPerPlayer?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  firstPrize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  secondPrize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  topReferrerPrize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  semiFinalistPerk?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  safetyNotice?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  disclaimerText?: string;

  @IsOptional()
  @IsBoolean()
  sponsorEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sponsorName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  sponsorUrl?: string;

  @IsOptional()
  @IsBoolean()
  popupEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  bannerImageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  whatsappGroupUrl?: string | null;

  @IsOptional()
  @IsUUID()
  leagueId?: string;
}

export class UpdateEventCampaignDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  editionLabel?: string;

  @IsOptional()
  @IsIn(EVENT_CUP_THEMES)
  theme?: EventCupTheme;

  @IsOptional()
  @IsIn(EVENT_CUP_STATUSES)
  status?: EventCupStatus;

  @IsOptional()
  @IsInt()
  @Min(4)
  @Max(1024)
  slotCap?: number;

  @IsOptional()
  @IsIn(EVENT_CUP_FORMATS)
  competitionFormat?: EventCupFormat;

  @IsOptional()
  @IsIn(EVENT_CUP_LEG_TYPES)
  legType?: EventCupLegType;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  qualifiersPerGroup?: number;

  @IsOptional()
  @IsISO8601({ strict: true })
  registrationDeadlineAt?: string | null;

  @IsOptional()
  @IsISO8601({ strict: true })
  startAt?: string | null;

  @IsOptional()
  @IsISO8601({ strict: true })
  endAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  windowStartHourIst?: number;

  @IsOptional()
  @IsInt()
  @Min(6)
  @Max(72)
  matchWindowHours?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(60)
  graceMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  walkoverScore?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3)
  maxExtensionsPerPlayer?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  firstPrize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  secondPrize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  topReferrerPrize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  semiFinalistPerk?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  safetyNotice?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  disclaimerText?: string;

  @IsOptional()
  @IsBoolean()
  sponsorEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sponsorName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  sponsorUrl?: string | null;

  @IsOptional()
  @IsBoolean()
  popupEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  bumpPopupVersion?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  bannerImageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  whatsappGroupUrl?: string | null;
}

export class RegisterEventCupDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  gameUid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotencyKey?: string;
}

export class PublishEventProofDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  winnerName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  winnerPlayerCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  finalScoreLabel?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(80)
  prizeRefId!: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  prizeDeliveredAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  proofNote?: string;
}

export class BroadcastEventAlertDto {
  @IsString()
  @MinLength(3)
  @MaxLength(90)
  title!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(220)
  message!: string;

  @IsOptional()
  @IsIn(['ALL_OPT_IN', 'REGISTERED_ONLY', 'ALL_ACTIVE'])
  audience?: 'ALL_OPT_IN' | 'REGISTERED_ONLY' | 'ALL_ACTIVE';
}

export class SubmitWalkoverClaimDto {
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  screenshotUrl?: string;
}

export class SubmitExtensionRequestDto {
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  reason!: string;
}

export class DecideWalkoverClaimDto {
  @IsIn(WALKOVER_DECISIONS)
  decision!: WalkoverDecision;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  decisionNote?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(48)
  extensionHours?: number;
}

export class ReviewReferralDto {
  @IsIn(REFERRAL_REVIEW_DECISIONS)
  status!: ReferralReviewDecision;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}

export class AdminRemoveEventEntryDto {
  @IsIn(['WITHDRAWN', 'DISQUALIFIED'])
  status!: 'WITHDRAWN' | 'DISQUALIFIED';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
