import fs from 'node:fs/promises';
import { sourceAvailabilitySignature, applyAvailability, applySourceAvailability, auditTitleAvailability, titleMedia } from './title-availability.mjs';
import { pathToFileURL } from 'node:url';

const DAY = 86400000;
const publicApi = 'https://seeko.film/api/v1/ghost/get/';
const panel = 'https://panel-api.upera.tv/api/v1/owner/';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const absentMessage = /^(?:movie|series|episode|title|content|video|links?) (?:not found|removed)\.?$/i;
const check = (value, reason = 'unconfirmed provider response') => { if (!value) throw Error(reason); return value; };
const budgetError = () => Error('title-audit-budget');
const headers = { Accept: 'application/json', 'User-Agent': 'Aparatchi-Catalog-Sync/0.6' };
const keyFor = item => `${item.type}:${item.id}`;
const positive = (value, fallback, max) => Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));

export function stored(item) {
  return [...new Set([item.streamUrl, ...(item.downloads || []).flatMap(g =>
    [g.streamUrl, ...(g.files || []).map(f => f.url)])].filter(Boolean))].sort();
}
export function confirmed(previous, key, now) {
  return previous?.key === key && Number.isFinite(previous.first) && now - previous.first >= DAY;
}

function makeLimiter({ deadline, maxRequests = Infinity, delayMs = 0, fetcher = fetch }) {
  let requests = 0, next = 0;
  let limited = false;
  return {
    get requests() { return requests; },
    get limited() { return limited; },
    async request(url, opts = {}) {
      if (limited || Date.now() >= deadline || requests >= maxRequests) throw budgetError();
      const slot = Math.max(Date.now(), next);
      next = slot + delayMs;
      requests++;
      if (slot > Date.now()) await new Promise(resolve => setTimeout(resolve, slot - Date.now()));
      if (Date.now() >= deadline) throw budgetError();
      const result = await fetcher(url, { ...opts, redirect: 'error',
        signal: AbortSignal.timeout(Math.max(1, Math.min(4500, deadline - Date.now()))) });
      // Stop this sweep on provider throttling; don't treat it as deletion.
      if (result.status === 429) limited = true;
      return result;
    },
  };
}

async function json(request, url, opts, { permitAbsent = false } = {}) {
  const r = await request(url, opts);
  check(r.headers.get('content-type')?.includes('json'), 'non-json-provider-response');
  const j = await r.json();
  if (permitAbsent && [400, 404, 410].includes(r.status) && absentMessage.test(String(j?.message || ''))) {
    return { explicitAbsent: true };
  }
  const errorValue = j?.error;
  const hasError = Boolean(errorValue) && !(Array.isArray(errorValue) && !errorValue.length) &&
    !(typeof errorValue === 'object' && !Object.keys(errorValue).length);
  check(r.ok && j && j.success !== false && !hasError && j.status !== false &&
    (!j.status || j.status === 'success' || j.status === true || j.status === 200), 
    'provider-response-rejected');

  return j;
}
async function panelJson(request, route, method = 'GET', permitAbsent = false) {
  const token = check(process.env.UPERA_PANEL_TOKEN);
  return json(request, panel + route, {
    method, headers: { ...headers, 'Content-Type': 'application/json', Authorization: /^Bearer /i.test(token) ? token : 'Bearer ' + token },
  }, { permitAbsent });
}

