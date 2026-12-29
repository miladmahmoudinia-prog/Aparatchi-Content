import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClientCatalogArtifacts,
  serializeStartupCatalog,
  buildLiveCatalogBaseline,
  buildLiveCatalogDelta,
  clientSummaryForItem,
} from '../client-catalog.mjs';

test('client item summary keeps bounded episode actions and a compact first-screen people preview', () => {
  const item = {
    id: 'series-1', type: 'series', slug: 'series-1', ir: false, year: 2025,
    nameFa: 'نمونه', name: 'Sample', poster: 'p.jpg', backdrop: 'b.jpg',
    overview: 'الف'.repeat(500), genres: ['درام'], access: 'free',
    publicationStatus: 'published', episodeCount: 20, categoryKeys: ['series', 'foreign-series'],
    downloads: [{ id: 'e1', seasonNumber: 1, episodeNumber: 1, files: [{ id: 'f1', mode: 'download', quality: '720p', url: 'https://example.test/a.mp4' }] }],
    people: [{
      id: 'p1', nameFa: 'بازیگر', name: 'Actor', role: 'actor', tmdbId: 42,
      image: 'https://image.test/p1.jpg', character: 'Hero', popularity: 99,
    }],
  };
  const { summary, stableDetailPath, stableDetailSerialized } = clientSummaryForItem(item);
  assert.equal(summary.id, item.id);
  assert.equal(summary.publicationStatus, 'published');
  assert.equal(summary.episodeCount, 20);
  assert.ok(summary.detailPath.startsWith('catalog-items/'));
  assert.ok(stableDetailPath.startsWith('catalog-stable/'));
  assert.match(stableDetailPath, /^catalog-stable\/[a-f0-9]{12}\.json$/);
  assert.deepEqual(JSON.parse(stableDetailSerialized), {
    schemaVersion: 1,
    type: summary.type,
    id: summary.id,
    detailPath: summary.detailPath,
  });
  assert.equal(summary.downloads?.length, 1);
  assert.equal(summary.downloads?.[0]?.episodeNumber, 1);
  assert.equal(summary.downloads?.[0]?.files?.length, 1);
  assert.equal(summary.people?.length, 1);
  assert.equal(summary.people?.[0]?.tmdbId, 42);
  assert.equal(summary.people?.[0]?.image, 'https://image.test/p1.jpg');
  assert.equal('popularity' in summary.people[0], false, 'heavy ranking metadata stays in the detail shard');
  assert.ok(summary.overview.length < item.overview.length);
});

test('detail path changes when the full item changes', () => {
  const base = { id: 'movie-1', type: 'movie', nameFa: 'الف', name: 'A', downloads: [] };
  const first = clientSummaryForItem(base).summary.detailPath;
  const second = clientSummaryForItem({ ...base, downloads: [{ id: 'x', files: [] }] }).summary.detailPath;
  assert.notEqual(first, second);
});

test('live catalog grows without a title cap and carries only cumulative changes', () => {
  const media = [{ files: [{ mode: 'download', url: 'https://cdn.test/movie.mp4', language: 'subtitled' }] }];
  const first = buildClientCatalogArtifacts({
    version: 'base', updatedAt: 'base-time', items: [
      { id: 'a', type: 'movie', nameFa: 'الف', name: 'A', downloads: media },
      { id: 'b', type: 'movie', nameFa: 'ب', name: 'B', downloads: media },
    ],
  }).bootstrap;
  const baseline = buildLiveCatalogBaseline(first);
  const current = buildClientCatalogArtifacts({
    version: 'next', updatedAt: 'next-time', items: [
      { id: 'c', type: 'movie', nameFa: 'ج', name: 'C', downloads: media, firstSeenAt: '2026-08-21T00:00:00Z' },
      { id: 'a', type: 'movie', nameFa: 'الف تازه', name: 'A', downloads: media },
    ],
  }).bootstrap;
  const { live } = buildLiveCatalogDelta(current, baseline);

  assert.equal(live.itemCount, 2);
  assert.deepEqual(live.itemOrder, ['movie:c', 'movie:a']);
  assert.deepEqual(live.upserts.map((item) => item.id), ['c', 'a']);
  assert.ok(live.touchedKeys.includes('movie:b'), 'a removed baseline title remains cumulative truth');

  const restored = buildClientCatalogArtifacts({
    version: 'restored', updatedAt: 'restored-time', items: [
      { id: 'b', type: 'movie', nameFa: 'ب', name: 'B', downloads: media },
      { id: 'a', type: 'movie', nameFa: 'الف', name: 'A', downloads: media },
    ],
  }).bootstrap;
  const next = buildLiveCatalogDelta(restored, baseline, live).live;
  assert.ok(next.upserts.some((item) => item.id === 'b'), 'a restored title cannot disappear from an older installed app');
  assert.ok(next.upserts.some((item) => item.id === 'a'), 'a reverted title remains explicit after it was touched');
});

