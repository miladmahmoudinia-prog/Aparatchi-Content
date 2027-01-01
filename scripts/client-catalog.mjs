import { reconcileEditions } from './edition-policy.mjs';
import { packageStartup, writeParts } from './startup-transport.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { repairAnimationShelf, repairKoreanShelf } from './classification.mjs';

const SUMMARY_FIELDS = [
  'id', 'slug', 'type', 'ir', 'year', 'nameFa', 'name', 'imdb', 'imdbVotes',
  'countryCodes', 'countryLabels', 'countryNames', 'originalLanguage', 'originCountryCodes', 'sourceCountryCodes', 'sourceOriginalLanguage', 'regionalClassificationPending',
  'collectionId', 'collectionNameFa', 'collectionName', 'collectionOrder',
  'poster', 'posterFallback', 'backdrop', 'backdropFallback', 'overview', 'genres', 'rate',
  'access', 'operatorOnly', 'operatorAccess', 'supportedOperators', 'availableLanguages',
  'episodeCount', 'seasonCount', 'latestEpisode', 'airDays', 'airTime', 'nextEpisodeAirDate',
  'nextEpisodeSeasonNumber', 'nextEpisodeNumber', 'isAiring', 'publicationStatus', 'archiveComplete',
  'archivePendingEpisodeCount', 'sourceEpisodeCount', 'archiveAuditStatus',
  'archiveEpisodeDiscoveryComplete', 'updateLabel', 'meaningfulUpdatedAt',
  'categoryKeys', 'categoryLabels', 'contentKind', 'isAnimation', 'isAnime', 'animationClassificationPending', 'isTalkShow',
  'isDocumentary', 'isWildlife', 'mediaAuditStatus', 'publishedAt', 'firstSeenAt', 'createdAt', 'updatedAt', 'sourceCreatedAt', 'sourceUpdatedAt',
  'tmdbValidationVersion',
];

const stableJson = (value) => JSON.stringify(value, null, 2);
const digest = (value, length = 16) =>
  createHash('sha256').update(value).digest('hex').slice(0, length);
const catalogItemKey = (item) => `${String(item?.type || 'item')}:${String(item?.id || '')}`;

const truncateOverview = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > 360 ? `${text.slice(0, 357).trimEnd()}…` : text;
};

const compactPersonReferences = (people) => {
  const result = [];
  const aliasesFor = (person) => [person?.name, person?.nameFa]
    .map((value) => String(value || '').toLowerCase().normalize('NFKC').replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim())
    .filter(Boolean);
  for (const person of Array.isArray(people) ? people : []) {
    if (!person || !['actor', 'director'].includes(String(person.role || ''))) continue;
    const id = typeof person.id === 'string' ? person.id.trim() : '';
    const tmdbId = Number(person.tmdbId || 0);
    const nameFa = typeof person.nameFa === 'string' ? person.nameFa.trim() : '';
    const name = typeof person.name === 'string' ? person.name.trim() : '';
    if (!id && !(tmdbId > 0) && !nameFa && !name) continue;

    const aliases = aliasesFor({ name, nameFa });
    const existingIndex = result.findIndex((candidate) =>
      (tmdbId > 0 && Number(candidate.tmdbId || 0) === tmdbId) ||
      aliases.some((alias) => aliasesFor(candidate).includes(alias)),
    );
    const compact = {
      ...(id ? { id } : {}),
      ...(nameFa ? { nameFa } : {}),
      ...(name ? { name } : {}),
      role: person.role,
      ...(person.roleLabel ? { roleLabel: person.roleLabel } : {}),
      ...(person.character ? { character: person.character } : {}),
      ...(person.image ? { image: person.image } : {}),
      ...(Number.isFinite(Number(person.order)) ? { order: Number(person.order) } : {}),
      ...(tmdbId > 0 ? { tmdbId } : {}),
    };
    if (existingIndex < 0) {
      result.push(compact);
      continue;
    }
    const current = result[existingIndex];
    const rolesDiffer = current.role !== compact.role;
    result[existingIndex] = {
      ...current,
      ...compact,
      id: compact.id || current.id,
      name: compact.name || current.name,
      nameFa: compact.nameFa || current.nameFa,
      image: compact.image || current.image,
      tmdbId: compact.tmdbId || current.tmdbId,
      character: compact.character || current.character,
      role: rolesDiffer && (current.role === 'director' || compact.role === 'director') ? 'director' : compact.role,
      roleLabel: rolesDiffer ? 'کارگردان و بازیگر' : compact.roleLabel || current.roleLabel,
      order: Math.min(Number(current.order || 0), Number(compact.order || 0)),
    };
  }
  return result;
};

const normalizePersonWorkKey = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim();

const peopleWorkKeysForPerson = (person) => {
  const keys = [];
  const tmdbId = Number(person?.tmdbId || 0);
  if (tmdbId > 0) keys.push('tmdb:' + tmdbId);
  for (const value of [person?.name, person?.nameFa]) {
    const normalized = normalizePersonWorkKey(value);
    if (normalized) keys.push('name:' + normalized);
  }
  return [...new Set(keys)];
};


const clientLanguageFromText = (value) => {
  const text = String(value || '');
  if (/دوبله|دو\s*زبانه|دوزبانه|صوت\s*فارسی|صدای\s*فارسی|persian\s*(?:dub|audio|voice)|farsi\s*(?:dub|audio|voice)|dubbed|\bdub\b/i.test(text)) return 'dubbed';
  if (/زیر\s*نویس|زير\s*نويس|هارد\s*ساب|سافت\s*ساب|persian\s*sub|farsi\s*sub|subtitle|subbed|\bsub\b/i.test(text)) return 'subtitled';
  return '';
};

const clientFileLanguage = (file, section) => {
  if (file?.language === 'dubbed' || file?.language === 'subtitled') return file.language;
  return clientLanguageFromText([section?.title, section?.badge, section?.language, file?.label].filter(Boolean).join(' '));
};

// The operator product has been retired. Exclude its legacy portal actions
// (including old public-panel aliases) rather than expose the carrier gate.
// Independent normal direct play/download files remain untouched.
const retiredOperatorFile = file => Boolean(file) && (
  String(file.mode || '').toLowerCase().startsWith('operator-') ||
  file.operatorOnly === true || Number(file.trafficOo) === 1
);

