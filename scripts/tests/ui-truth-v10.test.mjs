import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { buildClientCatalogArtifacts } from '../client-catalog.mjs';
import { applyVerifiedPersianTitleOverrides } from '../persian-title-overrides.mjs';

const usableMovieMedia = (item) => item?.type === 'movie' && Array.isArray(item.downloads) && item.downloads.length > 0;

test('verified Twisted Metal Persian display title is the proper translation', () => {
  const catalog = { items: [{ id: 'twisted', type: 'series', name: 'Twisted Metal', nameFa: 'تویستد متال' }] };
  const changes = applyVerifiedPersianTitleOverrides(catalog);
  assert.ok(changes.titleChanges >= 1);
  assert.equal(catalog.items[0].nameFa, 'فلز درهم‌تنیده');
  assert.equal(catalog.items[0].nameFaSource, 'verified-override');
});

test('Home bootstrap carries immediate lightweight actions for its media-equipped movie rows', async () => {
  const catalog = JSON.parse(await fs.readFile('catalog.json', 'utf8'));
  const artifacts = buildClientCatalogArtifacts(catalog);
  const clientMovieIds = new Set(artifacts.index.items.filter(usableMovieMedia).map((item) => item.id));
  const bootstrapMovies = artifacts.bootstrap.items.filter(usableMovieMedia);
  assert.ok(bootstrapMovies.length > 0, 'Home bootstrap lost all immediate movie actions');
  for (const item of bootstrapMovies) {
    assert.ok(clientMovieIds.has(item.id), 'bootstrap action row must come from the current client index');
    const files = item.downloads.flatMap((section) => section.files || []);
    assert.ok(files.length > 0, 'every media-equipped Home movie has an immediate bootstrap action');
    assert.ok(files.every((file) => /^https?:\/\//i.test(String(file.url || ''))), 'bootstrap exposed a non-HTTP media action');
  }
  const bootstrapBytes = Buffer.byteLength(JSON.stringify(artifacts.bootstrap));
  const clientBytes = Buffer.byteLength(JSON.stringify(artifacts.index));
  assert.ok(bootstrapBytes < clientBytes * 0.55, 'complete navigation bootstrap must stay materially smaller than the full client index');
  console.log(JSON.stringify({ bootstrapMovies: bootstrapMovies.length, bootstrapBytes, clientBytes }));
});

test('client ordering is real add/update freshness, not production year', () => {
  const media = (id) => [{ id: `${id}-media`, files: [{ id: `${id}-file`, mode: 'download', url: `https://cdn.test/${id}.mp4`, language: 'subtitled' }] }];
  const catalog = { items: [
    { id: 'new-year-old-update', type: 'movie', name: 'New Year', nameFa: 'سال جدید', year: 2026, poster: 'https://img.test/a.jpg', backdrop: 'https://img.test/a-bg.jpg', downloads: media('a'), firstSeenAt: '2026-08-01T00:00:00Z' },
    { id: 'old-year-fresh-update', type: 'series', name: 'Old Year Fresh', nameFa: 'قدیمی تازه', year: 2015, poster: 'https://img.test/b.jpg', backdrop: 'https://img.test/b-bg.jpg', downloads: [{ id: 'e1', seasonNumber: 1, episodeNumber: 1, files: [{ id: 'e1f', mode: 'download', url: 'https://cdn.test/e1.mp4', language: 'subtitled' }] }], meaningfulUpdatedAt: '2026-08-16T10:00:00Z', updateLabel: 'قسمت ۱ اضافه شد', publicationStatus: 'published' },
  ] };
  const artifacts = buildClientCatalogArtifacts(catalog);
  assert.equal(artifacts.index.items[0].id, 'old-year-fresh-update');
});

test('episode frame generation seeks to the actual episode midpoint', async () => {
  const source = await fs.readFile('scripts/sync-upera.mjs', 'utf8');
  assert.match(source, /'ffprobe'[\s\S]*format=duration/);
  assert.match(source, /duration \* 0\.5/);
  assert.doesNotMatch(source, /String\(45 \+ \(\(Number\(group\?\.episodeNumber/);
});

test('bounded four-times-daily sync keeps immediate artwork for newly published episodes without a heavy PEOPLE lane', async () => {
  const workflow = await fs.readFile('.github/workflows/sync-upera.yml', 'utf8');
  const source = await fs.readFile('scripts/sync-upera.mjs', 'utf8');
  assert.match(workflow, /cron: '17 2,8,14,20 \* \* \*'/);
  assert.match(source, /if \(latestForwardEpisode\)[\s\S]*generateEpisodeFrameArtwork/);
  assert.doesNotMatch(workflow, /UPERA_SYNC_MODE: 'PEOPLE'/);
  assert.doesNotMatch(workflow, /timeout 90s sudo apt-get/);
});
