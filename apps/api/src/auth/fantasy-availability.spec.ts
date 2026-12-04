import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../database/prisma.service.js';
import type { OtpMailService } from './mail.service.js';
import { AuthService } from './auth.service.js';

afterEach(() => { vi.unstubAllEnvs(); });

describe('fantasy navigation metadata on the existing account response', () => {
  it.each(['false', 'true', '1'])('publishes availability only for the explicit %s flag', async flag => {
    vi.stubEnv('FANTASY_ENABLED', flag);
    vi.stubEnv('JWT_ACCESS_SECRET', 'unit-test-only-access');
    vi.stubEnv('JWT_REFRESH_SECRET', 'unit-test-only-refresh');
    const user = { id: 'user-id', fullName: 'Test Manager', email: 'manager@example.invalid',
      passwordHash: 'never-send-this-private-field', phoneNumber: null, dateOfBirth: null,
      role: 'USER', status: 'ACTIVE', player: null };
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue(user) },
      $queryRaw: vi.fn().mockResolvedValue([{ themePreference: 'CLASSIC_BLUE' }]) };
    const service = new AuthService(prisma as unknown as PrismaService, {} as JwtService, {} as OtpMailService);
    const response = await service.getMe(user.id);
    expect(response.data.user.id).toBe(user.id);
    if (flag === 'true') expect(response.data.user).toHaveProperty('features.arenaFantasy', true);
    else expect(response.data.user).not.toHaveProperty('features');
    expect(JSON.stringify(response)).not.toContain(user.passwordHash);
    expect(prisma.user.findUnique).toHaveBeenCalledOnce();
  });
});