const clientSeriesFileIsUsable = (file) => {
  const url = typeof file?.url === 'string' ? file.url.trim() : '';
  if (!/^https?:\/\//i.test(url)) return false;
  const mode = String(file?.mode || 'download').toLowerCase();
  if (retiredOperatorFile(file) || !['download', 'play'].includes(mode)) return false;
  try {
    const parsed = new URL(url);
    if (/(^|\.)upera\.shop$/i.test(parsed.hostname) || /\/(?:purchase|checkout|buy)(?:\/|$)/i.test(parsed.pathname)) return false;
  } catch { return false; }
  if (mode === 'play') return /\.(?:m3u8|mp4)(?:$|[?#])/i.test(url);
  return /\.(?:mp4|m4v|mov|webm|mkv)(?:$|[?#])/i.test(url);
};

const deriveClientSeriesMediaTruth = (downloads) => {
  const episodes = new Map();
  for (const section of Array.isArray(downloads) ? downloads : []) {
    const seasonNumber = Math.max(1, Number(section?.seasonNumber || 1));
    const episodeNumber = Number(section?.episodeNumber || 0);
    if (!(episodeNumber > 0)) continue;
    if (!(Array.isArray(section?.files) && section.files.some(clientSeriesFileIsUsable))) continue;
    const key = `${seasonNumber}:${episodeNumber}`;
    const current = episodes.get(key);
    if (!current || (section.files || []).length > (current.files || []).length) episodes.set(key, section);
  }
  const ordered = [...episodes.values()].sort((a, b) =>
    Number(a.seasonNumber || 1) - Number(b.seasonNumber || 1) ||
    Number(a.episodeNumber || 0) - Number(b.episodeNumber || 0)
  );
  const latest = ordered.at(-1);
  return {
    episodeCount: ordered.length,
    seasonCount: new Set(ordered.map((section) => Number(section.seasonNumber || 1))).size,
    latestEpisode: latest ? {
      id: String(latest.sourceEpisodeId || latest.id || `s${latest.seasonNumber || 1}e${latest.episodeNumber || 0}`),
      seasonNumber: Math.max(1, Number(latest.seasonNumber || 1)),
      episodeNumber: Number(latest.episodeNumber || 0),
      ...(latest.title ? { title: latest.title } : {}),
    } : null,
  };
};

const sanitizeClientMediaItem = (item) => {
  if (!item || !['movie', 'series'].includes(item.type)) return item;
  const iranian = item.ir === true || (Array.isArray(item.countryCodes) && item.countryCodes.includes('IR'));
  if (/--operator$/i.test(String(item.id || '')) || /^operator(?:-|$)/i.test(String(item.contentVariant || ''))) return null;
  const prepared = (Array.isArray(item.downloads) ? item.downloads : []).map((section) => ({
    ...section,
    files: (Array.isArray(section?.files) ? section.files : []).flatMap((file) => {
      if (!file || typeof file !== 'object') return [];
      if (!clientSeriesFileIsUsable(file)) return [];
      const language = clientFileLanguage(file, section);
      // Missing language metadata is not proof that a real Upera file is bad.
      // Preserve it neutrally; the mobile UI must not invent dubbed/subtitled
      // labels for these rows. Positively identified languages still win.
      return [{ ...file, ...(language ? { language } : {}) }];
    }),
  }));

  // For foreign episodic media, a generic HLS row can carry stale language
  // metadata even though every actual downloadable rendition of that exact
  // episode proves one different language. In that one-language case the HLS
  // stream follows the episode's concrete files. This prevents a fake second
  // playback option while preserving the real online stream.
  if (!iranian) {
    for (const section of prepared) {
      if (!Number(section?.episodeNumber || 0)) continue;
      const concreteLanguages = [...new Set((section.files || [])
        .filter((file) => file?.mode !== 'play')
        .map((file) => file?.language)
        .filter((value) => value === 'dubbed' || value === 'subtitled'))];
      if (concreteLanguages.length !== 1) continue;
      const concreteLanguage = concreteLanguages[0];
      section.files = (section.files || []).map((file) =>
        file?.mode === 'play' && file?.language !== concreteLanguage
          ? { ...file, language: concreteLanguage }
          : file
      );
    }
  }

  // Aparatchi exposes foreign media only when the source positively proves
  // Persian dubbing or Persian subtitles. Native Iranian titles keep their
  // ordinary Persian media without a redundant language badge.
  const preparedForClient = iranian
    ? prepared
    : prepared.map((section) => ({
        ...section,
        files: (section.files || []).filter((file) =>
          file?.language === 'dubbed' || file?.language === 'subtitled'
        ),
      }));

  const languagesByUrl = new Map();
  for (const section of preparedForClient) {
    for (const file of section.files || []) {
      if (file.language !== 'dubbed' && file.language !== 'subtitled') continue;
      const url = String(file.url || '').trim();
      if (!url) continue;
      const set = languagesByUrl.get(url) || new Set();
      set.add(file.language);
      languagesByUrl.set(url, set);
    }
  }
  const conflicts = new Set([...languagesByUrl.entries()]
    .filter(([, set]) => set.has('dubbed') && set.has('subtitled'))
    .map(([url]) => url));

  // A contradictory language label must not make a real Upera media URL vanish.
  // Keep one neutral representative for each conflicted URL instead of deleting
  // the playable/downloadable media altogether. The neutral row is deliberately
  // separated from dubbed/subtitled sections so the mobile client cannot infer a
  // false language from the old section title.
  const conflictRepresentativeByUrl = new Map();
  const conflictScore = (file) => {
    const mode = String(file?.mode || 'download');
    if (mode === 'download') return 3;
    if (mode === 'play') return 2;
    return 1;
  };
  for (const section of preparedForClient) {
    for (const file of section.files || []) {
      const url = String(file?.url || '').trim();
      if (!conflicts.has(url)) continue;
      const current = conflictRepresentativeByUrl.get(url);
      if (!current || conflictScore(file) > conflictScore(current)) conflictRepresentativeByUrl.set(url, file);
    }
  }
  const emittedConflictUrls = new Set();

  const downloads = preparedForClient.flatMap((section) => {
    const files = (section.files || []).filter((file) => !conflicts.has(String(file.url || '').trim()));
    const neutralFiles = [];
    for (const file of section.files || []) {
      const url = String(file?.url || '').trim();
      if (!conflicts.has(url) || emittedConflictUrls.has(url)) continue;
      if (conflictRepresentativeByUrl.get(url) !== file) continue;
      emittedConflictUrls.add(url);
      neutralFiles.push({ ...file, language: undefined });
    }

    const result = [];
    if (files.length) {
      const languages = [...new Set(files.map((file) => file.language).filter((value) => value === 'dubbed' || value === 'subtitled'))];
      if (languages.length === 1 && !Number(section?.episodeNumber || 0)) {
        const language = languages[0];
        result.push({
          ...section,
          title: language === 'dubbed' ? 'دوبله فارسی' : 'زیرنویس فارسی',
          badge: language === 'dubbed' ? 'دوبله' : 'زیرنویس',
          language,
          files,
        });
      } else {
        result.push({ ...section, files });
      }
    }

    if (neutralFiles.length) {
      result.push({
        ...section,
        id: `${String(section?.id || "media")}-neutral`,
        title: Number(section?.episodeNumber || 0) ? `قسمت ${Number(section.episodeNumber)}` : 'نسخه قابل پخش',
        badge: undefined,
        language: undefined,
        files: neutralFiles,
      });
    }
    return result;
  });

  const seriesMediaTruth = item.type === 'series' ? deriveClientSeriesMediaTruth(downloads) : null;

  const availableLanguages = [...new Set(downloads.flatMap((section) =>
    (section.files || []).map((file) => file.language)
      .filter((value) => value === 'dubbed' || value === 'subtitled')
  ))];
  // Foreign titles without proven Persian dub/sub are not part of the app catalog.
  if (!iranian && !availableLanguages.length && conflicts.size === 0) return null;
  const languageCategoryKeys = [...new Set([
    ...(Array.isArray(item.categoryKeys) ? item.categoryKeys : [])
      .map((key) => String(key || '').trim())
      .filter((key) => key && key !== 'dubbed' && key !== 'subtitled'),
    ...availableLanguages,
  ])];
  const languageCategoryLabels = [...new Set([
    ...(Array.isArray(item.categoryLabels) ? item.categoryLabels : [])
      .filter((label) => label !== 'دوبله فارسی' && label !== 'زیرنویس فارسی'),
    ...(availableLanguages.includes('dubbed') ? ['دوبله فارسی'] : []),
    ...(availableLanguages.includes('subtitled') ? ['زیرنویس فارسی'] : []),
  ])];
  const next = {
    ...item,
    downloads,
    availableLanguages,
    ...(seriesMediaTruth ? {
      episodeCount: seriesMediaTruth.episodeCount,
      seasonCount: seriesMediaTruth.seasonCount,
      latestEpisode: seriesMediaTruth.latestEpisode,
    } : {}),
    access: item.access === 'operator' ? 'free' : item.access,
    operatorOnly: false,
    operatorAccess: undefined,
    supportedOperators: undefined,
    categoryKeys: languageCategoryKeys.filter(key => key !== 'mobile-operator'),
    categoryLabels: languageCategoryLabels.filter(label => !/ویژه\s*(?:اینترنت\s*)?همراه|mobile\s*operator/i.test(label)),

  };
  if (!iranian || !clientSeriesFileIsUsable({ url: item.streamUrl, mode: 'play' })) {
    delete next.streamUrl;
    delete next.streamMode;
  }
  return next;
};

const deriveClientLanguages = (item) => [...new Set(
  (Array.isArray(item?.downloads) ? item.downloads : []).flatMap((section) =>
    (Array.isArray(section?.files) ? section.files : [])
      .map((file) => clientFileLanguage(file, section))
  ).filter((value) => value === 'dubbed' || value === 'subtitled')
)];

const compactMovieDownloadsForSummary = (downloads) => (Array.isArray(downloads) ? downloads : []).flatMap((section) => {
  const files = (Array.isArray(section?.files) ? section.files : [])
    .filter(clientSeriesFileIsUsable)
    .map((file) => {
      const compact = {};
      for (const key of ['id', 'label', 'quality', 'size', 'url', 'mode', 'language', 'operatorOnly', 'panelVerified', 'trafficOo']) {
        if (file?.[key] !== undefined && file?.[key] !== null && file?.[key] !== '') compact[key] = file[key];
      }
      return compact;
    });
  if (!files.length) return [];
  const compactSection = { files };
  for (const key of ['id', 'title', 'badge', 'language']) {
    if (section?.[key] !== undefined && section?.[key] !== null && section?.[key] !== '') compactSection[key] = section[key];
  }
  return [compactSection];
});

const compactSeriesEpisodeDownloadsForSummary = (downloads) => (Array.isArray(downloads) ? downloads : []).flatMap((section) => {
  const episodeNumber = Number(section?.episodeNumber || 0);
  if (!(episodeNumber > 0)) return [];
  const usable = (Array.isArray(section?.files) ? section.files : []).filter(clientSeriesFileIsUsable);
  if (!usable.length) return [];

  const isDownload = (file) => ['download', 'operator-download'].includes(String(file?.mode || 'download'));
  const isPlayable = (file) =>
    ['play', 'operator-play'].includes(String(file?.mode || '')) ||
    /\.(?:m3u8|mp4)(?:$|[?#])/i.test(String(file?.url || ''));
  const download = usable.find(isDownload) || usable[0];
  const play = usable.find(isPlayable);
  const chosen = [download];
  if (play && play?.url !== download?.url) chosen.push(play);

  const files = chosen.slice(0, 2).map((file) => {
    const compact = {};
    for (const key of ['id', 'label', 'quality', 'size', 'url', 'mode', 'language', 'operatorOnly', 'panelVerified', 'trafficOo', 'supportedOperators']) {
      if (file?.[key] !== undefined && file?.[key] !== null && file?.[key] !== '') compact[key] = file[key];
    }
    return compact;
  });
  const compactSection = { files, episodeNumber };
  for (const key of ['id', 'title', 'subtitle', 'badge', 'artwork', 'language', 'sourceEpisodeId', 'seasonNumber', 'sourceUpdatedAt']) {
    if (section?.[key] !== undefined && section?.[key] !== null && section?.[key] !== '') compactSection[key] = section[key];
  }
  return [compactSection];
});

export function clientSummaryForItem(item) {
  // The legacy Android app orders by firstSeenAt. For a series initially
  // hidden during archive construction expose its first actual publication
  // time, not the crawler discovery time. Raw catalog discovery is unchanged.
  const visibleSince = publicFirstSeenAt(item);
  if (visibleSince && item.firstSeenAt !== visibleSince) {
    item = { ...item, firstSeenAt: visibleSince };
  }
  const summary = {};
  for (const field of SUMMARY_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(item || {}, field)) summary[field] = item[field];
  }
  if (summary.overview) summary.overview = truncateOverview(summary.overview);
  summary.availableLanguages = deriveClientLanguages(item);
  // Carry a small first-screen cast/director preview so opening a detail page
  // does not visibly add the whole People section one or two seconds later.
  // The immutable detail shard still hydrates the complete people list.
  const summaryPeople = compactPersonReferences(item.people).slice(0, 8);
  if (summaryPeople.length) summary.people = summaryPeople;

  // Movie detail actions should be usable from the lightweight index itself.
  // Carry only the small, actionable media rows for movies; series episode
  // archives remain detail-sharded so the client index stays bounded.
  if (item?.type === 'movie') {
    const compactDownloads = compactMovieDownloadsForSummary(item.downloads);
    if (compactDownloads.length) summary.downloads = compactDownloads;
    if (item.ir === true && /^https?:\/\//i.test(String(item.streamUrl || '').trim())) {
      summary.streamUrl = item.streamUrl;
      if (item.streamMode) summary.streamMode = item.streamMode;
    }
  } else if (item?.type === 'series') {
    const episodePreviews = compactSeriesEpisodeDownloadsForSummary(item.downloads);
    if (episodePreviews.length) summary.downloads = episodePreviews;
  }

  // The reverse peopleWorks index below preserves actor/director search and
  // profile works. Summaries keep only the bounded preview above; full metadata
  // remains in the content-addressed detail shard.

  const identityHash = digest(`${item?.type || 'item'}:${item?.id || ''}`, 12);
  const detailSerialized = `${stableJson(item)}\n`;
  const contentHash = digest(detailSerialized, 12);
  summary.detailPath = `catalog-items/${identityHash}-${contentHash}.json`;
  const stableDetailPath = `catalog-stable/${identityHash}.json`;
  const stableDetailSerialized = JSON.stringify({
    schemaVersion: 1,
    type: summary.type,
    id: summary.id,
    detailPath: summary.detailPath,
  });
  return { summary, detailSerialized, stableDetailPath, stableDetailSerialized };
}

const isStructurallyUsableMediaFile = clientSeriesFileIsUsable;

const movieHasUsableClientMedia = (item) => {
  const streamUrl = typeof item?.streamUrl === 'string' ? item.streamUrl.trim() : '';
  if (clientSeriesFileIsUsable({ url: streamUrl, mode: 'play' })) return true;
  return (Array.isArray(item?.downloads) ? item.downloads : []).some((section) =>
    (Array.isArray(section?.files) ? section.files : []).some(isStructurallyUsableMediaFile),
  );
};

const seriesHasUsableClientMedia = (item) =>
  (Array.isArray(item?.downloads) ? item.downloads : []).some((section) =>
    (Array.isArray(section?.files) ? section.files : []).some(isStructurallyUsableMediaFile),
  );

const isClientVisibleItem = (item) => {
  if (!item || !item.id || !item.type || (item.availabilityAuditStatus === 'confirmed-unavailable' || item.sourceAvailabilityStatus === 'confirmed-unavailable')) return false;
  if (item.type === 'movie') {
    if (item.mediaAuditStatus === 'confirmed-unavailable') return false;
    // Never publish a movie detail that has no usable play/download
    // action. The server record stays intact and the oldest-year repair queue
    // retries it until media becomes available.
    return movieHasUsableClientMedia(item);
  }
  if (item.type !== 'series') return true;
  const actualEpisodeCount = Number(item.episodeCount || 0);
  if (!(actualEpisodeCount > 0) || !item.latestEpisode || !(Number(item.latestEpisode.episodeNumber || 0) > 0)) return false;
  const expectedEpisodeCount = Number(item.sourceEpisodeCount || 0);
  const keys = Array.isArray(item.categoryKeys) ? item.categoryKeys : [];
  const strictIranianArchive = Boolean(
    !item.isDocumentary &&
    item.contentKind !== 'documentary' &&
    (keys.includes('iranian-series') || (item.ir === true && !keys.includes('foreign-series')))
  );
  // Some Iranian archives legitimately mix free and purchase-only episodes.
  // Aparatchi must expose the verified free episodes instead of hiding the whole
  // series until every source episode becomes free. Missing/purchase-only rows
  // never reach the client downloads, so this does not admit a purchase link.
  // Keep the stricter completeness gate for other completed archives.
  if (
    item.isAiring !== true &&
    expectedEpisodeCount > actualEpisodeCount &&
    !strictIranianArchive
  ) return false;
  if (!seriesHasUsableClientMedia(item)) return false;
  return item.publicationStatus === 'published' ||
    item.archiveComplete === true ||
    (!strictIranianArchive && item.visibilityLocked === true);
};

const parsedTimestamp = (value) => {
  const timestamp = Date.parse(String(value || ''));
  return Number.isFinite(timestamp) ? timestamp : 0;
};

const publicFirstSeenAt = (item) => {
  const discovered = parsedTimestamp(item?.firstSeenAt);
  const published = parsedTimestamp(item?.publishedAt);
  if (item?.type === 'series' && published > discovered) return item.publishedAt;
  return discovered > 0 ? item.firstSeenAt : item?.sourceCreatedAt || item?.createdAt;
};

const latestSeriesSourceEpisodeTimestamp = (item) =>
  (Array.isArray(item?.downloads) ? item.downloads : []).reduce((latest, section) => {
    if (!(Number(section?.episodeNumber || 0) > 0)) return latest;
    return Math.max(latest, parsedTimestamp(section?.sourceUpdatedAt));
  }, 0);

const clientCatalogFreshness = (item) => {
  // Metadata refresh must never advance a work's position. Use the first
  // visible timestamp (movies: discovery; series: initial publication).
  const firstSeen = parsedTimestamp(publicFirstSeenAt(item));
  const meaningful = parsedTimestamp(item?.meaningfulUpdatedAt);
  const latestEpisodeSource = latestSeriesSourceEpisodeTimestamp(item);
  const hasEpisodeUpdateLabel = /^قسمت\s+.+\s+اضافه\s+شد$/u.test(String(item?.updateLabel || '').trim());
  const meaningfulIsCredible = Boolean(
    item?.type === 'series' &&
    meaningful > 0 &&
    hasEpisodeUpdateLabel &&
    (firstSeen <= 0 || latestEpisodeSource <= 0 || latestEpisodeSource >= firstSeen - 6 * 60 * 60 * 1000)
  );
  return Math.max(firstSeen, meaningfulIsCredible ? meaningful : 0);
};

const BOOTSTRAP_NAVIGATION_FIELDS = [
  'id', 'slug', 'type', 'ir', 'year', 'nameFa', 'name', 'imdb',
  'countryCodes', 'countryLabels', 'countryNames', 'originalLanguage', 'originCountryCodes', 'sourceCountryCodes', 'sourceOriginalLanguage', 'regionalClassificationPending',
  'collectionId', 'collectionNameFa', 'collectionName', 'collectionOrder',
  'poster', 'posterFallback', 'backdrop', 'backdropFallback', 'overview', 'genres', 'rate', 'access', 'operatorOnly', 'availableLanguages',
  'episodeCount', 'seasonCount', 'latestEpisode', 'isAiring', 'publicationStatus',
  'updateLabel', 'meaningfulUpdatedAt', 'categoryKeys', 'categoryLabels',
  'contentKind', 'isAnimation', 'isAnime', 'animationClassificationPending', 'isTalkShow', 'isDocumentary', 'isWildlife',
  'publishedAt', 'firstSeenAt', 'createdAt', 'updatedAt', 'sourceCreatedAt', 'sourceUpdatedAt', 'detailPath', 'tmdbValidationVersion',
];

const compactBootstrapMovieFile = (file) => ({
  url: file.url,
  mode: file.mode,
  ...(file?.size ? { size: file.size } : {}),
  ...(file?.language ? { language: file.language } : {}),
  ...(file?.operatorOnly ? { operatorOnly: true } : {}),
  ...(file?.panelVerified ? { panelVerified: true } : {}),
  ...(Array.isArray(file?.supportedOperators) && file.supportedOperators.length
    ? { supportedOperators: file.supportedOperators }
    : {}),
});

const compactBootstrapMovieActionPreview = (downloads) => {
  const sections = Array.isArray(downloads) ? downloads : [];
  const candidates = sections.flatMap((section) =>
    (Array.isArray(section?.files) ? section.files : []).map((file) => ({ section, file })),
  );
  const isDownload = ({ file }) => ['download', 'operator-download'].includes(String(file?.mode || 'download'));
  const isPlayable = ({ file }) => ['play', 'operator-play'].includes(String(file?.mode || '')) || /\.(?:m3u8|mp4)(?:$|[?#])/i.test(String(file?.url || ''));
  const download = candidates.find(isDownload);
  const play = candidates.find(isPlayable);
  const chosen = [];
  if (download) chosen.push(download);
  if (play && (!download || !isPlayable(download)) && play.file?.url !== download?.file?.url) chosen.push(play);
  if (!chosen.length && play) chosen.push(play);
  if (!chosen.length) return [];
  const groups = new Map();
  for (const choice of chosen.slice(0, 2)) {
    const section = choice.section || {};
    const key = String(section.id || section.language || section.title || 'media');
    const current = groups.get(key) || {
      ...(section.id ? { id: section.id } : {}),
      ...(section.language ? { language: section.language } : {}),
      files: [],
    };
    current.files.push(compactBootstrapMovieFile(choice.file));
    groups.set(key, current);
  }
  return [...groups.values()];
};


const compactBootstrapSeriesEpisodePreviews = (downloads) =>
  (Array.isArray(downloads) ? downloads : []).flatMap((section) => {
    const episodeNumber = Number(section?.episodeNumber || 0);
    const files = Array.isArray(section?.files) ? section.files : [];
    if (!(episodeNumber > 0) || !files.length) return [];

    // Full index already limits each episode to at most two truthful action
    // files. Bootstrap needs only the coordinates and fields Mobile requires to
    // normalize/open those actions. Drop ids/labels/quality/timestamps here to
    // keep first-install transport below the historical 5 MB safety cap.
    const compactFiles = files.slice(0, 2).flatMap((file) => {
      const url = String(file?.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return [];
      return [{
        url,
        ...(file?.size ? { size: file.size } : {}),
        ...(file?.mode ? { mode: file.mode } : {}),
        ...(file?.language ? { language: file.language } : {}),
        ...(Array.isArray(file?.supportedOperators) && file.supportedOperators.length
          ? { supportedOperators: file.supportedOperators }
          : {}),
      }];
    });
    if (!compactFiles.length) return [];
    return [{
      episodeNumber,
      ...(Number(section?.seasonNumber || 0) > 1 ? { seasonNumber: Number(section.seasonNumber) } : {}),
      ...(section?.artwork ? { artwork: section.artwork } : {}),
      files: compactFiles,
    }];
  });

const compactBootstrapLatestSeriesEpisodePreview = (downloads) => {
  const latest = (Array.isArray(downloads) ? downloads : [])
    .filter((section) => Number(section?.episodeNumber || 0) > 0)
    .sort((a, b) =>
      Number(b?.seasonNumber || 0) - Number(a?.seasonNumber || 0) ||
      Number(b?.episodeNumber || 0) - Number(a?.episodeNumber || 0)
    )[0];
  return latest ? compactBootstrapSeriesEpisodePreviews([latest]) : [];
};

const compactBootstrapPeoplePreview = (people, limit = 4) =>
  compactPersonReferences(people).slice(0, limit).map((person) => ({
    ...(person.nameFa ? { nameFa: person.nameFa } : {}),
    ...(person.name && person.name !== person.nameFa ? { name: person.name } : {}),
    role: person.role,
    ...(person.character ? { character: person.character } : {}),
    ...(person.image ? { image: person.image } : {}),
    // TMDB ids belong to the full detail shard. Home only needs the visible
    // identity fields; omitting this internal id keeps the complete bootstrap
    // below GitHub's first-install safety bound as people enrichment grows.
  }));

const compactBootstrapNavigationItem = (item) => {
  const compact = {};
  for (const field of BOOTSTRAP_NAVIGATION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(item || {}, field)) compact[field] = item[field];
  }

  // JSON false/empty values are implicit on Mobile. Omitting them pays for a
  // useful first-paint preview without reintroducing a sampled title ceiling.
  for (const field of ['operatorOnly', 'isAiring', 'isAnimation', 'isAnime', 'isTalkShow', 'isDocumentary', 'isWildlife']) {
    if (compact[field] === false) delete compact[field];
  }
  for (const field of ['availableLanguages', 'countryCodes', 'countryLabels', 'countryNames']) {
    if (Array.isArray(compact[field]) && compact[field].length === 0) delete compact[field];
  }
  if (compact.slug === `${compact.type}-${compact.id}`) delete compact.slug;
  if (compact.name === compact.nameFa) delete compact.name;
  if (compact.posterFallback === compact.poster) delete compact.posterFallback;
  if (compact.backdropFallback === compact.backdrop) delete compact.backdropFallback;

  // Hourly imports commonly repeat the exact same ISO timestamp in four
  // fields. Keep the semantic timestamp and omit aliases Mobile would parse
  // to the same value. This saves substantially more startup weight than
  // reducing visible cast/crew or episode actions.
  if (compact.firstSeenAt) {
    if (compact.createdAt === compact.firstSeenAt) delete compact.createdAt;
    if (compact.sourceCreatedAt === compact.firstSeenAt) delete compact.sourceCreatedAt;
  } else if (compact.createdAt && compact.sourceCreatedAt === compact.createdAt) {
    delete compact.sourceCreatedAt;
  }
  if (compact.sourceUpdatedAt && compact.updatedAt === compact.sourceUpdatedAt) delete compact.updatedAt;
  if (compact.meaningfulUpdatedAt && compact.sourceUpdatedAt === compact.meaningfulUpdatedAt) delete compact.sourceUpdatedAt;

  // Every title gets the same bounded first-paint contract. Previously only
  // the newest 36 titles carried people/actions, so older posters opened as a
  // partial page and visibly filled one or two seconds later.
  const people = compactBootstrapPeoplePreview(item?.people, 4);
  if (people.length) compact.people = people;

  if (item?.type === 'movie') {
    const downloads = compactBootstrapMovieActionPreview(item.downloads);
    if (downloads.length) compact.downloads = downloads;
    if (/^https?:\/\//i.test(String(item.streamUrl || '').trim())) compact.streamUrl = item.streamUrl;
    if (item.streamMode) compact.streamMode = item.streamMode;
  } else if (item?.type === 'series') {
    // Keep each playable episode. Full artwork lives in the detail shard.
    const downloads = compactBootstrapSeriesEpisodePreviews(item.downloads);
    if (downloads.length) compact.downloads = downloads;
  }
  return compact;
};

const completeBootstrapNavigation = (items) => {
  const source = Array.isArray(items) ? items : [];
  // This is the startup navigation source, not a Home sample. Returning only
  // a few rows per category made the installed app look incomplete for another
  // 10–15 seconds while catalog-index.json downloaded. Keep every client-visible
  // title here; compactBootstrapNavigationItem removes detail-only weight below.
  return source;
};

// Keep every title, episode, play/download link, size, shelf and detail path.
// Only the independently allocated previews are reduced. Full cast, pictures
// and text remain available through the immutable detail and the full index.
export function serializeStartupCatalog(bootstrap, targetBytes = 14 * 1024 * 1024) {
  const serialize = () => JSON.stringify(bootstrap) + '\n';
  let raw = serialize();
  const trimStory = limit => item => {
    if (typeof item.overview === 'string' && item.overview.length > limit)
      item.overview = item.overview.slice(0, limit - 1).trimEnd() + '…';
  };
  const omitOlderArtwork = item => {
    if (item.type !== 'series') return;
    for (const section of item.downloads || []) {
      if (section.episodeNumber !== item.latestEpisode?.episodeNumber ||
          (section.seasonNumber || 1) !== (item.latestEpisode?.seasonNumber || 1)) delete section.artwork;
    }
  };
  const trimCast = count => item => {
    if (item.people?.length > count) item.people = item.people.slice(0, count);
  };
  const omitRoles = item => { for (const person of item.people || []) delete person.character; };
  for (const shrink of [trimStory(150), omitOlderArtwork, trimStory(90), omitRoles,
      trimCast(3), trimStory(60), trimCast(2), trimCast(1),
      item => { delete item.categoryLabels; delete item.countryNames; },
      item => { delete item.overview; }]) {
    if (Buffer.byteLength(raw) <= targetBytes) break;
    for (const item of bootstrap.items) shrink(item);
    raw = serialize();
  }
  return raw;
}

export function buildClientCatalogArtifacts(catalog) {
  const detailFiles = [];
  const stableDetailFiles = [];
  const items = [];
  const peopleWorks = Object.create(null);
  // Home and category rails intentionally preserve index order for speed.
  // Sort the lightweight index once here so a newly discovered title or a
  // series with a meaningful new episode naturally appears at the front.
  const sourceItems = [...(Array.isArray(catalog?.items) ? catalog.items : [])]
    .sort((a, b) => clientCatalogFreshness(b) - clientCatalogFreshness(a));

  const visibleEditions = [];
  for (const sourceItem of sourceItems) {
    const item = sanitizeClientMediaItem(sourceItem);
    if (!item) continue;
    repairAnimationShelf(item);
    repairKoreanShelf(item);
    // Missing and false have identical meaning. Keep the immutable detail hash stable.
    if (item.animationClassificationPending === false) delete item.animationClassificationPending;
    if (!isClientVisibleItem(item)) continue;
    visibleEditions.push(item);
  }
  for (const item of reconcileEditions(visibleEditions)) {
    const { summary, detailSerialized, stableDetailPath, stableDetailSerialized } = clientSummaryForItem(item);
    // Every series admitted to the lightweight client index is intentionally
    // visible. Normalize this bit so an older catalog missing the field cannot
    // be hidden again by the mobile publication gate.
    if (item.type === 'series') summary.publicationStatus = 'published';
    const itemIndex = items.length;
    items.push(summary);
    for (const person of Array.isArray(item.people) ? item.people : []) {
      for (const key of peopleWorkKeysForPerson(person)) {
        if (!peopleWorks[key]) peopleWorks[key] = [];
        // Transport item indexes instead of repeating long string IDs for every
        // actor alias. The mobile parser resolves these indexes back to the
        // existing item.id strings without duplicating string payloads.
        if (!peopleWorks[key].includes(itemIndex)) peopleWorks[key].push(itemIndex);
      }
    }
    detailFiles.push({ path: summary.detailPath, serialized: detailSerialized });
    stableDetailFiles.push({ path: stableDetailPath, serialized: stableDetailSerialized });
  }

  const visibleIds = new Set(items.map(item => String(item.id)));
  const visibleSchedule = entries => (Array.isArray(entries) ? entries : []).filter(entry => visibleIds.has(String(entry?.itemId)));
  const index = {
    version: catalog?.version || 'client-index',
    updatedAt: catalog?.updatedAt || new Date(0).toISOString(),
    items,
    iranianSchedule: visibleSchedule(catalog?.iranianSchedule),
    weeklySchedule: visibleSchedule(catalog?.weeklySchedule),
    featuredPeople: Array.isArray(catalog?.featuredPeople) ? catalog.featuredPeople : [],
    peopleWorks,
    ...(catalog?.imdbTop100 ? { imdbTop100: catalog.imdbTop100 } : {}),
  };

  // Compact transport: this is downloaded by every app launch after a catalog
  // revision, so whitespace is pure network/parse overhead. Detail shards stay
  // human-readable because only one is fetched when a title opens.
  const indexSerialized = `${JSON.stringify(index)}\n`;

  // Cold start needs the complete navigation truth. The full index remains an
  // optional detail-enrichment source; category completeness must not depend on
  // downloading/parsing it after the app is already visible.
  const clientRevision = createHash('sha256').update(indexSerialized).digest('hex');
  const bootstrapItems = completeBootstrapNavigation(items).map(compactBootstrapNavigationItem);
  // Person profiles must work on the first frame too. TMDB keys are stable and
  // considerably smaller than repeating both Persian and English name aliases;
  // numeric refs point at the identical, complete bootstrap item order.
  const bootstrapPeopleWorks = Object.fromEntries(
    Object.entries(peopleWorks).filter(([key, refs]) => key.startsWith('tmdb:') && refs.length > 1)
  );
  const bootstrap = {
    version: index.version,
    updatedAt: index.updatedAt,
    clientRevision,
    items: bootstrapItems,
    iranianSchedule: index.iranianSchedule,
    weeklySchedule: index.weeklySchedule,
    featuredPeople: index.featuredPeople,
    peopleWorks: bootstrapPeopleWorks,
    ...(index.imdbTop100 ? { imdbTop100: index.imdbTop100 } : {}),
  };
  const transport = packageStartup(bootstrap, serializeStartupCatalog(bootstrap));
  const bootstrapSerialized = transport.entry;

  return {
    index,
    indexSerialized,
    bootstrap,
    bootstrapSerialized,
    bootstrapParts: transport.bootstrapParts,
    startupFiles: transport.files,
    detailFiles,
    stableDetailFiles,
    clientRevision,
    clientItemCount: index.items.length,
    clientSizeBytes: Buffer.byteLength(indexSerialized),
    bootstrapItemCount: bootstrap.items.length,
    bootstrapRevision: createHash('sha256').update(bootstrapSerialized).digest('hex'),
    bootstrapSizeBytes: Buffer.byteLength(bootstrapSerialized),
  };
}

export function buildLiveCatalogBaseline(bootstrap) {
  const items = Array.isArray(bootstrap?.items) ? bootstrap.items : [];
  return {
    schemaVersion: 1,
    clientRevision: String(bootstrap?.clientRevision || ''),
    itemCount: items.length,
    itemDigests: Object.fromEntries(items.map((item) => [
      catalogItemKey(item),
      digest(JSON.stringify(item), 64),
    ])),
  };
}

export function buildLiveCatalogDelta(bootstrap, baseline, previousLive = null) {
  const items = Array.isArray(bootstrap?.items) ? bootstrap.items : [];
  const baselineDigests = baseline?.itemDigests && typeof baseline.itemDigests === 'object'
    ? baseline.itemDigests
    : {};
  const currentByKey = new Map(items.map((item) => [catalogItemKey(item), item]));
  const touchedKeys = new Set(Array.isArray(previousLive?.touchedKeys) ? previousLive.touchedKeys : []);

  for (const [key, item] of currentByKey) {
    if (baselineDigests[key] !== digest(JSON.stringify(item), 64)) touchedKeys.add(key);
  }
  for (const key of Object.keys(baselineDigests)) {
    if (!currentByKey.has(key)) touchedKeys.add(key);
  }

  const body = {
    schemaVersion: 1,
    baseClientRevision: String(baseline?.clientRevision || ''),
    clientRevision: String(bootstrap?.clientRevision || ''),
    version: bootstrap?.version || 'live-catalog',
    updatedAt: bootstrap?.updatedAt || new Date(0).toISOString(),
    itemCount: items.length,
    itemOrder: items.map(catalogItemKey),
    touchedKeys: [...touchedKeys].sort(),
    upserts: items.filter((item) => touchedKeys.has(catalogItemKey(item))),
    iranianSchedule: Array.isArray(bootstrap?.iranianSchedule) ? bootstrap.iranianSchedule : [],
    weeklySchedule: Array.isArray(bootstrap?.weeklySchedule) ? bootstrap.weeklySchedule : [],
    featuredPeople: Array.isArray(bootstrap?.featuredPeople) ? bootstrap.featuredPeople : [],
    peopleWorks: bootstrap?.peopleWorks && typeof bootstrap.peopleWorks === 'object'
      ? bootstrap.peopleWorks
      : {},
    ...(bootstrap?.imdbTop100 ? { imdbTop100: bootstrap.imdbTop100 } : {}),
  };
  const revision = digest(JSON.stringify(body), 64);
  const live = { ...body, revision };
  return {
    live,
    liveSerialized: `${JSON.stringify(live)}\n`,
    liveRevision: revision,
    liveSizeBytes: Buffer.byteLength(`${JSON.stringify(live)}\n`),
    liveUpsertCount: live.upserts.length,
  };
}

async function writeIfChanged(file, serialized) {
  try {
    if (await fs.readFile(file, 'utf8') === serialized) return false;
  } catch {
    // Missing file: create it below.
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, serialized, 'utf8');
  return true;
}

const LIVE_DELTA_ROTATE_BYTES = 5 * 1024 * 1024;

// Store the last observed digest and the most recent change time per identity.
// When the window fills, expire only the oldest whole publication. Keeping a
// tombstone until then also covers removal followed by an identical re-add.
export async function writeResponsiveLiveCatalog(root, bootstrap) {
  const baselinePath = path.join(root, 'catalog-live-v2-baseline.json');
  const livePath = path.join(root, 'catalog-live-v2.json');
  const read = async file => {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
  const time = Date.parse(bootstrap.updatedAt);
  if (!Number.isFinite(time) || !bootstrap.clientRevision) throw Error('Invalid live revision');
  const current = buildLiveCatalogBaseline(bootstrap);
  if (Object.keys(current.itemDigests).length !== current.itemCount)
    throw Error('duplicate live identities');
  const previous = await read(baselinePath);
  if (!current.itemCount && previous?.itemCount) throw Error("Refusing to erase a populated live catalog");
  let floor = previous?.updatedAt || bootstrap.updatedAt;
  let revision = previous?.clientRevision || bootstrap.clientRevision;
  if (!Number.isFinite(Date.parse(floor)) || (previous && !previous.itemDigests)) throw Error('Invalid live history');
  const changes = new Map(Object.entries(previous?.changes || {}));
  if (previous && !previous.changes) {
    const old = await read(livePath);
    for (const key of old?.touchedKeys || []) changes.set(key, [old.updatedAt, old.clientRevision]);
  }
  if (previous) {
    if (time < Date.parse(previous.observedAt || floor)) throw Error('Live history would regress');
    const before = previous.itemDigests;
    const after = current.itemDigests;
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (before[key] !== after[key]) changes.set(key, [bootstrap.updatedAt, bootstrap.clientRevision]);
    }
  }
  const groups = new Map();
  for (const [key, [date, rev]] of changes) {
    if (!Number.isFinite(Date.parse(date)) || Date.parse(date) > time || !rev) throw Error('Invalid live change');
    if (!groups.has(date)) groups.set(date, {keys:[], rev});
    groups.get(date).keys.push(key);
  }
  const build = () => {
    const live = buildLiveCatalogDelta(bootstrap, {...current, clientRevision:revision}, {touchedKeys:[...changes.keys()]}).live;
    live.baseUpdatedAt = floor;
    live.revision = digest(JSON.stringify({ ...live, revision: undefined }), 64);
    return live;
  };
  let next = build();
  const limit = LIVE_DELTA_ROTATE_BYTES;
  for (const date of [...groups.keys()].sort((a,b) => Date.parse(a)-Date.parse(b))) {
    if (Buffer.byteLength(JSON.stringify(next)) <= limit) break;
    const group = groups.get(date);
    floor = date;
    revision = group.rev;
    for (const key of group.keys) changes.delete(key);
    next = build();
  }
  if (Buffer.byteLength(JSON.stringify(next)) > limit) throw Error('Live envelope exceeds budget');
  await writeIfChanged(baselinePath, JSON.stringify({...current, clientRevision:revision, updatedAt:floor,
    observedAt:bootstrap.updatedAt, changes:Object.fromEntries(changes)}));
  await writeIfChanged(livePath, JSON.stringify(next));
  return { itemCount: next.itemCount, upsertCount: next.upserts.length, bytes: Buffer.byteLength(JSON.stringify(next)) };
}

export async function writeClientCatalogArtifacts(root, catalog) {
  const artifacts = buildClientCatalogArtifacts(catalog);
  const indexPath = path.join(root, 'catalog-index.json');
  const bootstrapPath = path.join(root, 'catalog-bootstrap.json');
  const liveBaselinePath = path.join(root, 'catalog-live-baseline.json');
  const livePath = path.join(root, 'catalog-live.json');
  const detailsRoot = path.join(root, 'catalog-items');
  const stableDetailsRoot = path.join(root, 'catalog-stable');
  await fs.mkdir(detailsRoot, { recursive: true });
  await fs.mkdir(stableDetailsRoot, { recursive: true });

  let changedDetailFiles = 0;
  let changedStableDetailFiles = 0;
  const referenced = new Set();
  for (const detail of artifacts.detailFiles) {
    referenced.add(path.basename(detail.path));
    if (await writeIfChanged(path.join(root, detail.path), detail.serialized)) changedDetailFiles += 1;
  }

  const stableReferenced = new Set();
  for (const detail of artifacts.stableDetailFiles) {
    stableReferenced.add(path.basename(detail.path));
    if (await writeIfChanged(path.join(root, detail.path), detail.serialized)) changedStableDetailFiles += 1;
  }

  // Stable aliases are tiny pointers to the current content-addressed detail.
  // A stale CDN index can derive catalog-stable/<identity>.json from its old
  // hashed path, then follow the pointer to the current shard. This avoids
  // duplicating every large movie/series detail while keeping recovery permanent.
  // Old content-addressed detail files can therefore stay bounded.
  try {
    const existing = await fs.readdir(detailsRoot);
    await Promise.all(existing
      .filter((name) => name.endsWith('.json') && !referenced.has(name))
      .map((name) => fs.rm(path.join(detailsRoot, name), { force: true })));
  } catch {
    // Directory cleanup is an optimization; never fail the hourly sync for it.
  }

  try {
    const existingStable = await fs.readdir(stableDetailsRoot);
    await Promise.all(existingStable
      .filter((name) => name.endsWith('.json') && !stableReferenced.has(name))
      .map((name) => fs.rm(path.join(stableDetailsRoot, name), { force: true })));
  } catch {
    // Stable alias cleanup is bounded housekeeping only.
  }

  const indexChanged = await writeIfChanged(indexPath, artifacts.indexSerialized);
  const bootstrapChanged = await writeIfChanged(bootstrapPath, artifacts.bootstrapSerialized);
  await writeParts(root, artifacts, writeIfChanged);
  await writeResponsiveLiveCatalog(root, artifacts.bootstrap);
  let liveArtifacts = {};
  let liveChanged = false;
  try {
    const baseline = JSON.parse(await fs.readFile(liveBaselinePath, 'utf8'));
    let previousLive = null;
    try {
      previousLive = JSON.parse(await fs.readFile(livePath, 'utf8'));
    } catch {
      // First live artifact starts from the immutable bundled baseline.
    }
    liveArtifacts = buildLiveCatalogDelta(artifacts.bootstrap, baseline, previousLive);
    liveChanged = await writeIfChanged(livePath, liveArtifacts.liveSerialized);
  } catch {
    // Repositories created before the live baseline remain compatible and keep
    // publishing the complete bootstrap until a baseline is intentionally set.
  }
  return {
    ...artifacts,
    ...liveArtifacts,
    indexChanged,
    bootstrapChanged,
    liveChanged,
    changedDetailFiles,
    changedStableDetailFiles,
  };
}
