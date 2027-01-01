import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateLeagueDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(3, { message: 'League name must be at least 3 characters.' })
  @MaxLength(120, { message: 'League name must be 120 characters or fewer.' })
  name!: string;
}