test('client catalog stays bounded with compact episode actions and at most eight lightweight people previews', () => {
  const heavyItem = {
    id: 's', type: 'series', slug: 's', ir: false, year: 2020, nameFa: 'سریال', name: 'Series',
    poster: 'p', backdrop: 'b', overview: 'شرح', genres: ['درام'], access: 'free', publicationStatus: 'published',
    downloads: Array.from({ length: 80 }, (_, index) => ({
      id: `e${index + 1}`,
      seasonNumber: 1,
      episodeNumber: index + 1,
      title: `قسمت ${index + 1}`,
      files: Array.from({ length: 4 }, (_v, q) => ({ id: `f${index}-${q}`, url: `https://cdn.test/${index}/${q}.mp4`, quality: `${q}`, language: 'subtitled' })),
    })),
    people: Array.from({ length: 25 }, (_, index) => ({
      id: `p${index}`, nameFa: `نفر ${index}`, name: `Person ${index}`, role: 'actor', tmdbId: 1000 + index,
      image: `https://image.test/${index}.jpg`, character: `Character ${index}`, popularity: index,
    })),
  };
  const catalog = { version: '1', updatedAt: 'now', items: [heavyItem] };
  const artifacts = buildClientCatalogArtifacts(catalog);
  const fullBytes = Buffer.byteLength(JSON.stringify(catalog));
  assert.ok(artifacts.clientSizeBytes < fullBytes * 0.65);
  assert.ok(artifacts.index.items[0].downloads.every((section) => section.files.length > 0 && section.files.length <= 2));
  assert.ok(Array.isArray(artifacts.index.items[0].people));
  assert.equal(artifacts.index.items[0].people.length, 8);
  assert.ok(artifacts.index.items[0].people.every((person) => !('popularity' in person)));
  assert.deepEqual(artifacts.index.peopleWorks['tmdb:1000'], [0]);
  assert.ok(Object.values(artifacts.index.peopleWorks).every((indexes) => indexes.every(Number.isInteger)));
  assert.equal(artifacts.stableDetailFiles.length, 1);
  assert.match(artifacts.stableDetailFiles[0].path, /^catalog-stable\/[a-f0-9]{12}\.json$/);
  const stablePointer = JSON.parse(artifacts.stableDetailFiles[0].serialized);
  assert.equal(stablePointer.id, artifacts.index.items[0].id);
  assert.equal(stablePointer.type, artifacts.index.items[0].type);
  assert.equal(stablePointer.detailPath, artifacts.detailFiles[0].path);
  assert.ok(artifacts.stableDetailFiles[0].serialized.length < 300);
});

test('client index hides zero-media movies/series but keeps previously visible series with usable media', () => {
  const playableEpisode = [{ id: 'e1', seasonNumber: 1, episodeNumber: 1, files: [{ id: 'f1', mode: 'download', url: 'https://cdn.test/e1.mp4', language: 'subtitled' }] }];
  const catalog = {
    version: '1', updatedAt: 'now',
    items: [
      { id: 'building', type: 'series', nameFa: 'در حال تکمیل', name: 'Building', publicationStatus: 'building-archive', archiveComplete: false },
      { id: 'locked', type: 'series', nameFa: 'قبلاً منتشرشده', name: 'Locked', publicationStatus: 'building-archive', archiveComplete: false, visibilityLocked: true, downloads: playableEpisode },
      { id: 'published', type: 'series', nameFa: 'منتشرشده', name: 'Published', publicationStatus: 'published', archiveComplete: false, downloads: playableEpisode },
      { id: 'empty-published', type: 'series', nameFa: 'بدون لینک', name: 'Empty', publicationStatus: 'published', archiveComplete: false, visibilityLocked: true, downloads: [] },
      { id: 'movie', type: 'movie', nameFa: 'فیلم', name: 'Movie' },
    ],
  };
  const artifacts = buildClientCatalogArtifacts(catalog);
  assert.deepEqual(artifacts.index.items.map((item) => item.id), ['locked', 'published']);
  assert.equal(catalog.items.length, 5, 'server-side catalog records are never deleted by client filtering');
});

