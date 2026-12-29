import { createHash } from 'node:crypto';

const DIRECT = /^https?:\/\/[^\s]+\.(?:mp4|m3u8|m4v|mov|webm|mkv)(?:[?#].*)?$/i;
const HALF_DAY = 12 * 60 * 60 * 1000;
const WEEK = 7 * 24 * 60 * 60 * 1000;
const fingerprint = urls => createHash('sha256').update(JSON.stringify(urls)).digest('hex');
const keyFor = item => `${item.type}:${item.id}`;

// A title is only confirmed dead when every known direct playable/download
// alternative is dead. Operator/portal links cannot be judged from CI.
export function titleMedia(item) {
  const values = [item?.streamUrl, ...(item?.downloads || []).flatMap(group =>
    [group?.streamUrl, ...(group?.files || []).filter(file => !/purchase|paid/i.test(String(file?.mode || ''))).map(file => file?.url)]
  )].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim());
  const urls = [...new Set(values.filter(url => DIRECT.test(url)))].sort();
  const unknownAlternative = values.some(url => !DIRECT.test(url)) ||
    Boolean(item?.operatorOnly || item?.operatorAccess) ||
    (item?.downloads || []).some(group => (group?.files || []).some(file => /^operator-/.test(String(file?.mode || ''))));
  return { urls, unknownAlternative, fingerprint: fingerprint(urls) };
}

export async function probeMedia(url, fetcher = fetch) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetcher(url, { method: 'GET', redirect: 'follow', signal: controller.signal,
      headers: { Range: 'bytes=0-2047', Accept: '*/*' } });
    const status = response.status;
    const type = response.headers?.get('content-type') || '';
    if (status === 404 || status === 410) {
      try { await response.body?.cancel(); } catch {}
      return 'dead';
    }
    const successful = status === 200 || status === 206;
    const provider = /(^|\.)(upera\.tv|upera\.ir|upera\.net)$/i.test(new URL(url).hostname);
    // Upera sometimes returns a short explicit deletion message with HTTP
    // 200. Inspect only a bounded prefix, never download the whole video.
    if (successful && provider && response.body && (!type || /text\/plain|octet-stream/i.test(type))) {
      const reader = response.body.getReader();
      try {
        const parts = []; let size = 0;
        while (size < 128) {
          const { value, done } = await reader.read();
          if (done) {
            const message = Buffer.concat(parts).toString().trim();
            if (/^This Video is Not For Streaming[.!]?$/i.test(message)) return 'dead';
            if (/^#EXTM3U/.test(message)) return 'healthy';
            return 'unknown';
          }
          size += value.length;
          if (size >= 128) return /octet-stream/i.test(type) ? 'healthy' : 'unknown';
          parts.push(Buffer.from(value));
        }
      } finally { await reader.cancel().catch(() => {}); }
    }
    try { await response.body?.cancel(); } catch {}
    // Other text or API error documents are not proof of playable media.
    if (successful && !/text\/|application\/json/i.test(type)) return 'healthy';
    return 'unknown';
  } catch { return 'unknown'; }
  finally { clearTimeout(timeout); }
}

export function updateAvailability(previous, media, statuses, now) {
  const same = previous?.fingerprint === media.fingerprint;
  const old = same ? previous : {};
  const next = { ...old, fingerprint: media.fingerprint, checkedAt: now };
  if (statuses.includes('healthy')) return { ...next, offset: 0, deadRounds: 0, firstDeadAt: 0, hidden: false, outcome: 'healthy' };
  if (!statuses.length || statuses.some(status => status !== 'dead') || media.unknownAlternative) {
    return { ...next, offset: 0, deadRounds: 0, firstDeadAt: 0, hidden: Boolean(old.hidden && !media.unknownAlternative), outcome: 'unknown' };
  }
  next.offset = (old.offset || 0) + statuses.length;
  next.outcome = 'suspect';
  if (next.offset >= media.urls.length) {
    next.offset = 0;
    if (!old.lastDeadAt || now - old.lastDeadAt >= HALF_DAY - 600000) {
      next.deadRounds = (old.deadRounds || 0) + 1;
      next.firstDeadAt = old.firstDeadAt || now;
      next.lastDeadAt = now;
    }
    next.hidden = Boolean(old.hidden || (next.deadRounds >= 2 && now - next.firstDeadAt >= HALF_DAY - 600000));
    next.outcome = next.hidden ? 'hidden' : 'dead';
  }
  return next;
}

