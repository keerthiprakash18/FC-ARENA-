import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { normalizeWhatsappGroupUrl, safeWhatsappGroupUrl } from './whatsapp-group-url.js';

describe('whatsapp-group-url', () => {
  it('accepts official chat.whatsapp.com invite links and strips query/hash', () => {
    expect(
      normalizeWhatsappGroupUrl('  https://chat.whatsapp.com/AbCdEfGh123456?mode=ac_t#top  '),
    ).toBe('https://chat.whatsapp.com/AbCdEfGh123456');
  });

  it('accepts official whatsapp.com/channel links', () => {
    expect(
      normalizeWhatsappGroupUrl('https://www.whatsapp.com/channel/0029VaAbCdEfGhIj123'),
    ).toBe('https://www.whatsapp.com/channel/0029VaAbCdEfGhIj123');
  });

  it('returns null for empty, null, or undefined values', () => {
    expect(normalizeWhatsappGroupUrl('')).toBeNull();
    expect(normalizeWhatsappGroupUrl('   ')).toBeNull();
    expect(normalizeWhatsappGroupUrl(null)).toBeNull();
    expect(normalizeWhatsappGroupUrl(undefined)).toBeNull();
  });

  it('rejects non-HTTPS, credentials, phishing domains, and malformed codes', () => {
    for (const bad of [
      'http://chat.whatsapp.com/AbCdEfGh123456',
      'https://user:pass@chat.whatsapp.com/AbCdEfGh123456',
      'https://evil.example/chat.whatsapp.com/AbCdEfGh123456',
      'https://chat.whatsapp.com.evil.example/AbCdEfGh123456',
      'https://chat.whatsapp.com/short',
      'javascript:alert(1)',
      `https://chat.whatsapp.com/${'A'.repeat(300)}`,
    ]) {
      expect(() => normalizeWhatsappGroupUrl(bad)).toThrow(BadRequestException);
      expect(safeWhatsappGroupUrl(bad)).toBeNull();
    }
  });
});
