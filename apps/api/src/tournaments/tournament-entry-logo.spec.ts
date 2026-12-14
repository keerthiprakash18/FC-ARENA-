import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { assertImageFormat, normalizeImageMime } from '../security/image-format.js';
import { TournamentEntryLogoService } from './tournament-entry-logo.service.js';
import type { PrismaService } from '../database/prisma.service.js';
import type { AuthorizationService } from '../security/authorization.service.js';

describe('Entry logo validation, normalization, and upload', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('normalizes image/jpg and image/pjpeg aliases and rejects mismatched bytes', () => {
    expect(normalizeImageMime('image/jpg')).toBe('image/jpeg');
    expect(normalizeImageMime('IMAGE/PJPEG')).toBe('image/jpeg');
    expect(() => assertImageFormat('image/jpg', 'jpeg')).not.toThrow();
    expect(() => assertImageFormat('image/jpeg', 'png')).toThrow();
  });

  it('accepts small 64x64 logos and files between 2 MB and 5 MB', async () => {
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-secret';

    const pngBuffer = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 4,
        background: { r: 56, g: 189, b: 248, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    let currentLogoUrl: string | null = null;
    const prisma = {
      tournamentRegistration: {
        findUnique: vi.fn(async () => ({
          id: 'reg-1',
          tournamentId: 'tour-1',
          status: 'APPROVED',
          registeredByUserId: 'user-1',
          entryLogoUrl: currentLogoUrl,
          tournament: {
            id: 'tour-1',
            leagueId: 'league-1',
            status: 'REGISTRATION_OPEN',
            allowActiveTeamLogoEdits: true,
          },
          members: [{ userId: 'user-1' }],
        })),
        update: vi.fn(async ({ data }: any) => {
          currentLogoUrl = data.entryLogoUrl;
          return {
            id: 'reg-1',
            entryName: 'Alpha FC',
            entryLogoUrl: data.entryLogoUrl,
          };
        }),
      },
      auditLog: { create: vi.fn(async () => ({})) },
    } as unknown as PrismaService;

    const authorization = {
      canManageTournamentPermission: vi.fn(async () => false),
    } as unknown as AuthorizationService;

    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/image/upload/team.webp' }),
    })) as unknown as typeof fetch;

    const service = new TournamentEntryLogoService(prisma, authorization);

    // 3 MB payload with small 64x64 pixel PNG and image/jpg/png MIME works within 5 MB ceiling
    const res = await service.uploadLogo('user-1', 'tour-1', 'reg-1', {
      buffer: pngBuffer,
      size: 3 * 1024 * 1024,
      mimetype: 'image/png',
    } as Express.Multer.File);

    expect(res.data.entry.entryLogoUrl).toBe('https://res.cloudinary.com/demo/image/upload/team.webp');

    // Files over 5 MB are still rejected cleanly
    await expect(
      service.uploadLogo('user-1', 'tour-1', 'reg-1', {
        buffer: pngBuffer,
        size: 6 * 1024 * 1024,
        mimetype: 'image/png',
      } as Express.Multer.File),
    ).rejects.toMatchObject({
      response: { error: { code: 'ENTRY_LOGO_TOO_LARGE' } },
    });
  });
});
