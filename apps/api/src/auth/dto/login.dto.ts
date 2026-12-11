import {
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class LoginDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  identifier?: string;

  /*
   * Backward compatibility for
   * older web/mobile clients.
   */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;

  @IsString()
  @MaxLength(256)
  password!: string;
}
