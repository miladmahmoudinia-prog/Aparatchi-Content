import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

// Test the actual production lane functions without credentials or network.
const source = fs.readFileSync(new URL('./sync-upera.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function syncMovieArchive(');
const end = source.indexOf('async function syncSeriesArchive()', start);
assert.ok(start >= 0 && end > start);
const code = source.slice(start, end);

function setup(overrides = {}) {
  const calls = [];
  const ctx = {
    state: { moviePage: 1, movieOffset: 0, seriesPage: 1, seriesOffset: 0 },
    stats: new Proxy({}, { get: (o, k) => o[k] ?? 0 }),
    items: [],
    effectiveSyncMode: 'ARCHIVE',
    affiliateBudgetExhausted: false,
    affiliateScopeLimitReached: () => false,
    runTimeBudgetReached: () => false,
    isRunTimeBudgetError: () => false,
    moviePagesPerRun: 1,
    seriesPagesPerRun: 1,
    seriesTitlesPerRun: 100,
    archiveDiscoveryEpisodeLimit: 10,
    archiveCompletionEpisodeLimit: 24,
    archiveCompletionTitleLimit: 60,
    positiveInt: (n, fallback) => n > 0 ? n : fallback,
    nonNegativeInt: (n, fallback) => n >= 0 ? n : fallback,
    nextPage: (now, last) => now >= last ? 1 : now + 1,
    inferIranian: item => Boolean(item.ir),
    findExistingItem: candidate => ctx.items.find(item => item.id === candidate.id),
    movieHasUsableMedia: item => Boolean(item.playable),
    episodeGroupHasUsableMedia: group => Boolean(group.playable),
    catalogVariant: item => item.variant || 'standard',
    baseCatalogId: item => item.id,
    seriesArchiveDeficit: item => ({ total: item.deficit || 0 }),
    hasSeriesArchiveMetadata: item => item.archiveComplete !== undefined,
    blockedSeriesRetryDue: item => Boolean(item.retryDue),
    archiveItemYear: item => item.year || 9999,
    rememberError: (...args) => calls.push(['error', args[0]]),
    fetchSeriesPage: async () => ({ items: [], lastPage: 4 }),
    fetchMoviePage: async () => ({ items: [], lastPage: 4 }),
    processSeries: async (candidate, source, options) => {
      calls.push([candidate.id, options]);
      return { added: true, addedEpisodes: 2, archiveComplete: false };
    },
    processMovie: async candidate => { calls.push([candidate.id]); return { added: true }; },
    ...overrides,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, calls };
}

test('discovery passes incomplete titles, skips known ones and saves page progress', async () => {
  let pageFetches = 0;
  const { ctx, calls } = setup({
    items: [{ id: 'existing', type: 'series', downloads: [{ playable: true }] }],
    fetchSeriesPage: async () => {
      pageFetches++;
      return { items: [{ id: 'partial' }, { id: 'existing' }, { id: 'next' }], lastPage: 4 };
    },
  });
  await ctx.syncArchiveSeriesDiscovery(Infinity);
  assert.deepEqual(calls.map(x => x[0]), ['partial', 'next']);
  assert.equal(pageFetches, 1);
  assert.equal(ctx.state.seriesPage, 2);
  assert.equal(ctx.state.seriesOffset, 0);
  assert.equal(ctx.stats.archiveSeriesDiscoveryPartial, 2);
  assert.equal(ctx.stats.archiveSeriesKnownSkipped, 1);
  assert.equal(calls[0][1].onlyMissing, true);
});

test('budget interruption preserves the discovery cursor', async () => {
  const { ctx } = setup({
    fetchSeriesPage: async () => ({ items: [{ id: 'first' }, { id: 'second' }], lastPage: 4 }),
    processSeries: async candidate => candidate.id === 'second' ? { retryLater: true } : { added: true },
  });
  await ctx.syncArchiveSeriesDiscovery(Infinity);
  assert.equal(ctx.state.seriesPage, 1);
  assert.equal(ctx.state.seriesOffset, 1);
});

test('completion rotates oldest attempts, skips blocked and operator siblings, counts true completion', async () => {
  const seen = [];
  const series = id => ({ id, type: 'series', deficit: 2, archiveComplete: false, publicationStatus: 'building-archive' });
  const { ctx } = setup({
    state: { archiveCompletionCheckedAt: { recent: '2026-12-17T00:00:00Z' } },
    items: [series('recent'), { ...series('iranian'), ir: true }, series('other'),
      { ...series('blocked'), archiveAuditStatus: 'blocked' },
      { ...series('variant'), variant: 'operator' },
      { ...series('complete'), archiveComplete: true, deficit: 0, publicationStatus: 'published' }],
    processSeries: async (candidate, _, options) => {
      seen.push(candidate.id);
      assert.equal(options.onlyMissing, true);
      return { addedEpisodes: 2, archiveComplete: candidate.id === 'iranian', newlyPublished: candidate.id === 'iranian' };
    },
  });
  await ctx.syncArchiveCompletionLane();
  assert.deepEqual(seen, ['iranian', 'other', 'recent']);
  assert.equal(ctx.stats.archiveCompletionEpisodesAdded, 6);
  assert.equal(ctx.stats.archiveCompletionFinished, 1);
  assert.equal(ctx.stats.archiveCompletionNewlyPublished, 1);
  assert.ok(ctx.state.archiveCompletionCheckedAt.iranian);
});

test('movie sweep skips existing playable titles and scans the remaining titles', async () => {
  const { ctx, calls } = setup({
    items: [{ id: 'known', type: 'movie', playable: true }],
    fetchMoviePage: async () => ({ items: [{ id: 'known' }, { id: 'new' }], lastPage: 4 }),
  });
  await ctx.syncMovieArchive(Infinity);
  assert.deepEqual(calls.map(x => x[0]), ['new']);
  assert.equal(ctx.stats.archiveMovieKnownSkipped, 1);
  assert.equal(ctx.state.moviePage, 2);
});

test('expired discovery phase leaves cursor untouched', async () => {
  const { ctx, calls } = setup({
    fetchSeriesPage: async () => { throw Error('should not fetch'); },
  });
  await ctx.syncArchiveSeriesDiscovery(0);
  assert.equal(ctx.state.seriesPage, 1);
  assert.equal(calls.length, 0);
});
