import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepareLogoUpload } from '../apps/web/src/lib/logo-upload.ts';

test('prepareLogoUpload handles MIME aliases cleanly and rejects empty, non-image, or >15 MB inputs', async () => {
  await assert.rejects(
    () => prepareLogoUpload(new File([], 'empty.png', { type: 'image/png' }), { label: 'Team logo' }),
    /Select a team logo image/,
  );

  await assert.rejects(
    () =>
      prepareLogoUpload(new File(['%PDF-1.4'], 'doc.pdf', { type: 'application/pdf' }), {
        label: 'Team logo',
      }),
    /Use a PNG, JPG, JPEG, WEBP/,
  );

  const oversized = new File([new Uint8Array(16 * 1024 * 1024)], 'huge.png', { type: 'image/png' });
  await assert.rejects(
    () => prepareLogoUpload(oversized, { label: 'Team logo' }),
    /15 MB or smaller/,
  );

  // Without DOM canvas in Node, valid small image/jpg aliases normalize cleanly to image/jpeg.
  const jpgFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'crest.jpg', {
    type: 'image/jpg',
  });
  const prepared = await prepareLogoUpload(jpgFile, { label: 'Team logo' });
  assert.equal(prepared.type, 'image/jpeg');
});

test('all three logo uploaders use prepareLogoUpload and accessible sr-only file inputs', () => {
  const entry = fs.readFileSync('apps/web/src/components/tournaments/entry-logo-upload.tsx', 'utf8');
  const tournament = fs.readFileSync('apps/web/src/components/tournaments/tournament-logo-upload.tsx', 'utf8');
  const league = fs.readFileSync('apps/web/src/app/leagues/[leagueId]/settings/page.tsx', 'utf8');

  for (const src of [entry, tournament, league]) {
    assert.match(src, /prepareLogoUpload/);
    assert.match(src, /className="sr-only"/);
  }
  assert.match(league, /canManageSettings\s*\?\?\s*Boolean\(league\?\.adminRole\)/);
});
