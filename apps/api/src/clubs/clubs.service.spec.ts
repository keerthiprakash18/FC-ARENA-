import { describe, expect, it, vi } from 'vitest';
import { ClubsService } from './clubs.service.js';

function serviceFor(prisma: Record<string, unknown>) {
  return new ClubsService(prisma as never);
}
describe('Persistent club authorization and verified team history', () => {
  it('does not include private player contact details in a club listing', async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({id:'u',status:'ACTIVE'}) },
      arenaClub: { findMany: vi.fn().mockResolvedValue([{id:'c',name:'Example',slug:'example',ownerUserId:'u',_count:{members:2,entries:0}}]) },
    };
    const result = await serviceFor(prisma).list('u');
    expect(result.data.clubs[0].myClub).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/email|phone|whatsapp|inviteHash/);
  });

  it('refuses roster linkage when teammate membership cannot be proven', async () => {
    const tx = {
      arenaClub: { findUnique: vi.fn().mockResolvedValue({id:'c',ownerUserId:'u'}) },
      tournamentRegistration: { findUnique: vi.fn().mockResolvedValue({
        id:'r',status:'APPROVED', tournament:{mode:'DUO',status:'ACTIVE'},
        members:[{userId:'u'},{userId:'other'}],arenaClubEntry:null,
      }) },
      arenaClubMember: { count: vi.fn().mockResolvedValue(1) },
      fixture: { count: vi.fn() }, arenaClubEntry: { create: vi.fn() }, auditLog: { create: vi.fn() },
    };
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue({id:'u',status:'ACTIVE'}) },
      $transactionWithRetry: vi.fn(async (fn: (tx: typeof tx)=>unknown) => fn(tx)) };
    await expect(serviceFor(prisma).linkEntry('u','c','r')).rejects.toThrow(/All registered teammates/);
    expect(tx.arenaClubEntry.create).not.toHaveBeenCalled();
  });

  it('rejects claiming an entry after the first verified result', async () => {
    const tx = {
      arenaClub: { findUnique: vi.fn().mockResolvedValue({id:'c',ownerUserId:'u'}) },
      tournamentRegistration: { findUnique: vi.fn().mockResolvedValue({
        id:'r',status:'APPROVED', tournament:{mode:'TEAM',status:'ACTIVE'},
        members:[{userId:'u'}],arenaClubEntry:null,
      }) },
      arenaClubMember: { count: vi.fn().mockResolvedValue(1) },
      fixture: { count: vi.fn().mockResolvedValue(1) },
      arenaClubEntry: { create: vi.fn() }, auditLog: { create: vi.fn() },
    };
    const prisma={user:{findUnique:vi.fn().mockResolvedValue({id:'u',status:'ACTIVE'})},
      $transactionWithRetry: vi.fn(async (fn: (tx: typeof tx)=>unknown)=>fn(tx))};
    await expect(serviceFor(prisma).linkEntry('u','c','r')).rejects.toThrow(/verified match results/);
    expect(tx.arenaClubEntry.create).not.toHaveBeenCalled();
  });

  it('only counts confirmed outcomes from explicitly bound registrations', async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({id:'u',status:'ACTIVE'}) },
      arenaClub: { findUnique: vi.fn().mockResolvedValue({
        id:'c',slug:'example',name:'Example',ownerUserId:'u',members:[{userId:'u'}],
        entries:[{registrationId:'r'}],
      }) },
      fixture: { findMany: vi.fn().mockResolvedValue([
        { id:'f1',tournamentId:'t1',status:'COMPLETED',sequence:1,homeRegistrationId:'r',awayRegistrationId:'op',
          tournament:{competitionFormat:'LEAGUE_ROUND_ROBIN',legType:'SINGLE_LEG'},
          match:{status:'COMPLETED',confirmedResultSubmissionId:'rs1',confirmedResult:{id:'rs1',status:'CONFIRMED',homeScore:3,awayScore:1,homePenaltyScore:null,awayPenaltyScore:null}} },
        { id:'f2',tournamentId:'t1',status:'COMPLETED',sequence:2,homeRegistrationId:'op',awayRegistrationId:'r',
          tournament:{competitionFormat:'LEAGUE_ROUND_ROBIN',legType:'SINGLE_LEG'},
          match:{status:'COMPLETED',confirmedResultSubmissionId:'rs2',confirmedResult:{id:'rs2',status:'PENDING_VERIFICATION',homeScore:4,awayScore:0}} },
      ]) },
    };
    const result=await serviceFor(prisma).details('u','example');
    expect(result.data.stats).toMatchObject({matches:1,wins:1,goalsFor:3,goalsAgainst:1,winRate:100});
  });

  it('checks the 3-club cap inside the Serializable create transaction', async () => {
    const tx = {
      arenaClub: { count: vi.fn().mockResolvedValue(3), create: vi.fn() },
      auditLog: { create: vi.fn() },
    };
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'u', status: 'ACTIVE' }) },
      $transactionWithRetry: vi.fn(async (fn: (client: unknown) => unknown) => fn(tx)),
    };
    await expect(serviceFor(prisma).create('u', { name: 'Fourth Club' })).rejects.toThrow(/Maximum of 3 clubs/);
    expect(tx.arenaClub.count).toHaveBeenCalledWith({ where: { ownerUserId: 'u' } });
    expect(tx.arenaClub.create).not.toHaveBeenCalled();
  });

  it('rejects club logo upload and removal by non-captains', async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'member', status: 'ACTIVE' }) },
      arenaClub: { findUnique: vi.fn().mockResolvedValue({ id: 'c', ownerUserId: 'captain', logoUrl: 'https://example.com/logo.webp' }) },
    };
    const file = { buffer: Buffer.from('fake'), size: 4, mimetype: 'image/png' } as Express.Multer.File;
    await expect(serviceFor(prisma).uploadLogo('member', 'c', file)).rejects.toThrow(/captain/);
    await expect(serviceFor(prisma).removeLogo('member', 'c')).rejects.toThrow(/captain/);
  });

  it('exposes logoUrl in club listings without private contact fields', async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'u', status: 'ACTIVE' }) },
      arenaClub: { findMany: vi.fn().mockResolvedValue([{ id: 'c', name: 'Crest FC', slug: 'crest-fc', logoUrl: 'https://res.cloudinary.com/demo/image/upload/crest.webp', ownerUserId: 'u', _count: { members: 1, entries: 0 } }]) },
    };
    const result = await serviceFor(prisma).list('u');
    expect(result.data.clubs[0].logoUrl).toBe('https://res.cloudinary.com/demo/image/upload/crest.webp');
  });
});