test('client movie summary carries lightweight actionable media with language badges', () => {
  const item = {
    id: 'movie-language', type: 'movie', nameFa: 'نمونه', name: 'Sample',
    downloads: [
      { id: 'dub', title: 'دوبله فارسی', files: [{ id: 'd', label: 'کیفیت 720 دوبله', url: 'https://cdn.test/d.mp4' }] },
      { id: 'sub', title: 'زیرنویس فارسی', files: [{ id: 's', label: '1080 subtitle', url: 'https://cdn.test/s.mp4' }] },
    ],
  };
  const { summary } = clientSummaryForItem(item);
  assert.deepEqual(summary.availableLanguages, ['dubbed', 'subtitled']);
  assert.ok(Array.isArray(summary.downloads) && summary.downloads.length === 2);
  assert.equal(summary.downloads.flatMap((section) => section.files || []).length, 2);
});

test('client summary recognizes language from lightweight file metadata and carries collection identity', () => {
  const item = {
    id: 'collection-language', type: 'movie', nameFa: 'نمونه کالکشن', name: 'Collection Sample',
    collectionId: 'collection-1', collectionNameFa: 'مجموعه نمونه', collectionName: 'Sample Collection', collectionOrder: 2,
    downloads: [{ id: 'dub', files: [{ id: 'd', url: 'https://cdn.test/d.mp4', language: 'dubbed' }] }],
  };
  const { summary } = clientSummaryForItem(item);
  assert.equal(summary.collectionId, 'collection-1');
  assert.equal(summary.collectionOrder, 2);
  assert.deepEqual(summary.availableLanguages, ['dubbed']);
  const { bootstrap } = buildClientCatalogArtifacts({ version: 'test', updatedAt: 'now', items: [item] });
  assert.equal(bootstrap.items[0].collectionNameFa, 'مجموعه نمونه');
  assert.equal(bootstrap.items[0].collectionName, 'Sample Collection');
});

test('a previously hidden series is sorted by first actual publication, not its old discovery', () => {
  const media = [{ id: 's1e1', seasonNumber: 1, episodeNumber: 1, sourceUpdatedAt: '2025-01-01T00:00:00.000Z', files: [{ mode: 'download', url: 'https://cdn.test/e1.mp4', language: 'subtitled' }] }];
  const oldArchive = {
    id: 'old-archive', type: 'series', nameFa: 'آرشیو قدیمی', name: 'Old Archive',
    firstSeenAt: '2026-06-01T00:00:00.000Z', publishedAt: '2026-08-21T00:00:00.000Z',
    publicationStatus: 'published', archiveComplete: true, episodeCount: 1,
    latestEpisode: { episodeNumber: 1 }, downloads: media,
  };
  const newDiscovery = {
    id: 'new-discovery', type: 'series', nameFa: 'سریال تازه', name: 'New Discovery',
    firstSeenAt: '2026-08-20T00:00:00.000Z', publicationStatus: 'published',
    archiveComplete: true, episodeCount: 1, latestEpisode: { episodeNumber: 1 }, downloads: media,
  };
  const artifacts = buildClientCatalogArtifacts({ version: 'test', updatedAt: 'now', items: [oldArchive, newDiscovery] });
  assert.deepEqual(artifacts.index.items.map((item) => item.id), ['old-archive', 'new-discovery']);
  assert.equal(artifacts.bootstrap.items[0].firstSeenAt, oldArchive.publishedAt);
  assert.equal(oldArchive.firstSeenAt, '2026-06-01T00:00:00.000Z', 'the original crawler record is not rewritten');
});

test('movies without usable media stay server-side for repair but are hidden from the client index', () => {
  const catalog = {
    version: '1', updatedAt: 'now', items: [
      { id: 'bad', type: 'movie', nameFa: 'بدون رسانه', name: 'Bad', downloads: [{ id: 'x', files: [{ url: 'https://example.test/pay' }] }] },
    ],
  };
  const artifacts = buildClientCatalogArtifacts(catalog);
  assert.equal(artifacts.index.items.length, 0);
  assert.equal(catalog.items.length, 1);
});

