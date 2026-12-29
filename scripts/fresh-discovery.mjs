// Some feeds return typed arrays, others nest untyped rows under a section.
// Carry the section through pagination wrappers, never infer a movie from a bare id.
export function freshRows(value, kind = '', depth = 0) {
  if (!value || depth > 7 || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(x => freshRows(x, kind, depth + 1));
  if ((value.id || value.t_id || value.series_id || value.seriesId) &&
      (value.type || value.f_type || kind || value.series_id || value.seriesId)) {
    const type = value.type || value.f_type || kind || 'episode';
    return [{ ...value, type }];
  }
  const sections = { movies:'movie', series:'series', episodes:'episode' };
  return ['data','items','titles','movies','series','episodes','offer','results'].flatMap(key =>
    freshRows(value[key], sections[key] || kind, depth + 1));
}

// One detail lookup per parent even when a whole season is announced together.
// The detail endpoint remains the authority for playable episodes and publication.
export function freshQueue(rows, detect, existing, timestamp) {
  const unique = new Map();
  for (const row of rows) {
    const kind = detect(row);
    if (!['movie','series','episode'].includes(kind)) continue;
    const type = kind === 'episode' ? 'series' : kind;
    const id = kind === 'episode' ? row.series_id || row.seriesId || row.t_id : row.id || row.t_id;
    if (!id) continue;
    const key = type + ':' + id;
    const time = timestamp(row);
    const previous = unique.get(key);
    if (previous && previous.time >= time) continue;
    const candidate = kind === 'episode' ? {type,id} : {...row,type,id};
    unique.set(key, {candidate, time});
  }
  const lists = { movie:[], series:[] };
  for (const item of unique.values()) {
    item.newTitle = !existing(item.candidate, item.candidate.type);
    lists[item.candidate.type].push(item);
  }
  for (const list of Object.values(lists)) list.sort((a,b) => Number(b.newTitle)-Number(a.newTitle) || b.time-a.time);
  const queue = [];
  for (let i=0; i<Math.max(lists.movie.length,lists.series.length); i++) {
    if (lists.movie[i]) queue.push(lists.movie[i].candidate);
    if (lists.series[i]) queue.push(lists.series[i].candidate);
  }
  return queue;
}
