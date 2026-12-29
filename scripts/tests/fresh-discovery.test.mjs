import test from 'node:test';
import assert from 'node:assert/strict';
import {freshRows, freshQueue} from '../fresh-discovery.mjs';
const plan = value => freshQueue(freshRows(value), row=>row.type, row=>row.id==='existing'?{publicationStatus:'published', isAiring:false}:null, row=>row.timestamp||0);
test('section type survives pagination, movies and shows share the budget, repeated episodes cost one lookup',()=>{
 const rows=plan({data:{movies:{data:[{id:'existing'},{id:'movie'}]},series:[{id:'new'}],episodes:[{id:'ep1',series_id:'existing'},{id:'ep2',series_id:'existing'}]}});
 assert.deepEqual(rows.map(x=>[x.type,x.id]),[['movie','movie'],['series','new'],['movie','existing'],['series','existing']]);
});
test('a series without an airing flag still receives episode updates and an orphan cannot be used as a parent',()=>{
 assert.deepEqual(plan([{type:'episode',seriesId:'existing',id:'episode-id'},{type:'episode',id:'orphan'},{id:'unknown'}]),[{type:'series',id:'existing'}]);
});

import {scanBeyondFront} from '../fresh-discovery.mjs';
test('the first twelve pages are supplemented by different bounded pages each run',async()=>{
 const params={front:12,last:17,read:async page=>({currentPage:page,items:[{id:page}]}),canContinue:()=>true};
 const a=await scanBeyondFront(params);
 assert.deepEqual(a.report.pages,[13,14,15]);
 const b=await scanBeyondFront({...params,cursor:a.report.next});
 assert.deepEqual(b.report.pages,[16,17,13]);
 assert.deepEqual(b.items.map(i=>i.id),[16,17,13]);
 const c=await scanBeyondFront({...params,last:14,cursor:90});
 assert.deepEqual(c.report.pages,[13,14]);
});
test('a failed deeper page does not discard verified rows or advance past the failure',async()=>{
 const read=async n=>{if(n===14)throw Error('offline');return {items:[{id:n}]};};
 const r=await scanBeyondFront({front:12,last:29,read,canContinue:()=>true});
 assert.deepEqual(r.items,[{id:13}]);
 assert.equal(r.report.next,14);
 assert.equal(r.report.failedPage,14);
});

import vm from 'node:vm';
import fs from 'node:fs';
test('archive and regular runs share the rotating pages but always revisit the latest titles',async()=>{
 const code=fs.readFileSync(new URL('../sync-upera.mjs',import.meta.url),'utf8');
 const start=code.indexOf('async function collectRecentPageCandidates(');
 const end=code.indexOf('function movieHasUsableMedia',start);
 const state={};
 for(const [mode,front,deepStart] of [['NORMAL',12,13],['ARCHIVE',2,16],['NORMAL',12,19]]){
  const read=[];
  const fetchPage=async page=>{read.push(page);return {currentPage:page,lastPage:32,items:[{id:'m'+page}]};};
  const ctx={state,effectiveSyncMode:mode,stats:{recentMoviePagesScanned:0,additionalFeed:{}},scanBeyondFront,
    dedupeCandidates:rows=>rows,positiveInt:Number,fetchMoviePage:fetchPage,fetchSeriesPage:fetchPage,
    runTimeBudgetReached:()=>false, rememberError:assert.fail};
  const collect=vm.runInNewContext(code.slice(start,end)+';collectRecentPageCandidates',ctx);
  const rows=await collect('movie',front);
  assert.equal(rows[0].id,'m1');
  assert.equal(rows.length,front+3);
  assert.deepEqual(read.slice(-3),[deepStart,deepStart+1,deepStart+2]);
 }
});
