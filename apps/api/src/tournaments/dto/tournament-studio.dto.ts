import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Matches, Min, ValidateNested } from 'class-validator';
import { CreateTournamentDto } from './create-tournament.dto.js';

export class CreateStudioDraftDto extends CreateTournamentDto {
  @IsUUID('4')
  requestId!: string;
}

export class ImportDuoPairDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(11)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  playerIds!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class TournamentDrawDto {
  @IsUUID('4')
  requestId!: string;

  @IsIn(['MANUAL', 'PLAYER', 'AUTO', 'CLUB', 'GROUP', 'IMPORT'])
  kind!: 'MANUAL' | 'PLAYER' | 'AUTO' | 'CLUB' | 'GROUP' | 'IMPORT';

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(11)
  @IsUUID('4', { each: true })
  playerIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(128)
  @ValidateNested({ each: true })
  @Type(() => ImportDuoPairDto)
  pairs?: ImportDuoPairDto[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @ArrayMaxSize(128 * 11)
  @IsUUID('4', { each: true })
  poolPlayerIds?: string[];

  @IsOptional()
  @IsUUID('4')
  captainId?: string;

  @IsOptional()
  @IsUUID('4')
  entryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(128)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  clubs?: string[];

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(16)
  groupCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class PublishStudioDto {
  @Matches(/^[a-f0-9]{64}$/)
  revision!: string;

  @IsBoolean()
  confirmed!: boolean;
}
