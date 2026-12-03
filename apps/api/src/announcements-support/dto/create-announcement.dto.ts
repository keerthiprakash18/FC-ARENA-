import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateAnnouncementDto {
  @IsOptional()
  @IsIn(['GLOBAL', 'LEAGUE', 'TOURNAMENT'])
  scope?: 'GLOBAL' | 'LEAGUE' | 'TOURNAMENT';

  @IsOptional()
  @IsUUID()
  requestId?: string;

  @IsOptional()
  @IsUUID()
  leagueId?: string;

  @IsOptional()
  @IsUUID()
  tournamentId?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(180)
  title!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(10000)
  body!: string;
}
