import { createHash } from 'node:crypto';

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const yearFor = item => { const n = Number.parseInt(String(item?.year ?? ''), 10); return n > 0 ? n : 0; };
const normalizeTitle = value => clean(value).toLowerCase().normalize('NFKD')
  .replace(/[\u064B-\u065F\u0670]/g, '').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const imdbFor = item => clean(item?.imdb || item?.imdbId || item?.imdb_id).match(/tt\d{6,12}/i)?.[0].toLowerCase() || '';
const typeFor = item => item?.type === 'series' ? 'tv' : 'movie';

// Exactly the signature used by the already validated TMDB cache.
export function animationCacheSignature(item) {
  return ['tmdb-v8-poster-people-names', clean(item.id || item.slug), item.type === 'series' ? 'series' : 'movie',
    imdbFor(item), normalizeTitle(item.name || item.nameFa), yearFor(item)].join('|');
}
function identity(item) {
  const baseId = clean(item?.sourceContentId || item?.id || item?.slug).replace(/--operator$/, '');
  // Operator siblings may carry the same verified evidence, but unrelated
  // titles/remakes may not inherit a stale verdict.
  return createHash('sha256').update(JSON.stringify([baseId, typeFor(item), imdbFor(item), normalizeTitle(item?.name || item?.nameFa), yearFor(item)])).digest('hex').slice(0, 24);
}
export function animationEvidenceFromTmdb(item, metadata, tmdb) {
  if (!tmdb || Number(tmdb.id) <= 0 || tmdb.mediaType !== typeFor(item) ||
      Number(metadata?.validationVersion || 0) < 7 || typeof metadata?.isAnimation !== 'boolean') return null;
  return { source: 'tmdb', id: Number(tmdb.id), mediaType: tmdb.mediaType, identity: identity(item),
    animated: metadata.isAnimation, anime: metadata.isAnimation && metadata.isAnime === true };
}
export function cachedAnimationEvidence(item, entry) {
  if (!entry || entry.signature !== animationCacheSignature(item)) return null;
  if (item.tmdb?.id && Number(item.tmdb.id) !== Number(entry.tmdb?.id)) return null;
  return animationEvidenceFromTmdb(item, entry.metadata, entry.tmdb);
}
export function verifiedAnimationEvidence(item) {
  const e = item?.animationEvidence;
  return e?.source === 'tmdb' && Number(e.id) > 0 && e.mediaType === typeFor(item) &&
    e.identity === identity(item) && typeof e.animated === 'boolean' &&
    (!item.tmdb?.id || Number(item.tmdb.id) === Number(e.id)) ? e : null;
}
export function isAnimationGenre(value) {
  return /^(?:انیمیشن|انیمه|پویانمایی|انیمیشن سینمایی|انیمیشن سریالی|انیمه سینمایی|انیمه سریالی|animation|anime|animated|cartoon|animated film|animated series)$/i.test(clean(value).replace(/\u200c/g, ' '));
}
const genreParts = value => clean(value).split(/\s*(?:[,،;|/&]|\s+و\s+|\s+and\s+)\s*/i).filter(Boolean);
export const hasAnimationGenre = value => genreParts(value).some(isAnimationGenre);
export const withoutAnimationGenres = values => (Array.isArray(values) ? values : []).flatMap(value =>
  hasAnimationGenre(value) ? genreParts(value).filter(part => !isAnimationGenre(part)) : [value]);
export function animationCandidate(item) {
  return Boolean(item?.animationClassificationPending || item?.isAnimation || item?.isAnime ||
    /^(?:animation|anime)-(?:movie|series)$/.test(clean(item?.contentKind)) ||
    [...(Array.isArray(item?.categoryKeys) ? item.categoryKeys : [])].some(k => /^(?:animation|anime)-(?:movies|series)$/.test(k)) ||
    [...(Array.isArray(item?.genres) ? item.genres : []), ...(Array.isArray(item?.sourceGenres) ? item.sourceGenres : [])].some(hasAnimationGenre));
}

// Neither a stale derived flag, the old shelf, nor a Japanese actor or
// language is independent evidence of animation. Allow a specific description
// of the *work itself* plus an explicit source animation genre while waiting
// for TMDB. Never use words like "anime" in a plot or manga adaptation alone.
export function animationIdentity(item) {
  const verified = verifiedAnimationEvidence(item);
  if (verified) return { animated: verified.animated, anime: verified.anime === true && verified.animated, pending: false, verified: true };
  const genres = [...(Array.isArray(item?.genres) ? item.genres : []), ...(Array.isArray(item?.sourceGenres) ? item.sourceGenres : [])];
  const tagged = genres.some(hasAnimationGenre);
  const title = clean(item?.nameFa || item?.name);
  const overview = clean(item?.overview);
  const explicitWorkDescription = /^(?:(?:فیلم|سریال|مجموعه)\s+(?:انیمیشن|انیمه|پویانمایی)|(?:انیمیشن|انیمه|پویانمایی)\s+(?:سینمایی|سریالی|ساخته|محصول)|(?:an? |the )?(?:animated|animation|anime)\s+(?:movie|film|series|television series))(?:\s|$|[.,،])/i.test(overview) ||
    /^(?:انیمیشن|انیمه|پویانمایی)\s+[^:]+[:：]/i.test(title) ||
    /^(?:این|یک)\s+(?:انیمیشن|انیمه|پویانمایی)(?:\s|$)/i.test(overview);
  const liveAction = /^(?:(?:این|یک)\s+)?(?:فیلم|سریال|مجموعه)\s+(?:لایو[‌ -]?اکشن|زنده)|^(?:an? |the )?live[- ]action\s+(?:film|movie|series)/i.test(overview);
  // Existing published animated works retain their previous shelf while a
  // verification is pending. A new source tag alone cannot create a shelf.
  const legacy = ['anime', 'animation'].includes(item?.animationLegacyShelf) ? item.animationLegacyShelf : '';
  const animated = !liveAction && (Boolean(legacy) || (tagged && explicitWorkDescription));
  const language = clean(item?.originalLanguage || item?.sourceOriginalLanguage).toLowerCase();
  const japanese = language === 'ja' || (Array.isArray(item?.countryCodes) && item.countryCodes.includes('JP'));
  return { animated, anime: animated && (legacy === 'anime' || japanese || /^(?:انیمه|anime)$/i.test(genres.find(g => /^(?:انیمه|anime)$/i.test(clean(g))) || '')), pending: Boolean(legacy) || (animationCandidate(item) && !animated), verified: false };
}
