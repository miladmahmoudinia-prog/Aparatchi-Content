import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { writeClientCatalogArtifacts } from './client-catalog.mjs';

import { reviewedKoreanSeries, reviewedRegionalPending } from './regional-identity.mjs';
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
if (animationReport.changed || koreanShelvesRepaired || process.env.APARATCHI_REBUILD_RETIRED_OPERATOR === '1') {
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
const publicItems = result.index.items;
const operatorLeak = publicItems.filter(item => item.operatorOnly || item.access === 'operator' || /--operator$/i.test(String(item.id)) || (item.categoryKeys || []).includes('mobile-operator'));
const regionalLeak = publicItems.filter(item => item.type === 'series' && (item.categoryKeys || []).includes('foreign-series') &&
  (item.isAnimation || item.isAnime || item.animationClassificationPending || item.regionalClassificationPending || (item.categoryKeys || []).some(k => ['korean-series','animation-series','anime-series'].includes(k))));
if (operatorLeak.length || regionalLeak.length) throw Error('Retired operator or incompatible regional shelf leaked into public index');
const report = {
  sourceItems: catalog.items.length, visibleItems: publicItems.length,
  operatorSourceEditions: catalog.items.filter(item => item.operatorOnly || item.access === 'operator' || /--operator$/i.test(String(item.id))).length,
  operatorLeak: operatorLeak.length, regionalLeak: regionalLeak.length,
  koreanShelvesRepaired, pendingAnimatedSeries: publicItems.filter(item => item.type === 'series' && item.animationClassificationPending && !item.isAnimation).length,
  regionalPending: publicItems.filter(item => item.regionalClassificationPending).length,
  reviewedKoreanExamples: publicItems.filter(reviewedKoreanSeries).map(item=>({name:item.nameFa,id:item.id,countries:item.countryCodes,language:item.originalLanguage,categories:item.categoryKeys})),
  unresolvedTunnel: publicItems.filter(reviewedRegionalPending).map(item=>({name:item.nameFa,year:item.year,categories:item.categoryKeys,pending:item.regionalClassificationPending})),
  koreanSeries: publicItems.filter(item => (item.categoryKeys || []).includes('korean-series')).length,
  animationSeries: publicItems.filter(item => (item.categoryKeys || []).includes('animation-series')).length,
  animeSeries: publicItems.filter(item => (item.categoryKeys || []).includes('anime-series')).length,
  rookieCops: publicItems.filter(item => item.type === 'series' && Number(item.year) === 2022 && /rookie cops|پلیس.{0,8}تازه.{0,2}کار/i.test([item.name,item.nameFa].join(' '))).map(item => ({id:item.id,name:item.nameFa,categoryKeys:item.categoryKeys})),
};
console.log('Public shelf audit: ' + JSON.stringify(report));
// A small public, revision-bound record of what actually made it to clients.
const summary = item => ({ id: item.id, name: item.nameFa || item.name, firstSeenAt: item.firstSeenAt, publishedAt: item.publishedAt });
const iranianSeries = publicItems.filter(i => i.type === 'series' && i.categoryKeys?.includes('iranian-series'));
const published = {
  clientRevision: result.clientRevision, updatedAt: catalog.updatedAt,
  count: publicItems.length, startupBytes: result.bootstrapSizeBytes,
  movies: publicItems.filter(i => i.type === 'movie').length,
  series: publicItems.filter(i => i.type === 'series').length,
  iranianSeries: iranianSeries.map(summary),
  recentMovies: publicItems.filter(i => i.type === 'movie').slice(0, 20).map(summary),
  recentSeries: publicItems.filter(i => i.type === 'series').slice(0, 20).map(summary),
  unavailable: catalog.items.filter(i => i.availabilityAuditStatus === 'confirmed-unavailable' ||
    i.sourceAvailabilityStatus === 'confirmed-unavailable').map(i => ({id:i.id, type:i.type, name:i.nameFa || i.name})),
};
await fs.writeFile('publication-report.json', JSON.stringify(published, null, 2) + '\n');
console.log('Published catalog:', published.count, 'Iranian series:', iranianSeries.length, 'startup bytes:', published.startupBytes);
if (process.env.APARATCHI_REBUILD_RETIRED_OPERATOR === '1') await fs.writeFile('public-shelf-audit.json', JSON.stringify(report, null, 2) + '\n');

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
  bootstrapParts: result.bootstrapParts,
  bootstrapIndex: 'catalog-bootstrap.json',
  detailBase: 'catalog-items/',
};
await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log(
  `Client catalog rebuilt: items=${result.index.items.length}, indexChanged=${result.indexChanged}, detailFilesChanged=${result.changedDetailFiles}`,
);
