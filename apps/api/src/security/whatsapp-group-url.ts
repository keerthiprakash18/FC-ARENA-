import { BadRequestException } from '@nestjs/common';

const MAX_LENGTH = 300;
const INVITE_CODE_PATTERN = /^\/[A-Za-z0-9_-]{8,80}\/?$/;
const CHANNEL_PATH_PATTERN = /^\/channel\/[A-Za-z0-9_-]{8,80}\/?$/;

/**
 * Validates and normalizes an optional WhatsApp Group or Community Channel link.
 * Only accepts official https://chat.whatsapp.com/<code> or https://whatsapp.com/channel/<code> URLs.
 */
export function normalizeWhatsappGroupUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_LENGTH) {
    throw new BadRequestException('WhatsApp group link must be 300 characters or fewer.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException(
      'Enter a valid WhatsApp link starting with https://chat.whatsapp.com/ or https://whatsapp.com/channel/.',
    );
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new BadRequestException(
      'WhatsApp group link must use HTTPS without embedded credentials.',
    );
  }
  const host = parsed.hostname.toLowerCase();
  const isGroup = host === 'chat.whatsapp.com' && INVITE_CODE_PATTERN.test(parsed.pathname);
  const isChannel =
    (host === 'whatsapp.com' || host === 'www.whatsapp.com') &&
    CHANNEL_PATH_PATTERN.test(parsed.pathname);
  if (!isGroup && !isChannel) {
    throw new BadRequestException(
      'Only official https://chat.whatsapp.com/... or https://whatsapp.com/channel/... links are allowed.',
    );
  }
  parsed.hash = '';
  parsed.search = '';
  return parsed.toString();
}

export function safeWhatsappGroupUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return normalizeWhatsappGroupUrl(raw);
  } catch {
    return null;
  }
}