export function sourceAvailabilitySignature(item) {
  const urls = [...new Set([item.streamUrl, ...(item.downloads || []).flatMap(g => [g.streamUrl, ...(g.files || []).map(f => f.url)])].filter(Boolean))].sort();
  return createHash('sha256').update(JSON.stringify([item.type, item.sourceContentId, urls, item.downloads?.map(g => g.sourceEpisodeId)])).digest('hex');
}
export function applyAvailability(items, records) {
  for (const item of items) {
    const record = records[keyFor(item)];
    if (item.sourceAvailabilityStatus === 'confirmed-unavailable' &&
        item.sourceAvailabilitySignature !== sourceAvailabilitySignature(item)) {
      delete item.sourceAvailabilityStatus;
      delete item.sourceAvailabilitySignature;
    }
    if (!record) continue;
    const media = titleMedia(item);
    const matching = record.fingerprint === media.fingerprint && !media.unknownAlternative;
    if (matching && record.hidden) item.availabilityAuditStatus = 'confirmed-unavailable';
    else {
      delete item.availabilityAuditStatus;
      if (matching && record.outcome === 'healthy') {
        if (item.mediaAuditStatus === 'confirmed-unavailable') item.mediaAuditStatus = 'ok';
        delete item.sourceAvailabilityStatus;
        delete item.sourceAvailabilitySignature;
      }
    }
  }
}

export async function auditTitleAvailability(items, records, { now = Date.now(), limit = 100, maxRequests = 200, linksPerTitle = 4, partialRetryMs = HALF_DAY, canContinue = () => true, probe = probeMedia } = {}) {
  const report = { candidates: 0, checked: 0, healthy: 0, dead: 0, unknown: 0, hidden: 0, recovered: 0, requests: 0 };
  const eligible = items.flatMap(item => {
    if (!item?.id || !['movie', 'series'].includes(item.type)) return [];
    const key = keyFor(item), media = titleMedia(item), record = records[key];
    if (!media.urls.length || media.unknownAlternative) return [];
    const same = record?.fingerprint === media.fingerprint;
    const retry = record?.offset > 0 ? partialRetryMs : record?.outcome === 'healthy' ? WEEK : record?.outcome === 'unknown' ? HALF_DAY : HALF_DAY - 600000;
    if (same && now - record.checkedAt < retry) return [];
    return [{ item, key, media, record: same ? record : undefined }];
  });
  report.candidates = eligible.length;
  const byAge = (a,b) => (a.record?.checkedAt || 0) - (b.record?.checkedAt || 0);
  // Reserve a lane for Iranian series, without starving the rest of the archive.
  // In the dedicated audit finish already verified portions first. Promote any
  // record waiting more than a day so long series cannot be starved.
  const remaining = e => e.media.urls.length - (e.record?.offset || 0);
  const priority = e => !e.record || now - e.record.checkedAt >= 2 * HALF_DAY ? 0
    : e.record.hidden ? 3 : e.record.deadRounds ? 1 : 2;
  const byProgress = (a,b) => priority(a) - priority(b) || remaining(a) - remaining(b) || byAge(a,b);
  const iranian = eligible.filter(e => e.item.type === 'series' && (e.item.ir || e.item.categoryKeys?.includes('iranian-series'))).sort(partialRetryMs === 0 ? byProgress : byAge);
  const others = eligible.filter(e => !iranian.includes(e)).sort(byAge);
  const selected = [...iranian.slice(0, 24), ...others, ...iranian.slice(24)].slice(0, limit);
  // Small parallel batches. For very long series, carry the verified-dead
  // offset forward between executions instead of declaring the title dead
  // based on a single episode.
  for (let i = 0; i < selected.length && report.requests < maxRequests && canContinue(); i += 8) {
    const batch = selected.slice(i, i + 8);
    const work = batch.flatMap(entry => {
      const offset = entry.record?.offset || 0;
      const urls = entry.media.urls.slice(offset, offset + Math.min(linksPerTitle, maxRequests - report.requests));
      report.requests += urls.length;
      return urls.length ? [{ ...entry, urls }] : [];
    });
    const results = await Promise.all(work.map(async entry => {
      const statuses = [];
      for (const url of entry.urls) {
        const status = await probe(url);
        statuses.push(status);
        if (status !== 'dead') break;
      }
      return { entry, statuses };
    }));
    for (const { entry, statuses } of results) {
      const result = updateAvailability(entry.record, entry.media, statuses, now);
      records[entry.key] = result;
      report.checked++;
      if (result.outcome === 'healthy') report.healthy++;
      else if (result.outcome === 'unknown') report.unknown++;
      else report.dead++;
      if (result.hidden) report.hidden++;
      if (entry.record?.hidden && !result.hidden && result.outcome === 'healthy') report.recovered++;
    }
  }
  applyAvailability(items, records);
  return report;
}

/** Reapply verified source tombstones after any sync/enrichment replaces an
 * item. A changed link fingerprint never inherits old removal evidence. */
export function applySourceAvailability(items, sourceState = {}, directRecords = {}) {
  for (const item of items) {
    const record = sourceState?.confirmed?.[keyFor(item)];
    if (!record || record.signature !== sourceAvailabilitySignature(item)) continue;
    const direct = directRecords[keyFor(item)];
    const media = titleMedia(item);
    if (direct?.outcome === 'healthy' && direct.fingerprint === media.fingerprint &&
        direct.checkedAt >= record.at) {
      delete item.sourceAvailabilityStatus;
      delete item.sourceAvailabilitySignature;
      continue;
    }
    item.sourceAvailabilityStatus = 'confirmed-unavailable';
    item.sourceAvailabilitySignature = record.signature;
  }
}

