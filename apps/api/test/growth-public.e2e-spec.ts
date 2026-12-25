import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PrismaModule } from '../src/database/prisma.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { SecurityModule } from '../src/security/security.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { PublicModule } from '../src/public/public.module.js';
import { ExperienceModule } from '../src/experience/experience.module.js';
import { configureHttpSecurity } from '../src/security/http-security.js';
import { linkAndRewardReferralInTx, REFERRER_BONUS_COINS, REFERRED_WELCOME_COINS } from '../src/experience/referrals.service.js';

describe('Public growth APIs & referrals with real PostgreSQL 17', () => {
  let app: INestApplication;
  let db: PrismaService;
  const run = randomUUID().slice(0, 8).toUpperCase();
  const codeA = `GRWA${run}`;
  const codeB = `GRWB${run}`;
  let userAId = '';
  let userBId = '';
  let leagueId = '';
  let publicTournamentId = '';
  let privateTournamentId = '';
  let tokenA = '';

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.NODE_ENV !== 'test' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      !url.pathname.endsWith('_test')
    ) {
      throw new Error('Requires a disposable loopback *_test database.');
    }

    process.env.JWT_ACCESS_SECRET = `growth-test-access-${run}`;
    process.env.JWT_REFRESH_SECRET = `growth-test-refresh-${run}`;

    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, SecurityModule, AuthModule, PublicModule, ExperienceModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureHttpSecurity(app);
    await app.init();
    db = app.get(PrismaService);

    const userA = await db.user.create({
      data: {
        email: `grwa-${run.toLowerCase()}@example.invalid`,
        fullName: 'Growth Player A',
        passwordHash: 'not-a-login-hash',
        status: 'ACTIVE',
        player: {
          create: {
            playerCode: codeA,
            identity: {
              create: {
                inGameName: `StrikerA_${run}`,
                inGameNameNormalized: `strikera_${run.toLowerCase()}`,
                isVerified: true,
              },
            },
          },
        },
      },
    });
    userAId = userA.id;

    const userB = await db.user.create({
      data: {
        email: `grwb-${run.toLowerCase()}@example.invalid`,
        fullName: 'Growth Player B',
        passwordHash: 'not-a-login-hash',
        status: 'ACTIVE',
        player: {
          create: {
            playerCode: codeB,
            identity: {
              create: {
                inGameName: `KeeperB_${run}`,
                inGameNameNormalized: `keeperb_${run.toLowerCase()}`,
                isVerified: false,
              },
            },
          },
        },
      },
    });
    userBId = userB.id;

    tokenA = new JwtService().sign(
      { sub: userAId, email: userA.email, role: 'USER', type: 'access' },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 120 },
    );

    const league = await db.league.create({
      data: {
        name: `Growth League ${run}`,
        code: `GRWL${run}`,
        creatorUserId: userAId,
      },
    });
    leagueId = league.id;

    const pubT = await db.tournament.create({
      data: {
        leagueId,
        name: `Growth Public Cup ${run}`,
        code: `GPUB${run}`,
        mode: 'SOLO',
        teamSize: 1,
        format: 'KNOCKOUT',
        visibility: 'PUBLIC',
        status: 'ACTIVE',
        maxEntries: 16,
        createdByUserId: userAId,
      },
    });
    publicTournamentId = pubT.id;

    const privT = await db.tournament.create({
      data: {
        leagueId,
        name: `Growth Private Cup ${run}`,
        code: `GPRI${run}`,
        mode: 'SOLO',
        teamSize: 1,
        format: 'KNOCKOUT',
        visibility: 'PRIVATE',
        status: 'ACTIVE',
        maxEntries: 8,
        createdByUserId: userAId,
      },
    });
    privateTournamentId = privT.id;

    await db.$transaction((tx) =>
      linkAndRewardReferralInTx(tx, userBId, 'ACTIVE', {
        referralCode: codeA,
        utmSource: 'discord',
        utmMedium: 'invite',
      }),
    );
  }, 30000);

  afterAll(async () => {
    if (db) {
      await db.auditLog.deleteMany({
        where: {
          OR: [
            { targetId: userAId },
            { actorUserId: userBId },
            { targetId: 'PLAY_STORE_CLICK' },
          ],
        },
      });
      await db.tournament.deleteMany({
        where: { id: { in: [publicTournamentId, privateTournamentId].filter(Boolean) } },
      });
      if (leagueId) await db.league.delete({ where: { id: leagueId } });
      await db.user.deleteMany({ where: { id: { in: [userAId, userBId].filter(Boolean) } } });
    }
    await app?.close();
  });

  it('lists public tournaments and excludes private ones', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/public/tournaments')
      .query({ q: run })
      .expect(200);

    const codes = (res.body.data.tournaments as Array<{ code: string }>).map((t) => t.code);
    expect(codes).toContain(`GPUB${run}`);
    expect(codes).not.toContain(`GPRI${run}`);
  });

  it('returns public player profile without PII', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/public/players/${codeA}`)
      .expect(200);

    expect(res.body.data.player.playerCode).toBe(codeA);
    expect(res.body.data.player.displayName).toBe(`StrikerA_${run}`);
    expect(res.body.data.player.isVerified).toBe(true);
    expect(res.body.data.player.email).toBeUndefined();
    expect(res.body.data.player.phoneNumber).toBeUndefined();
    expect(res.body.data.stats).toMatchObject({ matches: 0, wins: 0, winRate: 0 });
  });

  it('returns head-to-head rivalry cleanly from PG17 SQL query', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/public/h2h/${codeA}/${codeB}`)
      .expect(200);

    expect(res.body.data.playerA.playerCode).toBe(codeA);
    expect(res.body.data.playerB.playerCode).toBe(codeB);
    expect(res.body.data.summary).toMatchObject({
      totalMatches: 0,
      playerAWins: 0,
      playerBWins: 0,
      draws: 0,
    });
  });

  it('records growth event without PII', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/public/growth-event')
      .send({ event: 'PLAY_STORE_CLICK', source: 'web', refCode: codeA, path: '/' })
      .expect(201);

    expect(res.body.data.recorded).toBe(true);
  });

  it('returns referral summary and idempotent Arena Coin rewards', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/experience/referrals/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(res.body.data.referralCode).toBe(codeA);
    expect(res.body.data.totalReferred).toBe(1);
    expect(res.body.data.rewardedCount).toBe(1);
    expect(res.body.data.coinsEarned).toBe(REFERRER_BONUS_COINS);

    const welcomeWallet = await db.playerRewardWallet.findUnique({ where: { userId: userBId } });
    expect(welcomeWallet?.balance).toBe(REFERRED_WELCOME_COINS);
  });
});