test('client summary recognizes Persian dubbing variants that used to be missed', () => {
  const item = {
    id: 'dub-variant', type: 'movie', nameFa: 'نمونه', name: 'Sample',
    downloads: [{ id: 'd', title: 'صوت فارسی', files: [{ id: 'f', url: 'https://cdn.test/f.mp4' }] }],
  };
  const { summary } = clientSummaryForItem(item);
  assert.deepEqual(summary.availableLanguages, ['dubbed']);
});

test('client index accepts MKV direct downloads but rejects purchase-only links', () => {
  const catalog = {
    version: '1', updatedAt: 'now', items: [
      { id: 'mkv', type: 'movie', nameFa: 'ام‌کی‌وی', name: 'MKV', downloads: [{ id: 'd', files: [{ id: 'f', mode: 'download', url: 'https://cdn.test/file.mkv', language: 'subtitled' }] }] },
      { id: 'purchase', type: 'movie', nameFa: 'خرید', name: 'Purchase', downloads: [{ id: 'p', files: [{ id: 'p1', mode: 'download', url: 'https://example.test/buy' }] }] },
    ],
  };
  const artifacts = buildClientCatalogArtifacts(catalog);
  assert.deepEqual(artifacts.index.items.map((item) => item.id), ['mkv']);
});

test('series summary and bootstrap keep every actionable episode', () => {
  const downloads = Array.from({ length: 5 }, (_, index) => ({
    id: `e${index + 1}`, seasonNumber: 1, episodeNumber: index + 1,
    files: [
      { id: `d${index}`, mode: 'download', url: `https://cdn.test/e${index}.mkv`, language: 'subtitled' },
      { id: `p${index}`, mode: 'play', url: `https://cdn.test/e${index}.m3u8`, language: 'subtitled' },
      { id: `x${index}`, mode: 'download', url: `https://cdn.test/e${index}-extra.mp4`, language: 'subtitled' },
    ],
  }));
  const item = {
    id: 'series-preview', type: 'series', nameFa: 'پیش‌نمایش', name: 'Preview',
    publicationStatus: 'published', latestEpisode: { episodeNumber: 5 }, episodeCount: 5,
    downloads,
  };
  const { summary } = clientSummaryForItem(item);
  assert.equal(summary.downloads.length, 5);
  assert.ok(summary.downloads.every((section) => section.files.length <= 2));
  const artifacts = buildClientCatalogArtifacts({ version: '1', updatedAt: 'now', items: [item] });
  assert.deepEqual(artifacts.bootstrap.items[0].downloads.map(section => section.episodeNumber), [1, 2, 3, 4, 5]);
  assert.ok(artifacts.bootstrap.items[0].downloads.every(section => section.files.length <= 2));
});

test('missing ir flag never makes a foreign title Iranian and unproven-language media stays out of the app', () => {
  const item = {
    id: 'foreign-neutral', type: 'movie', nameFa: 'خارجی', name: 'Foreign',
    countryCodes: ['US'], downloads: [{ id: 'd', files: [{ id: 'f', mode: 'download', url: 'https://cdn.test/f.mp4' }] }],
  };
  const artifacts = buildClientCatalogArtifacts({ version: '1', updatedAt: 'now', items: [item] });
  assert.equal(artifacts.index.items.length, 0);
});

test('a real dubbed foreign download survives and is labelled dubbed', () => {
  const item = {
    id: 'foreign-dubbed', type: 'movie', nameFa: 'دوبله', name: 'Dubbed', countryCodes: ['US'],
    downloads: [{ id: 'd', title: 'دوبله فارسی', files: [{ id: 'f', mode: 'download', url: 'https://cdn.test/f.mp4' }] }],
  };
  const artifacts = buildClientCatalogArtifacts({ version: '1', updatedAt: 'now', items: [item] });
  assert.equal(artifacts.index.items[0].availableLanguages[0], 'dubbed');
});

test('same URL with contradictory Persian-language claims survives once as neutral media', () => {
  const item = {
    id: 'conflict', type: 'movie', nameFa: 'تعارض', name: 'Conflict', countryCodes: ['US'],
    downloads: [
      { id: 'd', title: 'دوبله فارسی', files: [{ id: 'f1', mode: 'download', url: 'https://cdn.test/shared.mp4' }] },
      { id: 's', title: 'زیرنویس فارسی', files: [{ id: 'f2', mode: 'download', url: 'https://cdn.test/shared.mp4' }] },
    ],
  };
  const artifacts = buildClientCatalogArtifacts({ version: '1', updatedAt: 'now', items: [item] });
  assert.equal(artifacts.index.items.length, 1);
  assert.deepEqual(artifacts.index.items[0].availableLanguages, []);
  const detail = JSON.parse(artifacts.detailFiles[0].serialized);
  const files = detail.downloads.flatMap((section) => section.files || []);
  assert.equal(files.filter((file) => file.url === 'https://cdn.test/shared.mp4').length, 1);
});

