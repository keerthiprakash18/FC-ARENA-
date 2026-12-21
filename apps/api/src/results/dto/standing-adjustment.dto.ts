import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateStandingAdjustmentDto {
  @IsUUID()
  registrationId!: string;

  @IsOptional()
  @IsUUID()
  matchId?: string;

  @IsOptional()
  @IsInt()
  @Min(-100)
  @Max(100)
  pointsDelta?: number;

  @IsOptional()
  @IsInt()
  @Min(-100)
  @Max(100)
  goalsForDelta?: number;

  @IsOptional()
  @IsInt()
  @Min(-100)
  @Max(100)
  goalsAgainstDelta?: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class StandingAdjustmentQueryDto {
  @IsOptional()
  @IsUUID()
  matchId?: string;
}

export class RevokeStandingAdjustmentDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  note!: string;
}
