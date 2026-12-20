import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { repairAnimationCatalog, restorePendingAnimationShelves } from './classification.mjs';
const catalog = JSON.parse(await fs.readFile('catalog.json', 'utf8'));
const cache = JSON.parse(await fs.readFile('tmdb-cache.json', 'utf8'));
let legacyRestored = 0;
const ref = String(process.env.APARATCHI_LEGACY_ANIMATION_REF || '').trim();
if (ref) {
  if (!/^[a-f0-9]{40}$/i.test(ref)) throw Error('Expected a verified historical commit SHA');
  const previous = JSON.parse(execFileSync('git', ['show', ref + ':catalog.json'], { encoding: 'utf8', maxBuffer: 150 * 1024 * 1024 }));
  legacyRestored = restorePendingAnimationShelves(catalog, previous);
}
const result = repairAnimationCatalog(catalog, cache);
if (result.changed || legacyRestored) {
  catalog.updatedAt = new Date().toISOString();
  await fs.writeFile('catalog.json', JSON.stringify(catalog) + '\n');
}
await fs.writeFile('animation-classification-report.json', JSON.stringify({ ...result, legacyRestored, checkedAt: new Date().toISOString() }, null, 2) + '\n');
console.log(JSON.stringify({ ...result, legacyRestored }));
