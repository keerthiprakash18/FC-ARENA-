import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class JoinSquadDto {
  @IsOptional()
  @IsUUID()
  registrationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  entryName?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  slotIndex?: number;
}
