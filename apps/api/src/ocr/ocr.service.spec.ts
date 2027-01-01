import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OcrService } from './ocr.service.js';

describe('OcrService hardening', () => {
  it('omits absolute server imagePath from getLatestExtraction response', async () => {
    const prisma: any = {
      match: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'm-1',
          status: 'SCHEDULED',
          confirmedResultSubmissionId: null,
          tournament: { leagueId: 'l-1', competitionFormat: 'CUSTOM_MANUAL' },
          fixture: {
            homeRegistration: { members: [{ userId: 'u-1' }] },
            awayRegistration: { members: [{ userId: 'u-2' }] },
          },
        }),
      },
      ocrExtraction: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'ext-1',
          matchId: 'm-1',
          imagePath: '/var/data/storage/match-results/m-1/secret.png',
          status: 'COMPLETED',
          detectedHomeScore: 2,
          detectedAwayScore: 1,
        }),
      },
    };
    const authorization: any = { canVerifyResult: vi.fn().mockResolvedValue(false) };
    const service = new OcrService(prisma, authorization, {} as any, {} as any, {} as any);

    const res = await service.getLatestExtraction('u-1', 'm-1');
    expect(res.data.extraction).not.toBeNull();
    expect('imagePath' in (res.data.extraction as Record<string, unknown>)).toBe(false);
    expect(res.data.extraction).toMatchObject({ id: 'ext-1', status: 'COMPLETED' });
  });

  it('rejects CANCELLED matches before writing files or enqueueing OCR', async () => {
    const prisma: any = {
      match: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'm-cancelled',
          status: 'CANCELLED',
          confirmedResultSubmissionId: null,
          tournament: { leagueId: 'l-1', competitionFormat: 'CUSTOM_MANUAL' },
          fixture: {
            homeRegistration: { members: [{ userId: 'u-1' }] },
            awayRegistration: { members: [{ userId: 'u-2' }] },
          },
        }),
      },
      ocrExtraction: { create: vi.fn() },
    };
    const queue: any = { add: vi.fn() };
    const service = new OcrService(
      prisma,
      { canVerifyResult: vi.fn().mockResolvedValue(false) } as any,
      queue,
      {} as any,
      {} as any,
    );

    await expect(
      service.uploadScreenshot('u-1', 'm-cancelled', {
        buffer: Buffer.from('not-even-read'),
        size: 13,
        mimetype: 'image/png',
      } as any),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.ocrExtraction.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });
});
