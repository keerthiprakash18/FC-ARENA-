import { IsOptional, IsUUID } from 'class-validator';

export class ListAnnouncementsDto {
  @IsOptional()
  @IsUUID()
  leagueId?: string;

  @IsOptional()
  @IsUUID()
  tournamentId?: string;

  @IsOptional()
  @IsUUID()
  announcementId?: string;
}
