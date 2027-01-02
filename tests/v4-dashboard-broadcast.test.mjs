import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('Fantasy includes Sparkle icon and clean 5-tab navigation uses a Bento grid More icon', () => {
  const nav = read('apps/web/src/components/app/primary-navigation.ts');
  const icons = read('apps/web/src/components/fc/fc-icons.tsx');
  const menu = read('apps/web/src/components/app/mobile-app-menu.tsx');
  assert.match(nav, /label:\s*'FANTASY'.*href:\s*'\/fantasy'.*icon:\s*'sparkle'/s);
  assert.match(nav, /\.\.\.primaryNavigation\.slice\(3\)/);
  assert.doesNotMatch(nav, /href:\s*'\/fixtures'/);
  assert.match(icons, /case 'sparkle':/);
  assert.match(icons, /case 'more':[\s\S]*<rect x="3\.5" y="3\.5"/);
  assert.match(menu, /FC_ARENA_LOGO_DATA_URI/);
  assert.match(menu, /href:\s*'\/fixtures'/);
});

test('PersonalAwardRanks renders Golden Boot & Golden Glove ranks with reduced-motion support', () => {
  const component = read('apps/web/src/components/fc/personal-award-ranks.tsx');
  const css = read('apps/web/src/components/fc/personal-award-ranks.module.css');
  assert.match(component, /Golden Boot/);
  assert.match(component, /Golden Glove/);
  assert.match(component, /href="\/awards\/golden-boot"/);
  assert.match(component, /href="\/awards\/golden-glove"/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /scaleX/);
});

test('Dashboard uses V4 broadcast modules, removes duplicate lower stats boxes, and renders PersonalAwardRanks', () => {
  const dashboard = read('apps/web/src/app/dashboard/page.tsx');
  const v4Css = read('apps/web/src/app/dashboard/v4-broadcast.module.css');
  const obsidian = read('apps/web/src/app/obsidian-matchday.css');
  assert.match(dashboard, /<PersonalAwardRanks/);
  assert.match(dashboard, /v4Styles\.stadiumHero/);
  assert.match(dashboard, /v4Styles\.fantasyCard/);
  assert.match(dashboard, /career\.profile\.profileImageUrl/);
  assert.doesNotMatch(dashboard, /Season Win Rate|Goals & Honours/);
  assert.match(v4Css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(obsidian, /backdrop-filter:\s*none|backdrop-filter:\s*blur\(20px\)/);
  assert.match(obsidian, /--fc-pearl-canvas:\s*#(?:f2f5fa|f5f1e8)/);
});
