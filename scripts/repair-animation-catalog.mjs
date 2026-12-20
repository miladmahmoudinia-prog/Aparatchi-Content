import fs from 'node:fs/promises';
import { repairAnimationCatalog } from './classification.mjs';
const catalog = JSON.parse(await fs.readFile('catalog.json', 'utf8'));
const cache = JSON.parse(await fs.readFile('tmdb-cache.json', 'utf8'));
const result = repairAnimationCatalog(catalog, cache);
if (result.changed) {
  catalog.updatedAt = new Date().toISOString();
  await fs.writeFile('catalog.json', JSON.stringify(catalog) + '\n');
}
await fs.writeFile('animation-classification-report.json', JSON.stringify({ ...result, checkedAt: new Date().toISOString() }, null, 2) + '\n');
console.log(JSON.stringify(result));
