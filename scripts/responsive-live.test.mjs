import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {writeResponsiveLiveCatalog} from './client-catalog.mjs';

test('v2 sends only cumulative changes and preserves old clients and all identities', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aparatchi-live-test-'));
  const original = {clientRevision:'a',updatedAt:'2026-09-13T00:00:00Z',items:[
    {id:'a',type:'movie',name:'A'}, {id:'a--operator',type:'movie',name:'A'},
  ]};
  await fs.writeFile(path.join(root,'catalog-live.json'), 'legacy untouched');
  const first = await writeResponsiveLiveCatalog(root, original);
  assert.equal(first.upsertCount,0);
  const next = {...original,clientRevision:'b',updatedAt:'2026-09-13T01:00:00Z',items:[
    {id:'b',type:'series',name:'B'}, {...original.items[0],name:'Updated'}, original.items[1],
  ]};
  assert.equal((await writeResponsiveLiveCatalog(root,next)).upsertCount,2);
  const reverted = {...next,clientRevision:'c',items:[next.items[0],...original.items]};
  await writeResponsiveLiveCatalog(root,reverted);
  const delta = JSON.parse(await fs.readFile(path.join(root,'catalog-live-v2.json'),'utf8'));
  assert.deepEqual(delta.itemOrder,['series:b','movie:a','movie:a--operator']);
  assert.equal(delta.upserts.find(i=>i.id==='a').name,'A');
  assert.equal(delta.baseClientRevision,'a');
  assert.equal(delta.baseUpdatedAt,original.updatedAt);
  assert.equal(await fs.readFile(path.join(root,'catalog-live.json'),'utf8'),'legacy untouched');
});

test('v2 drops only the oldest change group on overflow', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aparatchi-live-rotate-'));
  const pad = 'x'.repeat(2000);
  const items = (n, tag) => Array.from({length: n}, (_, i) => ({id: `i${i}`, type: 'movie', name: tag + pad}));
  await writeResponsiveLiveCatalog(root, {clientRevision: 'a', updatedAt: '2026-09-13T00:00:00Z', items: items(10, 'old')});
  const retained = await writeResponsiveLiveCatalog(root, {clientRevision: 'b', updatedAt: '2026-10-01T00:00:00Z', items: items(1000, 'new')});
  assert.equal(retained.upsertCount, 1000);
  const rotated = await writeResponsiveLiveCatalog(root, {clientRevision: 'c', updatedAt: '2026-11-01T00:00:00Z', items: items(3000, 'new')});
  assert.equal(rotated.upsertCount, 2000);
  assert.ok(rotated.bytes <= 5 * 1024 * 1024);
  const delta = JSON.parse(await fs.readFile(path.join(root, 'catalog-live-v2.json'), 'utf8'));
  assert.equal(delta.baseClientRevision, 'b');
  assert.equal(delta.baseUpdatedAt, '2026-10-01T00:00:00Z');
  const map = new Map(items(1000, 'new').map(x => ['movie:'+x.id,x]));
  for(const x of delta.upserts) map.set('movie:'+x.id,x);
  assert.deepEqual(delta.itemOrder.map(k=>map.get(k)),items(3000, 'new'));
});

test('offline across deletion, restoration, reorder and multiple changes',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'live-window-'));
  const a={type:'movie',id:'a'}, b={type:'movie',id:'b'}, c={type:'series',id:'c'};
  const versions=[[a,b],[b],[c,b],[c,a],[{...c,name:'new'},a]];
  for(const [i,items] of versions.entries()){
    await writeResponsiveLiveCatalog(root,{items,updatedAt:new Date(1e12+i*1000).toISOString(),clientRevision:String(i)});
  }
  const live=JSON.parse(await fs.readFile(path.join(root,'catalog-live-v2.json')));
  for(const base of versions){
    const map=new Map([...base,...live.upserts].map(x=>[x.type+':'+x.id,x]));
    assert.deepEqual(live.itemOrder.map(k=>map.get(k)),versions.at(-1));
  }
  await assert.rejects(writeResponsiveLiveCatalog(root,{items:[a,a],updatedAt:new Date().toISOString(),clientRevision:'x'}),/duplicate/);
});

test('empty first discovery can initialize but cannot erase a populated feed',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'live-empty-'));
  const push=(i,items)=>writeResponsiveLiveCatalog(root,{items,clientRevision:String(i),updatedAt:new Date(1e12+i*1000).toISOString()});
  await push(0,[]);
  await push(1,[{id:'a',type:'movie'}]);
  await assert.rejects(push(2,[]),/erase/);
});
