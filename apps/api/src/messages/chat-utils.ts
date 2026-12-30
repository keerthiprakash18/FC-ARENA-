import { BadRequestException } from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export const CHAT_RATE_WINDOW_MS = 30_000;
export const CHAT_RATE_MAX_MESSAGES = 10;
export const CHAT_NOTIFY_BUCKET_MS = 120_000;
export const CHAT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SendChatMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(400)
  body!: string;
}

export class ReportChatMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}

export function sanitizeChatBody(raw: string): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) {
    throw new BadRequestException('Message cannot be empty.');
  }
  if (cleaned.length > 400) {
    throw new BadRequestException('Message must be 400 characters or fewer.');
  }
  return cleaned;
}

export function chatDisplayNameOf(user: {
  fullName: string;
  player?: { identity?: { inGameName: string | null } | null } | null;
}) {
  return user.player?.identity?.inGameName?.trim() || user.fullName;
}
