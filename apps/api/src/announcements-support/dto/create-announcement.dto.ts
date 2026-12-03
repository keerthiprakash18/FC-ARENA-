import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateAnnouncementDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;

  @IsOptional()
  @IsIn(['GLOBAL', 'LEAGUE', 'TOURNAMENT'])
  scope?: 'GLOBAL' | 'LEAGUE' | 'TOURNAMENT';

  @IsOptional()
  @IsUUID()
  leagueId?: string;

  @IsOptional()
  @IsUUID()
  tournamentId?: string;

  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(3)
  @MaxLength(180)
  title!: string;

  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(10)
  @MaxLength(10000)
  body!: string;
}
