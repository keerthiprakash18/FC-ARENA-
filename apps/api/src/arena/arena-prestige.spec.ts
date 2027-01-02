import { describe, expect, it, vi } from 'vitest';
import { ArenaService } from './arena.service.js';

function makeArenaMocks(opts?: { throwPrestige?: boolean; omitPrestige?: boolean }) {
  const author = {
    id: 'u1',
    fullName: 'Alwin',
    rewardWallet: { chatFlair: 'FLAIR_GOLD_RING', title: 'TITLE_UNBEATEN', badge: 'DERBY_KING' },
    player: {
      playerCode: 'P-1',
      profileImageUrl: null,
      identity: { inGameName: 'ALWIN', isVerified: true },
    },
  };
  const post = {
    id: 'post-1',
    authorUserId: 'u1',
    leagueId: null,
    sourceMatchId: null,
    kind: 'DISCUSSION',
    body: 'Big match tonight',
    sourceUrl: null,
    imageKey: null,
    createdAt: new Date('2026-12-30T10:00:00Z'),
    editedAt: null,
    pollEndsAt: null,
    author,
    league: null,
    sourceMatch: null,
    pollOptions: [],
    _count: { reactions: 0 },
  };
  const comment = {
    id: 'comment-1',
    body: 'Ready!',
    createdAt: new Date('2026-12-30T10:05:00Z'),
    editedAt: null,
    authorUserId: 'u1',
    author,
  };
  const prisma: Record<string, unknown> = {
    user: {
      findUnique: vi.fn().mockResolvedValue({
        role: 'PLAYER',
        status: 'ACTIVE',
        leagueMemberships: [],
        leagueAdminRoles: [],
        createdLeagues: [],
        arenaLeagueSubscriptions: [],
        arenaMutes: [],
      }),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    arenaPost: {
      findFirst: vi.fn().mockResolvedValue(post),
      findMany: vi.fn().mockResolvedValue([post]),
    },
    arenaReaction: { findMany: vi.fn().mockResolvedValue([]) },
    arenaPollVote: { findMany: vi.fn().mockResolvedValue([]) },
    arenaComment: {
      groupBy: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([comment]),
    },
  };
  if (!opts?.omitPrestige) {
    prisma.ballonSeason = {
      groupBy: opts?.throwPrestige
        ? vi.fn().mockRejectedValue(new Error('transient'))
        : vi.fn().mockResolvedValue([{ finalWinnerUserId: 'u1', _count: { _all: 1 } }]),
    };
    prisma.ballonFinalRanking = { groupBy: vi.fn().mockResolvedValue([]) };
    prisma.achievement = {
      groupBy: vi.fn().mockResolvedValue([
        { userId: 'u1', type: 'TOURNAMENT_CHAMPION', _count: { _all: 2 } },
        { userId: 'u1', type: 'GOLDEN_BOOT', _count: { _all: 1 } },
      ]),
    };
  }
  const media = { imageUrl: vi.fn() };
  return { service: new ArenaService(prisma as never, media as never), prisma };
}

describe('ArenaService author prestige & wallet enrichment', () => {
  it('attaches compact prestige, title, badge, and chatFlair onto post and comment authors', async () => {
    const { service } = makeArenaMocks();
    const viewer = { sub: 'viewer-1' };

    const feed = await service.feed(viewer, 'PUBLIC');
    expect(feed.data.posts[0].author).toMatchObject({
      id: 'u1',
      chatFlair: 'FLAIR_GOLD_RING',
      title: 'TITLE_UNBEATEN',
      badge: 'DERBY_KING',
      prestige: {
        tier: 'LEGEND',
        badges: [
          expect.objectContaining({ id: 'BALLON_WINNER' }),
          expect.objectContaining({ id: 'TOURNAMENT_CHAMPION' }),
        ],
      },
    });

    const detail = await service.post(viewer, 'post-1');
    expect(detail.data.post.author?.prestige?.tier).toBe('LEGEND');

    const comments = await service.comments(viewer, 'post-1');
    expect(comments.data.comments[0].author).toMatchObject({
      chatFlair: 'FLAIR_GOLD_RING',
      title: 'TITLE_UNBEATEN',
      badge: 'DERBY_KING',
      prestige: { tier: 'LEGEND' },
    });
  });

  it('falls back to null prestige gracefully when prestige queries are omitted or throw', async () => {
    const omitted = makeArenaMocks({ omitPrestige: true });
    const feedOmitted = await omitted.service.feed({ sub: 'viewer-1' }, 'PUBLIC');
    expect(feedOmitted.data.posts[0].author?.prestige).toBeNull();

    const failing = makeArenaMocks({ throwPrestige: true });
    const feedFailing = await failing.service.feed({ sub: 'viewer-1' }, 'PUBLIC');
    expect(feedFailing.data.posts[0].author?.prestige).toBeNull();
  });
});
