import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class MatchdayDateOverrideDto {
  @IsInt()
  @Min(1)
  @Max(1000)
  matchday!: number;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Matchday date must be in YYYY-MM-DD format.',
  })
  date!: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Matchday time must be in HH:mm format.',
  })
  time?: string;
}

export class ScheduleMatchdaysDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Start date must be in YYYY-MM-DD format.',
  })
  startDate?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  intervalDays?: number;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Default match time must be in HH:mm format.',
  })
  defaultMatchTime?: string;

  /**
   * Matches JS Date.prototype.getTimezoneOffset() (e.g. -330 for IST UTC+05:30).
   */
  @IsOptional()
  @IsInt()
  @Min(-840)
  @Max(840)
  timezoneOffsetMinutes?: number;

  @IsOptional()
  @IsBoolean()
  overwriteExisting?: boolean;

  @IsOptional()
  @IsBoolean()
  includeActiveAndCompleted?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => MatchdayDateOverrideDto)
  matchdayDates?: MatchdayDateOverrideDto[];
}
