import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { writeClientCatalogArtifacts } from './client-catalog.mjs';

import { reviewedGeneralDocs, repairKoreanShelf, repairAnimationCatalog } from './classification.mjs';
import { applyAvailability, applySourceAvailability } from './title-availability.mjs';
const root = process.cwd();
const catalogPath = path.join(root, 'catalog.json');
const manifestPath = path.join(root, 'catalog-manifest.json');
const previousCatalog = await fs.readFile(catalogPath, 'utf8');
const catalog = JSON.parse(previousCatalog);
async function readOptionalState(name) {
  try { return JSON.parse(await fs.readFile(path.join(root, name), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return {}; }
}
const sourceState = await readOptionalState('cleanup-state.json');
const syncState = await readOptionalState('sync-state.json');
applyAvailability(catalog.items, syncState.titleAvailabilityAudit || {});
applySourceAvailability(catalog.items, sourceState, syncState.titleAvailabilityAudit || {});
const animationReport = repairAnimationCatalog(catalog, await readOptionalState('tmdb-cache.json'));
console.log(`Animation shelf check: ${JSON.stringify({ ...animationReport, samples: undefined })}`);
let koreanShelvesRepaired = 0;
for (const item of catalog.items) {
  if (repairKoreanShelf(item)) koreanShelvesRepaired++;
  if (!reviewedGeneralDocs.has(item.id)) continue;
  const fields = { isDocumentary: true, isWildlife: false, contentKind: 'documentary',
    categoryKeys: [...new Set([...(item.categoryKeys || []).filter(k => k !== 'wildlife'), 'documentaries'])],
    categoryLabels: [...new Set([...(item.categoryLabels || []).filter(k => k !== 'حیات وحش'), 'مستند'])] };
  if (Object.entries(fields).some(([k,v]) => JSON.stringify(item[k]) !== JSON.stringify(v))) {
    Object.assign(item, fields);
  }
}
// Lossless compaction: never delete titles, metadata or playable links to fit GitHub.
if (animationReport.changed || koreanShelvesRepaired) {
  catalog.updatedAt = new Date().toISOString();
  console.log(`Korean shelf repairs: ${koreanShelvesRepaired}`);
}
const catalogSerialized = `${JSON.stringify(catalog)}\n`;
if (Buffer.byteLength(catalogSerialized) >= 100 * 1024 * 1024) {
  throw new Error('Canonical catalog exceeds GitHub 100 MiB limit even after lossless compaction. Preserve existing published catalog; migrate storage to shards.');
}
if (Buffer.byteLength(catalogSerialized) >= 90 * 1024 * 1024) {
  console.warn('::warning::Canonical catalog exceeds 90 MiB after compaction; migrate to sharded storage before the 100 MiB GitHub limit.');
}
if (previousCatalog !== catalogSerialized) await fs.writeFile(catalogPath, catalogSerialized);
const result = await writeClientCatalogArtifacts(root, catalog);

// Rebuilding the compact client artifacts can change the visible item count,
// client revision and bootstrap revision without touching catalog.json. Keep
// the manifest bound to those freshly generated artifacts in the same step so
// regression tests and mobile clients never observe a stale manifest/index pair.
const manifest = {
  schemaVersion: 2,
  revision: createHash('sha256').update(catalogSerialized).digest('hex'),
  clientRevision: result.clientRevision,
  clientItemCount: result.clientItemCount,
  catalogVersion: String(catalog?.version || 'client-index').trim(),
  catalogUpdatedAt: String(catalog?.updatedAt || '').trim(),
  sizeBytes: Buffer.byteLength(catalogSerialized),
  clientSizeBytes: result.clientSizeBytes,
  clientIndex: 'catalog-index.json',
  bootstrapRevision: result.bootstrapRevision,
  bootstrapItemCount: result.bootstrapItemCount,
  bootstrapSizeBytes: result.bootstrapSizeBytes,
  bootstrapIndex: 'catalog-bootstrap.json',
  detailBase: 'catalog-items/',
};
await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log(
  `Client catalog rebuilt: items=${result.index.items.length}, indexChanged=${result.indexChanged}, detailFilesChanged=${result.changedDetailFiles}`,
);
