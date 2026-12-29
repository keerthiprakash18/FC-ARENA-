import { describe, expect, it } from 'vitest';
import {
  buildCandidateFromFeed,
  classifyConfidence,
  extractRedeemCodeFromText,
  normalizeRedeemCode,
  parseAtomOrRssItems,
  sanitizeSummary,
  shouldAutoHideByVotes,
  validateHttpsSourceUrl,
} from './fc-mobile-policy.js';

describe('FC Mobile Events Hub policy', () => {
  it('accepts only public https source URLs and rejects unsafe or local links', () => {
    expect(validateHttpsSourceUrl('https://redeem.fcm.ea.com/')).toBe('https://redeem.fcm.ea.com/');
    expect(validateHttpsSourceUrl('http://example.com/news')).toBeNull();
    expect(validateHttpsSourceUrl('javascript:alert(1)')).toBeNull();
    expect(validateHttpsSourceUrl('https://localhost:3000/secret')).toBeNull();
    expect(validateHttpsSourceUrl('https://127.0.0.1/internal')).toBeNull();
  });

  it('validates and extracts redeem codes strictly when paired with code intent', () => {
    expect(normalizeRedeemCode('  toty2027gift  ')).toBe('TOTY2027GIFT');
    expect(normalizeRedeemCode('bad code with spaces')).toBeNull();
    expect(normalizeRedeemCode('EVENT')).toBeNull();
    expect(extractRedeemCodeFromText('New EA FC Mobile redeem code: WINTER2027 dropped!')).toBe('WINTER2027');
    expect(extractRedeemCodeFromText('TOTY promo is live next week')).toBeNull();
  });

  it('assigns CONFIRMED strictly to ea.com, LIKELY to corroborated, and RUMOR to single community sources', () => {
    expect(classifyConfidence('https://www.ea.com/games/ea-sports-fc/fc-mobile')).toBe('CONFIRMED');
    expect(classifyConfidence('https://redeem.fcm.ea.com/')).toBe('CONFIRMED');
    expect(classifyConfidence('https://www.reddit.com/r/FUTMobile/comments/abc', 2)).toBe('LIKELY');
    expect(classifyConfidence('https://www.reddit.com/r/FUTMobile/comments/abc', 1)).toBe('RUMOR');
  });

  it('auto-hides expired codes/rumors once >= 5 expired votes exceed 2x worked votes', () => {
    expect(shouldAutoHideByVotes(0, 4)).toBe(false);
    expect(shouldAutoHideByVotes(0, 5)).toBe(true);
    expect(shouldAutoHideByVotes(3, 5)).toBe(false);
    expect(shouldAutoHideByVotes(2, 5)).toBe(true);
  });

  it('parses Atom/YouTube XML and RSS feeds into text-only candidates without images', () => {
    const atom = `
      <feed>
        <entry>
          <title>FC Mobile New Redeem Code: FESTIVE27</title>
          <link rel="alternate" href="https://www.youtube.com/watch?v=abc12345" />
          <published>2026-12-29T08:00:00Z</published>
          <summary><![CDATA[Claim gems using redeem code: FESTIVE27 today.]]></summary>
        </entry>
      </feed>
    `;
    const parsed = parseAtomOrRssItems(atom, 'YouTube FC Mobile');
    expect(parsed).toHaveLength(1);
    const candidate = buildCandidateFromFeed(parsed[0], 1, true);
    expect(candidate).toMatchObject({
      type: 'REDEEM_CODE',
      confidence: 'RUMOR',
      status: 'PUBLISHED',
      redeemCode: 'FESTIVE27',
      sourceUrl: 'https://www.youtube.com/watch?v=abc12345',
    });
    const draftCandidate = buildCandidateFromFeed(parsed[0], 1, false);
    expect(draftCandidate?.status).toBe('DRAFT');
  });

  it('strips CDATA/tags linearly and decodes HTML entities in a single pass', () => {
    expect(sanitizeSummary('<![CDATA[<b>TOTY</b> &amp;lt;script&amp;gt;]]>')).toBe('TOTY &lt;script&gt;');
    const repeated = '<![CDATA[a'.repeat(500);
    expect(sanitizeSummary(repeated).length).toBeLessThanOrEqual(280);
  });
});
