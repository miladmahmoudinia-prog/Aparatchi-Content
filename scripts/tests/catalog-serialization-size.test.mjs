import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
test('canonical catalog is serialized losslessly without pretty-print expansion', async () => {
  const sync = await fs.readFile('scripts/sync-upera.mjs', 'utf8');
  const rebuild = await fs.readFile('scripts/rebuild-client-catalog.mjs', 'utf8');
  assert.ok(sync.includes('const serialized = `${JSON.stringify(value)}\\n`;'));
  assert.ok(rebuild.includes('const catalogSerialized = `${JSON.stringify(catalog)}\\n`;'));
  const original = { items: [{ id: '1', people: [{ name: 'نام', role: 'actor' }], downloads: [{ url: 'https://example.com/a' }] }] };
  const compact = JSON.stringify(original);
  assert.deepEqual(JSON.parse(compact), original);
  assert.ok(Buffer.byteLength(compact) < Buffer.byteLength(JSON.stringify(original, null, 2)));
});
