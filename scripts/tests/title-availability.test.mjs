import test from 'node:test';
import assert from 'node:assert/strict';
import { titleMedia, updateAvailability, applyAvailability, auditTitleAvailability, probeMedia } from '../title-availability.mjs';
const a = 'https://media.example/a.mp4', b = 'https://media.example/b.mp4';
const series = { id: 'ir1', type:'series', ir: true, downloads: [{files:[{url:a},{url:b}]}] };
const T = 1800000000000, H = 3600000;
test('all alternatives must be dead and two spaced sweeps required; recovery automatic', async () => {
  const item = structuredClone(series), records = {};
  await auditTitleAvailability([item], records, { now:T, probe:async ()=>'dead' });
  assert.equal(item.availabilityAuditStatus, undefined);
  await auditTitleAvailability([item], records, { now:T+12*H, probe:async ()=>'dead' });
  assert.equal(item.availabilityAuditStatus, 'confirmed-unavailable');
  await auditTitleAvailability([item], records, { now:T+24*H, probe:async url=>url===a?'dead':'healthy' });
  assert.equal(item.availabilityAuditStatus, undefined);
});
test('timeout, connection/rate errors and a healthy alternate never hide a title', async () => {
  const item = structuredClone(series), records = {};
  for(let i=0;i<5;i++) await auditTitleAvailability([item],records,{now:T+i*12*H,probe:async url=>url===a?'dead':'unknown'});
  assert.equal(item.availabilityAuditStatus, undefined);
  assert.equal(records['series:ir1'].deadRounds,0);
});
test('operator link is not deleted based on a public runner probe', async () => {
  const item = structuredClone(series); item.downloads[0].files.push({url:'https://upera.tv/stream/episode/123',mode:'operator-play'});
  assert.equal(titleMedia(item).unknownAlternative,true);
  const records = {};
  await auditTitleAvailability([item],records,{now:T,probe:async()=>{throw new Error('must not probe');}});
  assert.equal(item.availabilityAuditStatus,undefined);
});
test('changed links restore a title to eligibility instead of carrying obsolete deletion evidence', () => {
  const item=structuredClone(series), media=titleMedia(item);
  const one=updateAvailability(undefined,media,['dead','dead'],T);
  const two=updateAvailability(one,media,['dead','dead'],T+12*H);
  const records={'series:ir1':two};
  applyAvailability([item],records);assert.equal(item.availabilityAuditStatus,'confirmed-unavailable');
  item.downloads[0].files.push({url:'https://media.example/new.mp4'});
  applyAvailability([item],records);assert.equal(item.availabilityAuditStatus,undefined);
});
test('full sweep of a long series is required before first dead round', () => {
  const item=structuredClone(series);
  item.downloads[0].files = Array.from({length:10},(_,i)=>({url:`https://media.example/${i}.mp4`}));
  const media=titleMedia(item);
  const p=updateAvailability(undefined,media,['dead','dead','dead','dead'],T);
  assert.equal(p.offset,4);assert.equal(p.hidden,undefined);
  const q=updateAvailability(p,media,['healthy'],T+12*H);
  assert.equal(q.offset,0);assert.equal(q.hidden,false);
});
test('HTTP 404 and 410 only are deletion evidence, 200 HTML unknown',async()=>{
  for(const [status,type,want] of [[404,'text/html','dead'],[410,'','dead'],[403,'','unknown'],[429,'','unknown'],[503,'','unknown'],[200,'text/html','unknown'],[206,'video/mp4','healthy']]){
    assert.equal(await probeMedia(a,async()=>({status,headers:new Map([['content-type',type]])})),want);
  }
});
test('Upera explicit short removed-video response is deletion evidence, not playable',async()=>{
  assert.equal(await probeMedia('https://cdn.upera.tv/x.mp4', async()=>new Response('This Video is Not For Streaming',{status:200,headers:{'content-type':'text/plain'}})), 'dead');
  assert.equal(await probeMedia('https://cdn.upera.tv/x.mp4', async()=>new Response('Temporary error',{status:200,headers:{'content-type':'text/plain'}})), 'unknown');
});
