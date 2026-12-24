import test from 'node:test';
import assert from 'node:assert/strict';
import { sameCatalogIdentity, sourceTitleAliases } from '../catalog-identity.mjs';

test('same Persian title or similar release years do not merge distinct movies', () => {
  const prey = { id: 'prey-2021', type: 'movie', name: 'Prey', nameFa: 'طعمه', year: 2021 };
  assert.equal(sameCatalogIdentity(prey, { ...prey, id: 'prey-2022', year: 2022 }), false);
  const christmas = { id: 'christmas', type: 'movie', name: 'A Loud House Christmas', nameFa: 'خانه پر سر و صدا', year: 2021 };
  assert.equal(sameCatalogIdentity(christmas, { ...christmas, id: 'loud-house-movie', name: 'The Loud House Movie' }), false);
});

test('same work may have multiple provider IDs; explicit conflicting IMDb IDs prohibit inference', () => {
  const a = { id: 'a', type: 'movie', name: 'Same Film', year: 2022 };
  const b = { ...a, id: 'b' };
  assert.equal(sameCatalogIdentity(a,b), true);
  assert.deepEqual(sourceTitleAliases(a,b), { sourceMovieAliases: ['a','b'] });
  assert.equal(sameCatalogIdentity({ ...a, imdb: 'tt1234567' }, { ...b, imdb: 'tt7654321' }), false);
  assert.equal(sameCatalogIdentity(a, { ...b, type: 'series' }), false);
});

test('recorded series aliases keep the original first-seen identity on rediscovery', () => {
  const a = { id: 'canonical-series', type: 'series', name: 'Phantom Pups', year: 2022 };
  const b = { ...a, id: 'alternate-series' };
  const merged = { ...a, ...sourceTitleAliases(a,b) };
  assert.deepEqual(merged.sourceSeriesAliases, ['canonical-series','alternate-series']);
  assert.equal(sameCatalogIdentity(merged, { id: b.id, type: 'series' }), true);
});

test('unverified incomplete records do not merge solely by localized title', () => {
  const a = { id: 'a', type: 'movie', nameFa: 'نمونه', year: 2022 };
  assert.equal(sameCatalogIdentity(a, { ...a, id: 'b' }), false);
});
