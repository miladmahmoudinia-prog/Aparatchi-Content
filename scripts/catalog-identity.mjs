// Treat provider rows as editions of the same work only with corroborated identity.
// Persian translations alone are not unique, and a one-year tolerance can
// collapse different films with the same title (e.g. Prey 2021 and Prey 2022).
const clean = value => String(value ?? '').trim();
const normalized = value => clean(value).normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
const imdb = item => clean(item?.imdb || item?.imdbId || item?.imdb_id).match(/tt\d{6,12}/i)?.[0]?.toLowerCase() || '';
const year = item => Number(item?.year) || 0;
const sourceId = item => clean(item?.id || item?.t_id).replace(/--operator$/, '');
const aliasField = type => type === 'series' ? 'sourceSeriesAliases' : 'sourceMovieAliases';
const knownIds = item => [sourceId(item), clean(item?.sourceContentId), ...(Array.isArray(item?.[aliasField(item?.type)]) ? item[aliasField(item.type)] : [])].map(clean).filter(Boolean);
const contradicts = (a, b) => Boolean(imdb(a) && imdb(b) && imdb(a) !== imdb(b));

export function sameCatalogIdentity(a, b, normalize = normalized) {
  if (!a || !b || a.type !== b.type || !['movie', 'series'].includes(a.type)) return false;
  const aId = sourceId(a), bId = sourceId(b);
  if (aId && aId === bId) return true;
  if (contradicts(a, b)) return false;
  if (imdb(a) && imdb(a) === imdb(b)) return true;
  if (aId && bId && knownIds(a).some(id => knownIds(b).includes(id))) return true;
  if (!year(a) || year(a) !== year(b)) return false;
  const aTitle = normalize(a.name), bTitle = normalize(b.name);
  // Even the exact Persian name/year is not proof when English titles differ.
  if (aTitle && bTitle) return aTitle === bTitle;
  // With incomplete title metadata, don't merge two distinct provider IDs.
  if (aId && bId) return false;
  const aPersian = normalize(a.nameFa || a.name_fa), bPersian = normalize(b.nameFa || b.name_fa);
  return Boolean(aPersian && aPersian === bPersian);
}

export function sourceTitleAliases(current, incoming, normalize = normalized) {
  if (!sameCatalogIdentity(current, incoming, normalize)) return {};
  const field = aliasField(current.type);
  const ids = [...new Set([...knownIds(current), ...knownIds(incoming)])];
  return ids.length > 1 ? { [field]: ids } : {};
}
