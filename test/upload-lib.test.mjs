import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareUpload } from '../src/sol/upload-lib.mjs';
import { buildMetadata } from '../src/sol/sol-lib.mjs';

const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]).toString('base64');
const meta = buildMetadata({ name: 'Shortcat', symbol: 'SCAT', description: 'gm', image: 'pending', side: 'bear', socials: { twitter: 'https://x.com/a' } });

test('a valid upload keeps only allowed fields and the side', () => {
  const u = prepareUpload({ image: png, meta: { ...meta, evil: '<script>', website: 'javascript:alert(1)' } });
  assert.equal(u.ext, 'png');
  assert.equal(u.meta.symbol, 'SCAT');
  assert.equal(u.meta.twitter, 'https://x.com/a');
  assert.equal('evil' in u.meta, false);
  assert.equal('website' in u.meta, false);
  assert.match(u.meta.description, /^gm\n\nSide: Bear · launched on Janus$/);
});

test('bad uploads are refused', () => {
  assert.throws(() => prepareUpload({ image: 'data:image/svg+xml;base64,PHN2Zz4=', meta }), /PNG, JPEG/);
  assert.throws(() => prepareUpload({ image: 'data:image/png;base64,' + Buffer.from('not a png at all').toString('base64'), meta }), /does not match/);
  assert.throws(() => prepareUpload({ image: 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2.1 * 1024 * 1024)]).toString('base64'), meta }), /2 MB/);
  assert.throws(() => prepareUpload({ image: png, meta: { ...meta, description: 'no side line' } }), /side/i);
});