test('native Iranian media remains visible without a redundant language badge', () => {
  const item = {
    id: 'iranian-native', type: 'movie', ir: true, nameFa: 'ایرانی', name: 'Iranian',
    downloads: [{ id: 'native', files: [{ id: 'f', mode: 'download', url: 'https://cdn.test/ir.mp4' }] }],
  };
  const artifacts = buildClientCatalogArtifacts({ version: '1', updatedAt: 'now', items: [item] });
  assert.equal(artifacts.index.items.length, 1);
  assert.deepEqual(artifacts.index.items[0].availableLanguages, []);
});

test('Iranian titles and episode rows with no ordinary playable link never enter public catalog', () => {
  const valid = { mode: 'download', url: 'https://cdn.upera.tv/live.mp4' };
  const invalid = [{ mode: 'purchase', url: 'https://cdn.upera.tv/paid.mp4' }, { mode: 'download', url:'https://upera.shop/paid.mp4' }, { mode:'operator-play', url:'https://cdn.upera.tv/operator.mp4' }, { mode:'play', url:'' }];
  const item = (id, files) => ({ id, ir:true, type:'series', nameFa:id, publicationStatus:'published', downloads:[{episodeNumber:1,files}] });
  const result = buildClientCatalogArtifacts({items:[item('empty',invalid),item('partial',[...invalid,valid]) ]});
  assert.deepEqual(result.index.items.map(i => i.id), ['partial']);
  assert.deepEqual(result.index.items[0].downloads[0].files.map(f=>f.url),[valid.url]);
  assert.deepEqual(JSON.parse(result.detailFiles[0].serialized).downloads[0].files.map(f=>f.url),[valid.url]);
});

test('a newly added old movie precedes an older catalog movie even when the latter has fresh metadata', () => {
  const media = [{ files: [{ mode: 'download', url: 'https://cdn.test/movie.mp4', language: 'subtitled' }] }];
  const a = { id: 'a', type: 'movie', name: 'Old production', nameFa: 'فیلم قدیمی', year: 2010, firstSeenAt: '2026-12-24T00:00:00Z', downloads: media };
  const b = { id: 'b', type: 'movie', name: 'Recent production', nameFa: 'فیلم جدید', year: 2026, firstSeenAt: '2026-12-20T00:00:00Z', sourceCreatedAt: '2026-12-25T00:00:00Z', updatedAt: '2026-12-25T00:00:00Z', downloads: media };
  const { bootstrap } = buildClientCatalogArtifacts({ items: [b, a], updatedAt: 'now' });
  assert.deepEqual(bootstrap.items.map(i => i.id), ['a','b']);
});

test('startup budget preserves every title, episode and action and never mutates the full archive', () => {
  const source = {items:[{id:'one',type:'series',ir:true,publicationStatus:'published',nameFa:'نمایش',
    overview:'الف'.repeat(200),categoryKeys:['iranian-series'], downloads:Array.from({length:25},(_,i)=>({
      seasonNumber:1, episodeNumber:i+1, artwork:'https://test.local/art/'+i+'.jpg',
      files:[{url:'https://cdn.test/'+i+'.mp4',size:'14 MB',mode:'download'}],
    }))}]};
  const {bootstrap,index,detailFiles} = buildClientCatalogArtifacts(source);
  const original = JSON.stringify(index);
  const before = JSON.stringify(bootstrap);
  const raw = serializeStartupCatalog(bootstrap,1);
  assert.ok(raw.length < before.length);
  const got = JSON.parse(raw).items[0];
  assert.equal(got.downloads.length,25);
  assert.deepEqual(got.downloads.map(g=>g.files), JSON.parse(before).items[0].downloads.map(g=>g.files));
  assert.equal(got.detailPath,index.items[0].detailPath);
  assert.equal(JSON.stringify(index),original);
  assert.equal(JSON.parse(detailFiles[0].serialized).downloads[0].artwork,source.items[0].downloads[0].artwork);
});
