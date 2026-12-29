import fs from 'node:fs/promises';
import path from 'node:path';
const target = path.resolve(process.argv[2] || '/tmp/aparatchi-public');
const roots = ['catalog-manifest.json','catalog-index.json','catalog-bootstrap.json','catalog-live.json','catalog-live-v2.json','catalog-items','catalog-stable','assets'];
// Only generated client files and images. No source code, raw canonical DB, reports,
// caches, Git history, credentials, or configuration files enter the public site.
const credentials = ['UPERA_TOKEN','UPERA_PANEL_TOKEN','TMDB_READ_ACCESS_TOKEN','TMDB_BEARER_TOKEN'].map(k => process.env[k] || '').filter(v => v.length >= 8);
let bytes=0, count=0;
async function copy(relative) {
  const stat=await fs.lstat(relative);
  if(stat.isSymbolicLink()) throw Error('Unexpected symlink in public output');
  if(stat.isDirectory()) {
    for(const child of await fs.readdir(relative)) await copy(path.join(relative,child));
    return;
  }
  if(!stat.isFile()) return;
  if(relative.startsWith('assets'+path.sep) ? !/\.(?:png|jpe?g|webp|gif|avif)$/i.test(relative) : !/\.json$/i.test(relative)) return;
  const data=await fs.readFile(relative);
  if(relative.endsWith('.json') && credentials.some(v=>data.includes(Buffer.from(v)))) throw Error('Credential detected in client JSON; public publication refused');
  bytes+=data.length;count++;
  if(bytes>900*1024*1024) throw Error('Static output exceeds 900 MiB safety budget; use scalable object storage instead');
  const dest=path.join(target,relative);
  await fs.mkdir(path.dirname(dest),{recursive:true});
  await fs.writeFile(dest,data);
}
const manifest=JSON.parse(await fs.readFile('catalog-manifest.json','utf8'));
for(const name of ['catalog-index.json','catalog-bootstrap.json','catalog-live-v2.json']) {
  const data=JSON.parse(await fs.readFile(name,'utf8'));
  if(data.clientRevision!==manifest.clientRevision) throw Error('Inconsistent client revision: '+name);
}
if(manifest.bootstrapParts) roots.push('catalog-parts');
for(const name of roots) await copy(name);
await fs.writeFile(path.join(target,'.nojekyll'),'');
console.log(JSON.stringify({publicFiles:count,publicBytes:bytes,clientRevision:manifest.clientRevision}));
