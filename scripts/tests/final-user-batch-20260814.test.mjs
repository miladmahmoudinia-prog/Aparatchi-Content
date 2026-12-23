import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClientCatalogArtifacts } from '../client-catalog.mjs';

const base = (extra = {}) => ({
  id: 'x', type: 'movie', ir: false, nameFa: 'آزمون', name: 'Test', year: 2026,
  poster: 'https://img.test/a.jpg', backdrop: 'https://img.test/b.jpg',
  overview: 'test', genres: ['درام'], ...extra,
});

test('client languages come from actual links, never stale badges', () => {
  const item = base({ availableLanguages: ['dubbed','subtitled'], downloads: [{ id: 's', title: 'زیرنویس فارسی', files: [
    { id: 'f', mode: 'download', url: 'https://cdn.test/sub.mp4', language: 'subtitled' },
  ]}] });
  const { index } = buildClientCatalogArtifacts({ items: [item] });
  assert.deepEqual(index.items[0].availableLanguages, ['subtitled']);
});

test('one contradictory URL becomes one neutral playable choice', () => {
  const item = base({ downloads: [{ id: 's', files: [
    { id: 'd', mode: 'play', url: 'https://cdn.test/same.mp4', language: 'dubbed' },
    { id: 'u', mode: 'play', url: 'https://cdn.test/same.mp4', language: 'subtitled' },
  ]}] });
  const { index, detailFiles } = buildClientCatalogArtifacts({ items: [item] });
  assert.equal(index.items.length, 1);
  assert.deepEqual(index.items[0].availableLanguages, []);
  const detail = JSON.parse(detailFiles[0].serialized);
  const files = detail.downloads.flatMap((section) => section.files || []);
  assert.equal(files.filter((file) => file.url === 'https://cdn.test/same.mp4').length, 1);
});

test('foreign unlabeled original media stays out until Persian language is proven', () => {
  const item = base({ downloads: [{ id: 's', files: [
    { id: 'f', mode: 'download', url: 'https://cdn.test/original.mp4' },
  ]}] });
  const { index, detailFiles } = buildClientCatalogArtifacts({ items: [item] });
  assert.equal(index.items.length, 0);
  assert.equal(detailFiles.length, 0);
});

test('unverified operator-only records are hidden', () => {
  const item = base({ operatorOnly: true, categoryKeys: ['mobile-operator'], downloads: [{ id: 'o', files: [
    { id: 'p', mode: 'operator-play', operatorOnly: true, panelVerified: false, trafficOo: 1, url: 'https://video.upera.tv/x' },
  ]}] });
  const { index } = buildClientCatalogArtifacts({ items: [item] });
  assert.equal(index.items.length, 0);
});

test('identified operator-only records are retired together with their badge category', () => {
  const item = base({ operatorOnly: true, tmdbId: 12345, categoryKeys: ['mobile-operator'], downloads: [{ id: 'o', files: [
    { id: 'p', mode: 'operator-play', operatorOnly: true, panelVerified: true, trafficOo: 1, url: 'https://video.upera.tv/x' },
  ]}] });
  const { index } = buildClientCatalogArtifacts({ items: [item] });
  assert.equal(index.items.length, 0);
});


test('retired operator mode cannot be admitted based on a URL', () => {
  const ordinary = { id: 'plain', mode: 'download', language: 'subtitled', url: 'https://cdn.test/plain.mp4' };
  const retired = [
    { id: 'operator1', mode: 'operator-play', language: 'dubbed', url: 'https://cdn.test/operator.mp4' },
    { id: 'operator2', mode: 'download', language: 'dubbed', operatorOnly: true, url: 'https://cdn.test/operator2.mp4' },
    { id: 'operator3', mode: 'play', trafficOo: 1, language: 'dubbed', url: 'https://cdn.test/operator3.m3u8' },
  ];
  const entries = [
    base({id: 'retired-only', downloads: [{id:'s', files:retired}]}),
    base({id: 'ordinary-and-retired', downloads: [{id:'s', files:[ordinary,...retired]}]}),
  ];
  const { index, bootstrap, detailFiles } = buildClientCatalogArtifacts({items:entries});
  for (const payload of [index, bootstrap]) {
    assert.deepEqual(payload.items.map(i => i.id), ['ordinary-and-retired']);
    assert.deepEqual(payload.items[0].downloads.flatMap(g => g.files).map(f=>f.url), [ordinary.url]);
  }
  assert.equal(detailFiles.length, 1);
  assert.deepEqual(JSON.parse(detailFiles[0].serialized).downloads.flatMap(g=>g.files).map(f=>f.url), [ordinary.url]);
});
