import { describe, expect, it } from 'vitest';
import {
  buildCandidateFromFeed,
  classifyConfidence,
  classifyItemType,
  cleanNewsTitle,
  extractRedeemCodeFromText,
  normalizeRedeemCode,
  parseAtomOrRssItems,
  parseEaOfficialNews,
  parseRadioTimesRedeemCodes,
  parseRenderzCalendarEvents,
  parseRenderzExpiredRedeemCodes,
  parseRenderzProgramList,
  parseRenderzProgramPlayers,
  parseRenderzPrograms,
  parseRenderzRedeemCodes,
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

  it('never classifies article-only text without a code as REDEEM_CODE', () => {
    expect(classifyItemType('All EA FC Mobile Codes & how to redeem them', 'Guide list', null)).toBe('GUIDE');
    expect(classifyItemType('WINTER2027', 'Reward: Gems', 'WINTER2027')).toBe('REDEEM_CODE');
  });

  it('cleans duplicate publisher suffixes and analysis tags from news titles', () => {
    expect(cleanNewsTitle('[Source analysis] EA FC Mobile TOTY review - Yahoo Tech', 'Yahoo Tech')).toBe(
      'EA FC Mobile TOTY review',
    );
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

  it('parses Atom/YouTube XML and RSS feeds and drops stale >45d items', () => {
    const now = new Date('2026-12-29T12:00:00Z');
    const atom = `
      <feed>
        <entry>
          <title>FC Mobile New Redeem Code: FESTIVE27</title>
          <link rel="alternate" href="https://www.youtube.com/watch?v=abc12345" />
          <published>2026-12-28T08:00:00Z</published>
          <summary><![CDATA[Claim gems using redeem code: FESTIVE27 today.]]></summary>
        </entry>
      </feed>
    `;
    const parsed = parseAtomOrRssItems(atom, 'YouTube FC Mobile');
    expect(parsed).toHaveLength(1);
    const candidate = buildCandidateFromFeed(parsed[0], 1, true, now);
    expect(candidate).toMatchObject({
      type: 'REDEEM_CODE',
      confidence: 'RUMOR',
      status: 'PUBLISHED',
      redeemCode: 'FESTIVE27',
      sourceUrl: 'https://www.youtube.com/watch?v=abc12345',
    });
    const stale = buildCandidateFromFeed({ ...parsed[0], publishedAt: new Date('2025-05-01T00:00:00Z') }, 1, true, now);
    expect(stale).toBeNull();
  });

  it('parses RenderZ JSON-LD active codes with rewards and release dates', () => {
    const html = `
      <script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[{"@type":"ItemList","name":"Active Redeem Codes","itemListElement":[
        {"@type":"ListItem","position":1,"name":"FOOTBALLDAY","description":"1 Winter Wonders"}
      ]}]}
      </script>
      <div><span>FOOTBALLDAY</span><span>Released 26 Dec</span></div>
    `;
    const codes = parseRenderzRedeemCodes(html, new Date('2026-12-29T12:00:00Z'));
    expect(codes).toHaveLength(1);
    expect(codes[0]).toMatchObject({
      redeemCode: 'FOOTBALLDAY',
      type: 'REDEEM_CODE',
      keyRewards: ['1 Winter Wonders'],
      sourceLabel: 'RenderZ',
    });
    expect(codes[0].startsAt?.toISOString().startsWith('2026-12-26')).toBe(true);
  });

  it('extracts RenderZ expired redeem codes cleanly without touching active codes', () => {
    const html = `
      <h2>Active Redeem Codes</h2>
      <div><span>FOOTBALLDAY</span><span>Released 26 Dec</span></div>
      <h2>Expired Redeem Codes</h2>
      <div><span>CHILLMATCH</span><span>Released 19 Dec · EXPIRED</span></div>
      <div><span>ELMINUTO116</span><span>Released 15 Dec · EXPIRED</span></div>
      <div><span>BUTENOR</span><span>Released 7 Dec · Expired 13 Dec</span></div>
      <h2>How to redeem</h2>
    `;
    expect(parseRenderzExpiredRedeemCodes(html)).toEqual(['CHILLMATCH', 'ELMINUTO116', 'BUTENOR']);
  });

  it('extracts text-only RenderZ programs and launched player cards without image URLs', () => {
    const programsHtml = `
      <script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[{"@type":"ItemList","name":"Programs","itemListElement":[
        {"@type":"ListItem","position":1,"name":"Winter Wonders 27","url":"https://renderz.app/programs/PROGRAM_WW27-winter-wonders-27","image":"https://images-v2.renderz.app/logo"},
        {"@type":"ListItem","position":2,"name":"Bad Host","url":"https://evil.example/programs/x"}
      ]}]}
      </script>
    `;
    const list = parseRenderzProgramList(programsHtml, 6);
    expect(list).toEqual([
      {
        name: 'Winter Wonders 27',
        slug: 'PROGRAM_WW27-winter-wonders-27',
        url: 'https://renderz.app/programs/PROGRAM_WW27-winter-wonders-27',
      },
    ]);

    const detailHtml = `
      <a href="/player/24056328-milinkovic-savic">
        <img src="https://images-v2.renderz.app/secret" alt="Milinkovi&#263;-Savi&#263; 124 OVR CM FC Mobile card" />
      </a>
      <a href="/player/24056328-milinkovic-savic">
        <img src="https://images-v2.renderz.app/dup" alt="Milinkovi&#263;-Savi&#263; 124 OVR CM FC Mobile card" />
      </a>
      <a href="/player/24056354-h-jbjerg">
        <img src="https://images-v2.renderz.app/secret2" alt="Højbjerg 121 OVR CDM FC Mobile card" />
      </a>
    `;
    // Decode entities handled by HTML_ENTITIES; keep Unicode directly tested
    const detailHtmlClean = detailHtml.replace('Milinkovi&#263;-Savi&#263;', 'Milinković-Savić');
    const players = parseRenderzProgramPlayers(detailHtmlClean, 'Winter Wonders 27', 'PROGRAM_WW27-winter-wonders-27', 12);
    expect(players).toHaveLength(2);
    expect(players[0]).toEqual({
      id: '24056328',
      name: 'Milinković-Savić',
      rating: 124,
      position: 'CM',
      program: 'Winter Wonders 27',
      programSlug: 'PROGRAM_WW27-winter-wonders-27',
      playerUrl: 'https://renderz.app/player/24056328-milinkovic-savic',
    });
    expect(players[1]?.rating).toBe(121);
    expect(JSON.stringify(players)).not.toContain('images-v2.renderz.app');
  });

  it('parses Radio Times active codes and expired code list cleanly', () => {
    const html = `
      <h1>FC Mobile codes</h1>
      <h2>Latest codes</h2>
      <ul>
        <li>CHILLMATCH (NEW!) — 300x Star Shards</li>
        <li>CYBERSHARDS — 300x Star Shards</li>
      </ul>
      <h2>Expired codes</h2>
      <ul>
        <li>BALLONDOR70</li>
        <li>27UPDATE</li>
      </ul>
      <h2>How to redeem</h2>
    `;
    const parsed = parseRadioTimesRedeemCodes(html, new Date('2026-12-29T12:00:00Z'));
    expect(parsed.active.map((i) => i.redeemCode)).toEqual(['CHILLMATCH', 'CYBERSHARDS']);
    expect(parsed.active[0].keyRewards).toEqual(['300x Star Shards']);
    expect(parsed.expiredCodes).toEqual(['BALLONDOR70', '27UPDATE']);
  });

  it('parses RenderZ calendar live/upcoming events and programs without images', () => {
    const calHtml = `
      <script type="application/ld+json">
      {"@graph":[{"@type":"ItemList","name":"FC Mobile events","itemListElement":[
        {"@type":"ListItem","name":"WINTER WONDERS","url":"https://renderz.app/calendar#ww"},
        {"@type":"ListItem","name":"NEW YEAR DRAFT","url":"https://renderz.app/calendar#ny"}
      ]}]}
      </script>
      <div><span>Campaign</span><span>WINTER WONDERS</span><span>Dec 17, 2026 – Jan 14, 2027 UTC</span><span>Day 13 of 28</span></div>
      <div><span>Draft</span><span>NEW YEAR DRAFT</span><span>Jan 2 – 9, 2027 UTC</span></div>
    `;
    const events = parseRenderzCalendarEvents(calHtml, new Date('2026-12-29T12:00:00Z'));
    expect(events[0].type).toBe('LIVE');
    expect(events[0].keyRewards).toEqual(['Campaign', 'Day 13 of 28']);
    expect(events[1].type).toBe('UPCOMING');

    const progHtml = `
      <script type="application/ld+json">
      {"@graph":[{"@type":"ItemList","name":"Programs","itemListElement":[
        {"@type":"ListItem","name":"Winter Wonders 27","url":"https://renderz.app/programs/PROGRAM_WW27"}
      ]}]}
      </script>
      <div><span>Winter Wonders 27</span><span>66 players</span><span>Hernández</span><span>De Gea</span><span>Released Dec 9, 2026</span><span>View all 66</span></div>
    `;
    const progs = parseRenderzPrograms(progHtml, new Date('2026-12-29T12:00:00Z'));
    expect(progs).toHaveLength(1);
    expect(progs[0].keyRewards).toContain('66 Players');
    expect(progs[0].keyRewards).toContain('Hernández');
  });

  it('parses EA official news strictly as CONFIRMED', () => {
    const eaHtml = `<a href="/games/ea-sports-fc/fc-mobile/news/fcm27-winter-wonders"><h3>Celebrate Winter Wonders in FC Mobile</h3></a>`;
    const items = parseEaOfficialNews(eaHtml);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      confidence: 'CONFIRMED',
      type: 'LIVE',
      sourceUrl: 'https://www.ea.com/games/ea-sports-fc/fc-mobile/news/fcm27-winter-wonders',
    });
  });

  it('strips CDATA/tags linearly and decodes HTML entities in a single pass', () => {
    expect(sanitizeSummary('<![CDATA[<b>TOTY</b> &amp;lt;script&amp;gt;]]>')).toBe('TOTY &lt;script&gt;');
    const repeated = '<![CDATA[a'.repeat(500);
    expect(sanitizeSummary(repeated).length).toBeLessThanOrEqual(280);
  });
});
