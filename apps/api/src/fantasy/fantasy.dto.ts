import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export class CreateFantasyContestDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120) name?: string;
  @IsOptional() @IsInt() @Min(20) @Max(1000) budget?: number;
  @IsOptional() @IsInt() @Min(2) @Max(15) squadSize?: number;
  @IsOptional() @IsInt() @Min(0) @Max(15) freeTransfers?: number;
  @IsOptional() @IsInt() @Min(0) @Max(20) transferPenalty?: number;
  @IsOptional() @IsIn(['WEEKLY', 'EVERY_5_ROUNDS', 'EVERY_ROUND']) transferCadence?: 'WEEKLY' | 'EVERY_5_ROUNDS' | 'EVERY_ROUND';
  @IsOptional() @IsBoolean() allowAdminParticipation?: boolean;
  @IsOptional() @IsBoolean() allowLateJoin?: boolean;
  @IsOptional() @IsBoolean() allowPreFixtureRounds?: boolean;
  @IsOptional() @IsIn(['MANUAL', 'PER_MATCHDAY', 'CONTINUOUS_WEEKLY']) autoCreateRounds?: 'MANUAL' | 'PER_MATCHDAY' | 'CONTINUOUS_WEEKLY';
  @IsOptional() @IsIn(['ROLLING', 'FIXED_24H']) weeklyWindowMode?: 'ROLLING' | 'FIXED_24H';
  @IsOptional() @IsIn(['PLAYERS', 'REGISTRATIONS']) selectionMode?: 'PLAYERS' | 'REGISTRATIONS';
  @IsOptional() @IsBoolean() enforcePositions?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10) maxPlayersPerClub?: number;
}

export class PlayerPositionAssignmentDto {
  @IsUUID('4') userId!: string;
  @IsIn(['GK', 'DEF', 'MID', 'FWD']) position!: 'GK' | 'DEF' | 'MID' | 'FWD';
}

export class UpdateFantasyPlayerPositionsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PlayerPositionAssignmentDto)
  assignments!: PlayerPositionAssignmentDto[];
}

export class UpdateFantasyLiveRulesDto {
  @IsOptional() @IsIn(['WEEKLY', 'EVERY_5_ROUNDS', 'EVERY_ROUND']) transferCadence?: 'WEEKLY' | 'EVERY_5_ROUNDS' | 'EVERY_ROUND';
  @IsOptional() @IsBoolean() allowAdminParticipation?: boolean;
  @IsOptional() @IsBoolean() allowLateJoin?: boolean;
  @IsOptional() @IsBoolean() allowPreFixtureRounds?: boolean;
  @IsOptional() @IsIn(['MANUAL', 'PER_MATCHDAY', 'CONTINUOUS_WEEKLY']) autoCreateRounds?: 'MANUAL' | 'PER_MATCHDAY' | 'CONTINUOUS_WEEKLY';
  @IsOptional() @IsIn(['ROLLING', 'FIXED_24H']) weeklyWindowMode?: 'ROLLING' | 'FIXED_24H';
  @IsOptional() @IsBoolean() enforcePositions?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10) maxPlayersPerClub?: number;
}
export class CreateFantasyRoundDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedVersion?: string;
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsISO8601({ strict: true }) deadlineAt!: string;
  @IsArray() @ArrayMinSize(0) @ArrayMaxSize(500) @ArrayUnique() @IsUUID('4', { each: true }) fixtureIds!: string[];
  @IsOptional() @IsInt() @Min(2) @Max(15) squadSize?: number;
}
export class AttachFantasyRoundFixturesDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedVersion?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ArrayUnique() @IsUUID('4', { each: true }) fixtureIds!: string[];
}
export class UpdateFantasyRoundDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedVersion?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @IsOptional() @IsISO8601({ strict: true }) deadlineAt?: string;
  @IsOptional() @IsArray() @ArrayMinSize(0) @ArrayMaxSize(500) @ArrayUnique() @IsUUID('4', { each: true }) fixtureIds?: string[];
  @IsOptional() @IsInt() @Min(2) @Max(15) squadSize?: number;
}
export class ExtendFantasyRoundDeadlineDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedVersion?: string;
  @IsISO8601({ strict: true }) deadlineAt!: string;
}
export class SaveFantasySquadDto {
  @IsUUID() roundId!: string;
  @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(15) @ArrayUnique() @IsUUID('4', { each: true }) assetIds!: string[];
  @IsUUID() captainAssetId!: string;
  @IsUUID() viceCaptainAssetId!: string;
  @IsInt() @Min(0) expectedRevision!: number;
}
export class FantasyContestActionDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedVersion?: string;
  @IsIn(['OPEN', 'PAUSE', 'RESUME', 'COMPLETE', 'CANCEL']) action!: 'OPEN' | 'PAUSE' | 'RESUME' | 'COMPLETE' | 'CANCEL';
  @IsOptional() @IsString() @MinLength(5) @MaxLength(500) reason?: string;
}
export class FantasyRoundActionDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) expectedVersion?: string;
  @IsIn(['OPEN', 'LOCK', 'FINALIZE', 'RECALCULATE']) action!: 'OPEN' | 'LOCK' | 'FINALIZE' | 'RECALCULATE';
  @IsOptional() @IsString() @MinLength(5) @MaxLength(500) reason?: string;
}

export class UpdateFantasyContestDto extends CreateFantasyContestDto {
  @Matches(/^[a-f0-9]{64}$/) expectedVersion!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
export class DeleteFantasyDto {
  @Matches(/^[a-f0-9]{64}$/) expectedVersion!: string;
  @IsString() @MinLength(2) @MaxLength(120) confirmationName!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
export class ForceDeleteFantasyDto {
  @IsString() @MinLength(2) @MaxLength(120) confirmationName!: string;
  @IsOptional() @IsString() @MinLength(5) @MaxLength(500) reason?: string;
}
