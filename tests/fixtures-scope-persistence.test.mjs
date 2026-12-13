import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function loadHelper({ blocked = false } = {}) {
  const store = new Map();
  const exports = {};
  const storage = {
    getItem(key) {
      if (blocked) throw new Error('Storage blocked');
      return store.get(key) ?? null;
    },
    setItem(key, value) {
      if (blocked) throw new Error('Storage blocked');
      store.set(key, value);
    },
  };
  const code = ts.transpileModule(
    fs.readFileSync('apps/web/src/lib/fixture-view-state.ts', 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;

  vm.runInNewContext(code, {
    exports,
    window: { sessionStorage: storage },
    sessionStorage: storage,
  });

  return { exports, store };
}

test('fixture-view-state persists All Matches scope, filters, limit, and scroll per user', () => {
  const { exports } = loadHelper();

  assert.equal(exports.readFixturesViewState('user-a').scope, 'MY');

  exports.saveFixturesViewState('user-a', {
    scope: 'ALL',
    filter: 'COMPLETED',
    selectedTournamentId: 'cup-1',
    selectedGroupId: 'group-b',
    selectedMatchday: '3',
    selectedStage: 'KNOCKOUT',
    selectedTeam: 'team-9',
    searchQuery: 'Alpha',
    sortOrder: 'latest',
    renderLimit: 80,
    expandedResultMatchId: 'match-44',
    scrollY: 640,
  });

  const restoredA = { ...exports.readFixturesViewState('user-a') };
  assert.deepEqual(restoredA, {
    scope: 'ALL',
    filter: 'COMPLETED',
    selectedTournamentId: 'cup-1',
    selectedGroupId: 'group-b',
    selectedMatchday: '3',
    selectedStage: 'KNOCKOUT',
    selectedTeam: 'team-9',
    searchQuery: 'Alpha',
    sortOrder: 'latest',
    renderLimit: 80,
    expandedResultMatchId: 'match-44',
    scrollY: 640,
  });

  // Different accounts stay isolated and default cleanly to MY.
  assert.equal(exports.readFixturesViewState('user-b').scope, 'MY');
});

test('fixture-view-state falls back gracefully when storage is malformed or blocked', () => {
  const { exports, store } = loadHelper();
  store.set('fc-arena:fixtures-view:user-corrupt', '{bad-json');
  assert.deepEqual(
    { ...exports.readFixturesViewState('user-corrupt') },
    { ...exports.defaultFixturesViewState() },
  );

  const blocked = loadHelper({ blocked: true });
  blocked.exports.saveFixturesViewState('user-mem', {
    ...blocked.exports.defaultFixturesViewState(),
    scope: 'ALL',
    filter: 'LIVE',
    scrollY: 320,
  });
  const memState = blocked.exports.readFixturesViewState('user-mem');
  assert.equal(memState.scope, 'ALL');
  assert.equal(memState.filter, 'LIVE');
  assert.equal(memState.scrollY, 320);
});

test('fixtures page and match detail preserve All Matches navigation contract', () => {
  const fixturesPage = fs.readFileSync('apps/web/src/app/fixtures/page.tsx', 'utf8');
  const matchPage = fs.readFileSync('apps/web/src/app/matches/[matchId]/page.tsx', 'utf8');

  assert.match(fixturesPage, /readFixturesViewState/);
  assert.match(fixturesPage, /saveFixturesViewState/);
  assert.match(fixturesPage, /switchedLeague\s*=\s*Boolean\(feedState\.current\.leagueId\)/);
  assert.match(fixturesPage, /if\s*\(switchedLeague\)\s*\{/);
  // Keep clean match hrefs for Android/navigation regressions (never append ?from= query params).
  assert.match(fixturesPage, /href=\{href\}/);
  assert.doesNotMatch(fixturesPage, /\?from=fixtures/);

  assert.match(matchPage, /href="\/fixtures"/);
  assert.match(matchPage, /Back to Fixtures/);
  assert.match(matchPage, /Back to Tournament/);
});
