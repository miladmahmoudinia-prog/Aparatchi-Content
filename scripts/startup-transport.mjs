import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const ENTRY_LIMIT = 14 * 1024 * 1024;
const PART_SIZE = 1024 * 1024;
const digest = text => createHash('sha256').update(text).digest('hex');

// The compatibility file is a projection. The new transport always preserves
// the whole logical document, even a single episode array larger than a part.
export function packageStartup(bootstrap, raw) {
  const size = Buffer.byteLength(raw);
  if (size <= 12 * PART_SIZE) return { entry: raw, files: [] };
  const id = digest(raw);
  const bytes = Buffer.from(raw);
  const files = [];
  for (let start = 0; start < size;) {
    let end = Math.min(start + PART_SIZE, size);
    while (end < size && (bytes[end] & 0xc0) === 0x80) end--;
    const index = files.length;
    const text = bytes.toString('utf8', start, end);
    const body = JSON.stringify({ id, index, text });
    if (Buffer.byteLength(body) > ENTRY_LIMIT) throw Error('Oversized startup part');
    files.push({ name: id + '-' + index + '.json', body });
    start = end;
  }
  const bootstrapParts = { id, count: files.length, chars: raw.length };
  let entry = raw;
  if (size > ENTRY_LIMIT) {
    const items = bootstrap.items.map(({ people, overview, ...row }) => {
      if (row.type === 'series' && row.downloads?.length > 1) {
        row.downloads = [row.downloads.reduce((a,b) =>
          (b.seasonNumber || 1) > (a.seasonNumber || 1) ||
          ((b.seasonNumber || 1) === (a.seasonNumber || 1) && +b.episodeNumber > +a.episodeNumber) ? b : a)];
      }
      return row;
    });
    entry = JSON.stringify({ ...bootstrap, items });
    if (Buffer.byteLength(entry) > ENTRY_LIMIT) {
      // Old clients must reject an incomplete archive instead of caching a sample.
      entry = JSON.stringify({ clientRevision: bootstrap.clientRevision, bootstrapParts });
    }
  }
  if (Buffer.byteLength(entry) > ENTRY_LIMIT) throw Error('Invalid startup descriptor');
  return { entry, files, bootstrapParts };
}

export async function readStartup(root, manifest) {
  const entry = await fs.readFile(path.join(root, 'catalog-bootstrap.json'), 'utf8');
  if (Buffer.byteLength(entry) >= 16 * PART_SIZE) throw Error('Oversized startup entry');
  if (!manifest.bootstrapParts) return JSON.parse(entry);
  const { id, count, chars } = manifest.bootstrapParts;
  if (!/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(count) || count < 1) throw Error('Invalid startup manifest');
  const chunks = [];
  for (let i = 0; i < count; i++) {
    const part = await fs.readFile(path.join(root, 'catalog-parts', id + '-' + i + '.json'), 'utf8');
    if (Buffer.byteLength(part) > ENTRY_LIMIT) throw Error('Oversized startup file');
    const data = JSON.parse(part);
    if (data.id !== id || data.index !== i || typeof data.text !== 'string') throw Error('Wrong startup part');
    chunks.push(data.text);
  }
  const raw = chunks.join('');
  if (raw.length !== chars || digest(raw) !== id) throw Error('Corrupt startup parts');
  const result = JSON.parse(raw);
  if (result.clientRevision !== manifest.clientRevision || result.items.length !== manifest.bootstrapItemCount)
    throw Error('Incomplete startup catalog');
  return result;
}

export async function writeParts(root, artifacts, writeIfChanged) {
  const dir = path.join(root, 'catalog-parts');
  await fs.mkdir(dir, {recursive:true});
  const keep = new Set();
  for (const { name, body } of artifacts.startupFiles) {
    keep.add(name);
    await writeIfChanged(path.join(dir, name), body);
  }
  await readStartup(root, artifacts);
  for (const name of await fs.readdir(dir)) {
    if (/^[a-f0-9]{64}-[0-9]+\.json$/.test(name) && !keep.has(name)) await fs.unlink(path.join(dir,name));
  }
}
