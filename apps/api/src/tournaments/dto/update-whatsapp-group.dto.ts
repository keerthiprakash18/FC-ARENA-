import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdateWhatsappGroupDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(300)
  whatsappGroupUrl?: string | null;
}
