import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('Fantasy includes Sparkle icon while keeping all 6 navigation destinations', () => {
  const nav = read('apps/web/src/components/app/primary-navigation.ts');
  const icons = read('apps/web/src/components/fc/fc-icons.tsx');
  assert.match(nav, /label:\s*'FANTASY'.*href:\s*'\/fantasy'.*icon:\s*'sparkle'/s);
  assert.match(nav, /\.\.\.primaryNavigation\.slice\(3\)/);
  assert.match(icons, /case 'sparkle':/);
});

test('PersonalAwardRanks renders Golden Boot & Golden Glove ranks with reduced-motion support', () => {
  const component = read('apps/web/src/components/fc/personal-award-ranks.tsx');
  const css = read('apps/web/src/components/fc/personal-award-ranks.module.css');
  assert.match(component, /Your Golden Boot/);
  assert.match(component, /Your Golden Glove/);
  assert.match(component, /href="\/awards\/golden-boot"/);
  assert.match(component, /href="\/awards\/golden-glove"/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /scaleX/);
});

test('Dashboard uses V4 broadcast modules, W-D-L bar, Fantasy preview, and PersonalAwardRanks', () => {
  const dashboard = read('apps/web/src/app/dashboard/page.tsx');
  const v4Css = read('apps/web/src/app/dashboard/v4-broadcast.module.css');
  const obsidian = read('apps/web/src/app/obsidian-matchday.css');
  assert.match(dashboard, /<PersonalAwardRanks/);
  assert.match(dashboard, /v4Styles\.stadiumHero/);
  assert.match(dashboard, /v4Styles\.wdlBar/);
  assert.match(dashboard, /v4Styles\.fantasyCard/);
  assert.match(v4Css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(obsidian, /backdrop-filter: blur\(20px\)/);
  assert.match(obsidian, /--fc-pearl-canvas: #f5f1e8/);
});
