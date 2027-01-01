// One-time migration. Preserve changes that were reverted between both snapshots.
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readStartup} from './startup-transport.mjs';
import {buildLiveCatalogBaseline,writeResponsiveLiveCatalog} from './client-catalog.mjs';
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const manifest=await read('catalog-manifest.json');
const current=await readStartup('.',manifest);
const original=await read('.release64/catalog-bootstrap.json');
assert.equal(original.clientRevision,'4d2fa818dc13d8cc6b62712c581d1bda5e94ef18315065512b5b09e9b2bd3346');
assert.equal(current.clientRevision,'5ff6dfa5b9e8138ad7918b6a9feb23c8015d751e0388f61ea63131d766e0c6a4');
const key=x=>x.type+':'+x.id;
const old=new Map(original.items.map(t=>[key(t),t]));
const active=new Set(current.items.map(key));
const changed=new Set(await read('scripts/bridge-064-reverts.json'));
for(const k of old.keys()) if(!active.has(k)) changed.add(k);
let equivalent=0;
for(const t of current.items){
  const k=key(t), x=old.get(k);
  if(JSON.stringify(x)===JSON.stringify(t))continue;
  // Only ignore a cosmetic legacy flag when the old immutable detail can be
  // reproduced byte for byte. 0.16.64 has a stable pointer fallback on a 404.
  if(x?.animationClassificationPending===false && t.animationClassificationPending===undefined &&
    JSON.stringify({...x,detailPath:t.detailPath,animationClassificationPending:undefined})===JSON.stringify(t) &&
    /^catalog-items\/[a-f0-9]{12}-[a-f0-9]{12}\.json$/.test(t.detailPath)){
    const row=await read(t.detailPath);
    const pointer=await read(t.detailPath.replace('catalog-items','catalog-stable').replace(/-[a-f0-9]{12}\.json$/,'.json'));
    assert.equal(pointer.detailPath,t.detailPath);
    const fields=Object.entries(row);
    const matches=i=>{
      const copy=Object.fromEntries([...fields.slice(0,i),['animationClassificationPending',false],...fields.slice(i)]);
      const hash=createHash('sha256').update(JSON.stringify(copy,null,2)+'\n').digest('hex').slice(0,12);
      return x.detailPath===t.detailPath.slice(0,-17)+hash+'.json';
    };
    if(matches(fields.length)||fields.some((_,i)=>matches(i))){equivalent++;continue}
  }
  changed.add(k);
}
const seed={...buildLiveCatalogBaseline(current),clientRevision:original.clientRevision,updatedAt:original.updatedAt,
  observedAt:current.updatedAt,changes:Object.fromEntries([...changed].map(k=>[k,[current.updatedAt,current.clientRevision]]))};
await fs.writeFile('catalog-live-v2-baseline.json',JSON.stringify(seed));
const stats=await writeResponsiveLiveCatalog('.',current);
const out=await read('catalog-live-v2.json');
assert.equal(out.baseUpdatedAt,original.updatedAt);
assert.equal(out.clientRevision,manifest.clientRevision);
const joined=new Map([...original.items,...out.upserts].map(t=>[key(t),t]));
assert.deepEqual(out.itemOrder.map(k=>key(joined.get(k))),current.items.map(key));
for(const item of current.items)if(changed.has(key(item)))assert.deepEqual(joined.get(key(item)),item);
console.log({equivalent,...stats,from:original.items.length,to:current.items.length});