// Only an explicit provider 404/410 or short deletion message is a dead link.
// Access restrictions and redirects are UNKNOWN, never deletion evidence.
async function mediaStatus(request, raw) {
  let u;
  try { u = new URL(raw); } catch { return 'unknown'; }
  if (u.protocol !== 'https:' || !/(^|\.)(upera\.tv|upera\.ir|upera\.net)$/i.test(u.hostname)) return 'unknown';
  try {
    const r = await request(u, { headers: { Range: 'bytes=0-2047', Accept: '*/*' } });
    if ([404, 410].includes(r.status)) { await r.body?.cancel(); return 'dead'; }
    if (!r.ok || !r.body) { await r.body?.cancel(); return 'unknown'; }
    const type = r.headers.get('content-type') || '';
    // A provider can return an HTML error or deletion text with a playlist MIME.
    if (/\.m3u8$/i.test(u.pathname) || /mpegurl/i.test(type)) {
      const reader = r.body.getReader();
      let prefix = '';
      try {
        while (prefix.length < 2048) {
          const {value, done} = await reader.read();
          if (done) break;
          prefix += Buffer.from(value.subarray(0, 2048-prefix.length)).toString();
          if (/^#EXTM3U[\r\n]/.test(prefix.trimStart()) && /^(?:#EXT-X-STREAM-INF:|#EXTINF:)/m.test(prefix)) return 'healthy';
        }
        return /^This Video is Not For Streaming[.!]?$/i.test(prefix.trim()) ? 'dead' : 'unknown';
      } finally { await reader.cancel().catch(()=>{}); }
    }
    if (/^video\//i.test(type)) { await r.body.cancel(); return 'healthy'; }
    const reader = r.body.getReader();
    try {
      const parts = []; let n = 0;
      while (n < 128) {
        const { value, done } = await reader.read();
        if (done) {
          const message = Buffer.concat(parts).toString().trim();
          if (/^This Video is Not For Streaming[.!]?$/i.test(message)) return 'dead';
          if (/^#EXTM3U/.test(message)) return 'healthy';
          return 'unknown';
        }
        n += value.length;
        if (n >= 128) return /octet-stream/i.test(type) ? 'healthy' : 'unknown';
        parts.push(Buffer.from(value));
      }
      return 'unknown';
    } finally { await reader.cancel().catch(() => {}); }
  } catch (error) { if (error?.message === 'title-audit-budget') throw error; return 'unknown'; }
}

// Accept explicit empty arrays only. Unknown/nested payloads are not empty.
function linkRows(j) {
  if (j.explicitAbsent) return [];
  const rows = j?.data?.links ?? j?.links ?? j?.data;
  if (Array.isArray(rows) && rows.length === 0) return [];
  // The provider may group qualities/languages under nested objects. Such a
  // payload can protect a title, but an unrecognized empty structure cannot
  // be treated as deletion evidence.
  const found = [];
  const visit = (value, depth = 0) => {
    if (depth > 8 || value == null) return;
    if (typeof value === 'string') {
      if (/^https?:\/\//i.test(value)) found.push(value);
      return;
    }
    if (Array.isArray(value)) { value.forEach(v => visit(v, depth + 1)); return; }
    if (typeof value === 'object') {
      // Inspect every nested URL, including a portal/player URL whose key
      // is unfamiliar. An extra URL can only protect, not remove, a title.
      for (const [k,v] of Object.entries(value)) {
        if (/^(?:poster|backdrop|artwork|thumbnail|cover|image|logo|icon)(?:_?url)?$/i.test(k)) continue;
        visit(v, depth + 1);
      }
    }
  };
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const before = found.length;
      visit(row);
      check(found.length > before);
    }
  } else visit(rows);
  check(found.length);
  return [...new Set(found)];
}

// The owner panel and all public traffic/free variants must independently
// confirm absence. An offered link that cannot be probed is still protected.
async function freshStatus(id, type, request) {
  const routes = [() => panelJson(request, 'show_links/' + type + '/' + id, 'GET', true)];
  for (const traffic of [0, 1]) for (const free of [false, true]) routes.push(() => {
    const q = new URLSearchParams({ id, type, traffic: String(traffic),
      ref: check(process.env.UPERA_REF_ID), token: check(process.env.UPERA_TOKEN) });
    if (free) q.set('free', '1');
    return json(request, publicApi + 'getaffiliatelinks?' + q, { method: 'POST', headers }, { permitAbsent: true });
  });
  const seen = new Set();
  let unresolved;
  for (const route of routes) {
    let links;
    try { links = linkRows(await route()); }
    catch (error) {
      // A failure in one feed does not prevent other feeds from proving the
      // existence of playable media. For absence, ALL feeds must corroborate.
      if (error?.message === 'title-audit-budget') throw error;
      unresolved ||= error;
      continue;
    }
    for (const link of links) {
      let parsed;
      try { parsed = new URL(link); } catch { unresolved ||= Error('unconfirmed provider response'); continue; }
      const provider = /(^|\.)upera\.(?:tv|ir|net)$/i.test(parsed.hostname);
      if (/(^|\.)upera\.shop$/i.test(parsed.hostname) ||
          /^plus\.upera\.tv$/i.test(parsed.hostname) ||
          (provider && (/^\/stream\/(?:movie|episode)\/[^/]+\/?$/i.test(parsed.pathname) ||
            /\/(?:checkout|purchase|buy)(?:\/|$)/i.test(parsed.pathname)))) continue;
      if (seen.has(link)) continue;
      seen.add(link);
      const status = await mediaStatus(request, link);
      if (status !== 'dead') return status === 'healthy' ? 'healthy' : 'offered';
    }
  }
  if (unresolved) throw unresolved;
  return 'absent';
}

async function detailStatus(item, id, request) {
  const j = await json(request, publicApi + item.type + '/' + id +
    (item.type === 'series' ? '?affiliate=1' : ''), { headers }, { permitAbsent: true });
  if (j.explicitAbsent) return 'absent';
  const data = j?.data ?? j;
  const record = data?.[item.type] ?? data?.[item.type + 's'] ?? data;
  const row = Array.isArray(record) ? record[0] : Array.isArray(record?.data) ? record.data[0] : record;
  check(String(row?.id) === id);
  return 'present';
}

async function panelEpisodes(id, request) {
  const ids = new Set();
  let page = 1, last;
  do {
    const j = await panelJson(request, 'get/series/season/' + id + '?page=' + page, 'POST', true);
    if (j.explicitAbsent) { check(page === 1); return { ids, absent: true }; }
    const root = j?.data ?? j;
    const p = root?.season ?? j?.season ?? root;
    const rows = Array.isArray(p) ? p : p?.data ?? p?.items ?? p?.season;
    const currentPage = Number(p?.current_page ?? p?.currentPage ?? root?.current_page ?? root?.currentPage);
    const lastPage = Number(p?.last_page ?? p?.lastPage ?? root?.last_page ?? root?.lastPage);
    const total = Number(p?.total ?? root?.total);
    check(Array.isArray(rows) && currentPage === page &&
      Number.isInteger(lastPage) && lastPage >= page &&
      Number.isInteger(total) && total >= 0, 'unconfirmed-episode-pagination');
    last = lastPage;
    for (const row of rows) { check(uuid.test(row?.id), 'unconfirmed-episode-id'); ids.add(row.id); }
    if (page === last) check(ids.size === total, 'incomplete-episode-pagination');
    page++;
  } while (page <= last);
  return { ids, absent: ids.size === 0 };
}

// A source-first audit handles CDN 403/geoblocking without pretending 403
// means deletion. Before hiding, require explicit upstream absence; a stored
// healthy alternative still wins. Full long-series checks are bounded.
export async function inspect(item, deadline, request = makeLimiter({ deadline }).request, progress = null) {
  const id = String(item.sourceContentId || item.id).replace(/--operator$/, '');
  check(uuid.test(id));
  let used = 0;
  const limitedRequest = (...args) => { if (++used > 48 || Date.now() >= deadline) throw Error('title-audit-budget'); return request(...args); };
  let detail = 'unknown';
  try { detail = await detailStatus(item, id, limitedRequest); } catch {}
  const signature = sourceAvailabilitySignature(item);
  if (progress && (progress.signature !== signature || Date.now() - (progress.started || 0) > 7 * DAY)) {
    Object.assign(progress, { signature, started: Date.now(), episodes: '', nextEpisode: 0, nextStored: 0 });
  }
  if (item.type === 'movie') {
    const fresh = await freshStatus(id, 'movie', limitedRequest);
    if (fresh !== 'absent') return fresh;
    // A validated detail response plus independently confirmed empty affiliate
    // feeds is enough even if old URLs return 403. Ambiguous detail is not.
    if (detail === 'unknown') return 'unknown';
  } else {
    let listing, listingError;
    try { listing = await panelEpisodes(id, limitedRequest); }
    catch (error) {
      if (error?.message === 'title-audit-budget') throw error;
      listingError = error;
    }
    const ids = new Set(listing?.ids || []);
    const wholeListingRemoved = detail === 'absent' && listing?.absent;
    if (!wholeListingRemoved) {
      // Even if episode pagination is inaccessible, try known episode IDs.
      // An ordinary link from any feed proves the title should stay visible.
      // A partial inventory never proves that an entire title is gone.
      const completeInventory = Boolean(listing && (detail === 'present' || ids.size));
      for (const g of item.downloads || []) {
        if (uuid.test(g.sourceEpisodeId)) ids.add(g.sourceEpisodeId);
        else if (completeInventory) throw Error('unconfirmed-stored-episode-id');
      }
      if (!ids.size) {
        if (listingError) throw listingError;
        return 'unknown';
      }
      const episodes = [...ids].sort();
      const episodeKey = episodes.join(',');
      if (progress && progress.episodes !== episodeKey) {
        Object.assign(progress, { episodes: episodeKey, nextEpisode: 0, nextStored: 0, started: Date.now() });
      }
      for (let i = progress?.nextEpisode || 0; i < episodes.length; i++) {
        const fresh = await freshStatus(episodes[i], 'episode', limitedRequest);
        if (fresh !== 'absent') return fresh;
        if (progress) progress.nextEpisode = i + 1;
      }
      if (!completeInventory) {
        if (listingError) throw listingError;
        return 'unknown';
      }
    }
  }
  // Old active links protect a title even when its listing was removed.
  // Check all stored links for a conclusive result; large/ambiguous series
  // are deferred rather than hidden based on just a few episode probes.
  const oldLinks = stored(item);
  for (let i = progress?.nextStored || 0; i < oldLinks.length; i++) {
    // mediaStatus catches transport exceptions, so stop BEFORE calling it
    // when the budget is exhausted rather than recording an untested link.
    if (used >= 48 || Date.now() >= deadline) throw Error('title-audit-budget');
    if (await mediaStatus(limitedRequest, oldLinks[i]) === 'healthy') return 'storedHealthy';
    if (progress) progress.nextStored = i + 1;
  }
  return 'absent';
}

// When the upstream metadata endpoints reject a request, independently verify
// the actual ordinary URLs exposed by the app. A 403, timeout or unknown
// alternative still cannot count as deletion. Two all-dead rounds are required.
export function playlistPriority(record, now, reported) {
  // A second independent dead-link check must not wait behind the entire archive.
  if (record?.outcome === 'dead' && !record.hidden && now-record.checkedAt >= DAY/2-600000)
    return reported ? -3 : -2;
  return record?.checkedAt ?? (reported ? -1 : 0);
}

export async function auditDirectLanes(playlists, candidates, records, options) {
  if (!options.maxRequests || !options.canContinue()) return null;
  const first = await auditRejectedSourceLinks(playlists, records, {
    ...options, maxRequests: Math.min(8, options.maxRequests)
  });
  const remaining = options.maxRequests - first.requests;
  if (remaining <= 0 || !options.canContinue()) return first;
  const selected = new Set(playlists.map(keyFor));
  const others = await auditRejectedSourceLinks(candidates.filter(x=>!selected.has(keyFor(x))), records,
    {...options,maxRequests:remaining});
  for (const key of Object.keys(first)) first[key] += others[key];
  return first;
}

export async function auditRejectedSourceLinks(items, records, { now, request, maxRequests, canContinue }) {
  return auditTitleAvailability(items, records, {
    now, limit: 60, maxRequests, linksPerTitle: 80, partialRetryMs: 0, canContinue,
    probe: async url => {
      if (!canContinue()) return 'unknown';
      try { return await mediaStatus(request, url); }
      catch { return 'unknown'; }
    },
  });
}

export async function audit(item, deadline, request) {
  return (await inspect(item, deadline, request)) === 'absent';
}

// All-negative/unauthenticated feeds cannot mass-hide titles. Require a
// positive offered/healthy source response in the SAME sweep before removal.
export async function run({
  now = Date.now(),
  maxTitles = positive(process.env.APARATCHI_AVAILABILITY_TITLES, 260, 1000),
  maxRequests = positive(process.env.APARATCHI_AVAILABILITY_REQUESTS, 1100, 2000),
  durationMs = positive(process.env.APARATCHI_AVAILABILITY_SECONDS, 480, 900) * 1000,
  delayMs = positive(process.env.APARATCHI_AVAILABILITY_DELAY_MS, 300, 3000),
  workers = 4,
} = {}) {
  const file = 'cleanup-state.json', catalog = JSON.parse(await fs.readFile('catalog.json'));
  let state;
  try { state = JSON.parse(await fs.readFile(file)); }
  catch (e) { if (e.code !== 'ENOENT') throw e; state = {}; }
  state.seen ||= {}; state.suspect ||= {}; state.hidden ||= []; state.confirmed ||= {}; state.partial ||= {};
  const syncStateFile = 'sync-state.json';
  let syncState;
  try { syncState = JSON.parse(await fs.readFile(syncStateFile, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; syncState = {}; }
  syncState.titleAvailabilityAudit ||= {};
  const directRecords = syncState.titleAvailabilityAudit;
  const directReserve = Math.min(420, Math.floor(maxRequests * 0.4));
  const sourceMaxRequests = maxRequests - directReserve;
  const deadline = now + durationMs;
  const sourceDeadline = deadline - Math.min(165_000, Math.floor(durationMs * 0.36));
  const limiter = makeLimiter({ deadline, maxRequests, delayMs });
  const items = catalog.items.filter(i => ['movie', 'series'].includes(i.type));
  const publicIndex = JSON.parse(await fs.readFile('catalog-index.json', 'utf8'));
  const visible = new Set(publicIndex.items.map(keyFor));
  const eligible = items.filter(i => stored(i).length && !/--operator$/i.test(i.id) &&
    !/^operator(?:-|$)/i.test(i.contentVariant || '') &&
    (visible.has(keyFor(i)) || i.sourceAvailabilityStatus === 'confirmed-unavailable' || i.availabilityAuditStatus === 'confirmed-unavailable' || state.confirmed[keyFor(i)] || directRecords[keyFor(i)]?.hidden));
  const byAge = (a, b) => (state.seen[keyFor(a)] || 0) - (state.seen[keyFor(b)] || 0);
  const ordered = [...eligible].sort(byAge);
  const due = ordered.filter(i => state.suspect[keyFor(i)]?.first <= now - DAY);
  const iranian = ordered.filter(i => i.type === 'series' && (i.ir || i.countryCodes?.includes('IR') || i.categoryKeys?.includes('iranian-series')));
  const iranianKeys = new Set(iranian.map(keyFor));
  const partial = ordered.filter(i => state.partial[keyFor(i)]);
  const movies = ordered.filter(i => i.type === 'movie');
  // Check a few single-playlist movies even when metadata says "offered".
  // Prioritize playback reports only until a direct response is recorded.
  const playbackReports = new Set(['bfe86030-fdb4-11ee-9339-ef6e279077d8']);
  const playlists = movies.filter(item => {
    const links = stored(item);
    return links.length === 1 && /\.m3u8(?:[?#]|$)/i.test(links[0]);
  }).sort((a,b) => {
    const age = x => playlistPriority(directRecords[keyFor(x)], now, playbackReports.has(x.id));
    return age(a)-age(b);
  }).slice(0,8);
  const batch = [...new Set([...playlists, ...due.slice(0, 48), ...partial.slice(0, 35), ...iranian.slice(0, 120), ...movies.slice(0, 60), ...ordered])].slice(0, maxTitles);
  const results = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (cursor < batch.length && Date.now() < sourceDeadline && !limiter.limited && limiter.requests < sourceMaxRequests) {
      const item = batch[cursor++], key = keyFor(item);
      let outcome = 'unknown', reason;
      const progress = state.partial[key] || {};
      try {
        outcome = await inspect(item, sourceDeadline, limiter.request, progress);
        delete state.partial[key];
      } catch (error) {
        // Only publish fixed diagnostic categories, never exception strings
        // (which may contain authenticated request URLs).
        reason = ['title-audit-budget','non-json-provider-response','provider-response-rejected',
          'unconfirmed-episode-pagination','unconfirmed-episode-id','incomplete-episode-pagination',
          'unconfirmed-stored-episode-id','unconfirmed provider response'].includes(error?.message)
          ? error.message : 'network-or-unrecognized-response';
        if (progress.nextEpisode || progress.nextStored) {
          state.partial[key] = progress;
          outcome = 'partial';
        }
      }
      state.seen[key] = now;
      results.push({ item, key, outcome, reason });
    }
  }));
  // Reserve a separate, bounded direct-link lane for upstream-unknown titles.
  const directCandidates = [...new Set([...playlists,
    ...results.filter(x => ['unknown', 'partial'].includes(x.outcome)).map(x => x.item)])];
  const directBudget = Math.max(0, Math.min(directReserve, maxRequests - limiter.requests));
  const directCanContinue = () => Date.now() < deadline && !limiter.limited && limiter.requests < maxRequests;
  const directBefore = new Map(directCandidates.map(i => [keyFor(i), i.availabilityAuditStatus]));
  const directReport = await auditDirectLanes(playlists, directCandidates, directRecords, {
    now, request: limiter.request, maxRequests: directBudget, canContinue: directCanContinue
  });
  const positiveSource = results.some(x => x.outcome === 'healthy' || x.outcome === 'offered');
  const report = { startedAt: new Date(now).toISOString(), candidates: eligible.length, checked: results.length,
    requests: limiter.requests, throttled: limiter.limited, healthy: 0, storedHealthy: 0, offered: 0, unknown: 0, absent: 0, partial: 0,
    iranianSeries: { candidates: iranian.length, checked: 0, outcomes: {}, samples: [] },
    singlePlaylists: playlists.map(x=>({id:x.id, outcome:directRecords[keyFor(x)]?.outcome || 'pending'})),
    inconclusiveReasons: {}, directLinkFallback: directReport,
    corroboratedSource: positiveSource, suspects: 0, hidden: [], restored: [] };
  let changed = directCandidates.some(i => directBefore.get(keyFor(i)) !== i.availabilityAuditStatus);
  for (const { item, key, outcome, reason } of results) {
    report[outcome]++;
    if (reason) report.inconclusiveReasons[reason] = (report.inconclusiveReasons[reason] || 0) + 1;
    if (iranianKeys.has(key)) {
      report.iranianSeries.checked++;
      report.iranianSeries.outcomes[outcome] = (report.iranianSeries.outcomes[outcome] || 0) + 1;
      report.iranianSeries.samples.push({ id: item.id, name: item.nameFa || item.name, outcome, ...(reason ? {reason} : {}) });
    }
    const signature = sourceAvailabilitySignature(item);
    const prev = state.suspect[key];
    if (outcome === 'healthy' || outcome === 'storedHealthy' || outcome === 'offered') {
      delete state.suspect[key];
      // Only a genuinely healthy media response restores the SAME old links.
      // Changed links automatically invalidate old confirmations at rebuild.
      if ((outcome === 'healthy' || outcome === 'storedHealthy') && (item.sourceAvailabilityStatus === 'confirmed-unavailable' || state.confirmed[key])) {
        delete state.confirmed[key]; delete item.sourceAvailabilityStatus; delete item.sourceAvailabilitySignature;
        report.restored.push(item.id); changed = true;
      }
      continue;
    }
    // Unknowns do not confirm or erase the earlier evidence. A subsequent
    // explicit absence still requires a full day with the same signature.
    if (outcome !== 'absent' || !positiveSource || limiter.limited) continue;
    if (confirmed(prev, signature, now)) {
      if (report.hidden.length >= 30) continue;
      if (item.sourceAvailabilityStatus !== 'confirmed-unavailable' || item.sourceAvailabilitySignature !== signature) {
        item.sourceAvailabilityStatus = 'confirmed-unavailable';
        item.sourceAvailabilitySignature = signature;
        state.confirmed[key] = { signature, at: now };
        report.hidden.push(item.id); changed = true;
      }
      state.confirmed[key] ||= { signature, at: now };
      delete state.suspect[key];
    } else if (prev?.key !== signature) state.suspect[key] = { key: signature, first: now };
  }
  const keys = new Map(items.map(item => [keyFor(item), item]));
  for (const [key, record] of Object.entries(state.confirmed)) {
    const item = keys.get(key);
    if (!item || sourceAvailabilitySignature(item) !== record.signature) delete state.confirmed[key];
  }
  // Keep the state bounded; old IDs and pre-v2 keys aren't needed.
  for (const map of [state.seen, state.suspect, state.partial]) {
    for (const key of Object.keys(map)) if (!keys.has(key)) delete map[key];
  }
  state.hidden = [...state.hidden, ...report.hidden.map(id => ({ id, at: now }))].slice(-100);
  report.suspects = Object.keys(state.suspect).length;
  report.confirmedUnavailable = Object.keys(state.confirmed).length;
  report.finishedAt = new Date().toISOString();
  const before = items.filter(i => i.sourceAvailabilityStatus === 'confirmed-unavailable').length;
  applyAvailability(items, directRecords);
  applySourceAvailability(items, state, directRecords);
  if (items.filter(i => i.sourceAvailabilityStatus === 'confirmed-unavailable').length !== before) changed = true;
  // Include direct-link confirmations in the same report as API removals.
  // Never publish media URLs or authenticated request parameters.
  report.directHidden = [];
  report.directRestored = [];
  for (const item of directCandidates) {
    const key = keyFor(item);
    const wasHidden = directBefore.get(key) === 'confirmed-unavailable';
    const hidden = item.availabilityAuditStatus === 'confirmed-unavailable';
    if (hidden !== wasHidden) {
      changed = true;
      (hidden ? report.directHidden : report.directRestored).push(item.id);
    }
    const sample = report.iranianSeries.samples.find(s => s.id === item.id && item.type === 'series');
    if (sample) {
      sample.directOutcome = directRecords[key]?.outcome || 'pending';
      sample.checkedLinks = directRecords[key]?.offset || 0;
      sample.totalLinks = titleMedia(item).urls.length;
      sample.deadRounds = directRecords[key]?.deadRounds || 0;
      sample.hidden = hidden || item.sourceAvailabilityStatus === 'confirmed-unavailable';
    }
  }
  report.hidden = [...new Set([...report.hidden, ...report.directHidden])];
  report.restored = [...new Set([...report.restored, ...report.directRestored])];
  if (changed) {
    catalog.updatedAt = report.finishedAt;
    await fs.writeFile('catalog.json', JSON.stringify(catalog) + '\n');
  }
  await fs.writeFile(syncStateFile, JSON.stringify(syncState, null, 2) + '\n');
  await fs.writeFile(file, JSON.stringify(state, null, 2) + '\n');
  await fs.writeFile('availability-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();

