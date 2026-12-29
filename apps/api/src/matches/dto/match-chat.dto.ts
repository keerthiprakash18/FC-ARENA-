import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class SendMatchChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(400)
  body!: string;
}

export class ReportMatchChatDto {
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}
