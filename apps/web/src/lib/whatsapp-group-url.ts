const MAX_LENGTH = 300;
const INVITE_CODE_PATTERN = /^\/[A-Za-z0-9_-]{8,80}\/?$/;
const CHANNEL_PATH_PATTERN = /^\/channel\/[A-Za-z0-9_-]{8,80}\/?$/;

export function safeWhatsappGroupUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_LENGTH) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const isGroup = host === 'chat.whatsapp.com' && INVITE_CODE_PATTERN.test(parsed.pathname);
    const isChannel =
      (host === 'whatsapp.com' || host === 'www.whatsapp.com') &&
      CHANNEL_PATH_PATTERN.test(parsed.pathname);
    if (!isGroup && !isChannel) return null;
    parsed.hash = '';
    parsed.search = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validateWhatsappGroupUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_LENGTH) {
    return 'WhatsApp link must be 300 characters or fewer.';
  }
  if (!safeWhatsappGroupUrl(trimmed)) {
    return 'Enter an official link starting with https://chat.whatsapp.com/ or https://whatsapp.com/channel/.';
  }
  return null;
}
