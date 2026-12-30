import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, inspect, confirmed, auditRejectedSourceLinks } from '../audit-unavailable.mjs';
import { sourceAvailabilitySignature, applySourceAvailability } from '../title-availability.mjs';

const id='11111111-2222-3333-4444-555555555555';
const ep='aaaa1111-2222-3333-4444-555555555555';
const url='https://cdn.upera.tv/media/x.mp4';
const movie={id,type:'movie',streamUrl:url};
for(const k of ['UPERA_PANEL_TOKEN','UPERA_REF_ID','UPERA_TOKEN']) process.env[k]='test';
const reply=(j,status=200)=>Response.json(j,{status});
const linkReply=links=>reply({data:{links}});
const video=()=>new Response('valid video bytes',{status:206,headers:{'content-type':'video/mp4'}});
const probe=(item,fetcher)=>inspect(item,Date.now()+10000,async(u,opts)=>fetcher(String(u),opts));
function movieRoute(u,{detailStatus=200,links=[],storedStatus=403}={}) {
  if(u===url)return storedStatus===206?video():new Response('',{status:storedStatus});
  if(u.includes('/get/movie/'))return detailStatus===200?reply({data:{movie:{id}}}):reply({message:detailStatus===404?'Movie not found':'ambiguous'},detailStatus);
  return linkReply(links);
}
test('source-first confirmation handles removed media when GitHub is forbidden',async()=>{
  let sourceChecks=0;
  const result=await probe(movie,u=>{if(u.includes('getaffiliatelinks')||u.includes('show_links'))sourceChecks++;return movieRoute(u)});
  assert.equal(result,'absent'); assert.equal(sourceChecks,5);
});
test('explicit removed title with empty feeds vs live stored alternative',async()=>{
  assert.equal(await probe(movie,u=>movieRoute(u,{detailStatus:404})),'absent');
  assert.equal(await probe(movie,u=>movieRoute(u,{detailStatus:404,storedStatus:206})),'storedHealthy');
});
test('a provider-offered link protects a title even with CDN 403',async()=>{
  assert.equal(await probe(movie,u=>movieRoute(u,{links:[{url}]})),'offered');
  assert.equal(await probe(movie,u=>movieRoute(u,{links:[{url}],storedStatus:206})),'healthy');
});
test('ambiguous detail, API authentication errors, malformed shapes and throttles cannot hide',async()=>{
  assert.equal(await probe(movie,u=>movieRoute(u,{detailStatus:400})),'unknown');
  for(const status of [403,429,503]){
    await assert.rejects(probe(movie,u=>u.includes('show_links')?reply({},status):movieRoute(u)));
  }
  await assert.rejects(probe(movie,u=>u.includes('show_links')?reply({data:{unexpected:[]}}):movieRoute(u)));
});
test('one surviving series episode protects the whole series',async()=>{
  const series={id,type:'series',downloads:[{sourceEpisodeId:ep,files:[{url}]}]};
  const outcome=await probe(series,u=>{
    if(u.includes('/get/series/season/'))return reply({data:{season:{data:[{id:ep}],current_page:1,last_page:1,total:1}}});
    if(u.includes('/get/series/'))return reply({data:{series:{id}}});
    if(u===url)return video();
    return linkReply([{url}]);
  });
  assert.equal(outcome,'healthy');
});
test('time and unchanged link signature both required',()=>{
  const p={key:'x',first:100};
  assert.equal(confirmed(p,'x',1000),false);
  assert.equal(confirmed(p,'y',86400100),false);
  assert.equal(confirmed(p,'x',86400100),true);
});
test('source tombstones survive sync but cannot hide replacement links',()=>{
  const item=structuredClone(movie);
  const state={confirmed:{['movie:'+id]:{signature:sourceAvailabilitySignature(item),at:100}}};
  applySourceAvailability([item],state);
  assert.equal(item.sourceAvailabilityStatus,'confirmed-unavailable');
  const next={...movie,streamUrl:url+'?new'};
  applySourceAvailability([next],state);
  assert.equal(next.sourceAvailabilityStatus,undefined);
});
test('explicit 400 removed message requires separate empty source confirmations',async()=>{
  const result=await probe(movie,u=>u.includes('/get/movie/')?reply({message:'Movie removed'},400):movieRoute(u));
  assert.equal(result,'absent');
  assert.equal(await probe(movie,u=>u.includes('/get/movie/')?reply({message:'Movie removed'},400):movieRoute(u,{links:[{url}]})),'offered');
});
test('retired carrier portal and shop links do not protect a removed ordinary title',async()=>{
  const links=[{url:'https://upera.tv/stream/movie/'+id,poster:'https://cdn.upera.tv/poster.jpg'},{url:'https://upera.shop/buy/'+id}];
  assert.equal(await probe(movie,u=>movieRoute(u,{links})),'absent');
  assert.equal(await probe(movie,u=>movieRoute(u,{links:[...links,{url}]})),'offered');
  await assert.rejects(probe(movie,u=>movieRoute(u,{links:[{poster:'https://cdn.upera.tv/poster.jpg'}]})));
});
test('long episode checks resume instead of starting from episode one repeatedly',async()=>{
  const episodes=Array.from({length:12},(_,i)=>'aaaa'+String(i).padStart(4,'0')+'-2222-3333-4444-555555555555');
  const series={id,type:'series',downloads:episodes.map(sourceEpisodeId=>({sourceEpisodeId,files:[{url}]}))};
  const progress={};
  const request=async u=>{
    u=String(u);
    if(u.includes('/get/series/season/'))return reply({data:{season:{data:episodes.map(id=>({id})),current_page:1,last_page:1,total:episodes.length}}});
    if(u.includes('/get/series/'))return reply({data:{series:{id}}});
    if(u===url)return new Response('',{status:403});
    return linkReply([]);
  };
  await assert.rejects(inspect(series,Date.now()+10000,request,progress),/title-audit-budget/);
  assert.ok(progress.nextEpisode>0 && progress.nextEpisode<episodes.length);
  assert.equal(await inspect(series,Date.now()+10000,request,progress),'absent');
});
test('legacy Iranian series with inaccessible public detail still audit verified owner episodes',async()=>{
  const series={id,type:'series',ir:true,downloads:[{sourceEpisodeId:ep,files:[{url}]}]};
  const api=(u,hasLink,hasEpisode=true)=>{
    if(u.includes('/get/series/season/')) return reply({data:{season:{items:hasEpisode?[{id:ep}]:[],currentPage:1,lastPage:1,total:hasEpisode?1:0}}});
    if(u.includes('/get/series/')) return reply({message:'legacy public route'},400);
    if(u===url)return new Response('',{status:403});
    return linkReply(hasLink?[{url}]:[]);
  };
  assert.equal(await probe(series,u=>api(u,false)),'absent');
  assert.equal(await probe(series,u=>api(u,true)),'offered');
  assert.equal(await probe(series,u=>api(u,false,false)),'unknown');
});
test('a budget exhaustion cannot be mistaken for an inspected stored link',async()=>{
  const progress={};
  await assert.rejects(inspect(movie,Date.now()+10000,async u=>{
    if(String(u)===url)throw Error('title-audit-budget');
    return movieRoute(String(u));
  },progress),/title-audit-budget/);
  assert.equal(progress.nextStored,0);
});
test('a failed source feed does not suppress a valid ordinary link from the other feeds',async()=>{
  const result=await probe(movie,u=>u.includes('show_links')?reply({message:'denied'},403):movieRoute(u,{links:[{url}]}));
  assert.equal(result,'offered');
  await assert.rejects(probe(movie,u=>u.includes('show_links')?reply({message:'denied'},403):movieRoute(u)));
});
test('failed series pagination still checks known episodes for positive links, never guesses deletion',async()=>{
  const series={id,type:'series',ir:true,downloads:[{sourceEpisodeId:ep,files:[{url}]}]};
  const api=(u,hasLink)=>{
    if(u.includes('/get/series/season/')) return reply({message:'unconfirmed'},400);
    if(u.includes('/get/series/')) return reply({data:{series:{id}}});
    if(u===url)return new Response('',{status:403});
    return linkReply(hasLink?[{url}]:[]);
  };
  assert.equal(await probe(series,u=>api(u,true)),'offered');
  await assert.rejects(probe(series,u=>api(u,false)));
});
test('subscription acquisition links do not protect a removed free title',async()=>{
  assert.equal(await probe(movie,u=>movieRoute(u,{links:[{url:'https://plus.upera.tv/subscription'}]})),'absent');
});


test('rejected metadata has a direct fallback; two explicit dead rounds hide, 403 never does',async()=>{
  const item=structuredClone(movie), records={};
  const run=(now,status)=>auditRejectedSourceLinks([item],records,{
    now, request:async()=>new Response('',{status}),maxRequests:10,canContinue:()=>true
  });
  const start=Date.now();
  await run(start,404);
  assert.notEqual(item.availabilityAuditStatus,'confirmed-unavailable');
  await run(start+12*60*60*1000,403);
  assert.notEqual(item.availabilityAuditStatus,'confirmed-unavailable');
  await run(start+24*60*60*1000,410);
  assert.notEqual(item.availabilityAuditStatus,'confirmed-unavailable');
  await run(start+36*60*60*1000,410);
  assert.equal(item.availabilityAuditStatus,'confirmed-unavailable');
  await run(start+48*60*60*1000,206);
  // A 206 with unknown MIME is not a trusted recovery; positive video is.
  assert.equal(item.availabilityAuditStatus,'confirmed-unavailable');
  await auditRejectedSourceLinks([item], records, {now:start+60*60*60*1000,request:async()=>video(),maxRequests:10,canContinue:()=>true});
  assert.equal(item.availabilityAuditStatus,undefined);
});

test('playlist response requires actual HLS tags even with an HLS content type',async()=>{
 const streamUrl='https://cdn.upera.tv/film.m3u8';
 for(const [body,expected] of [['<html>Unavailable</html>','unknown'],['#EXTM3U\n#EXTINF:6,\npart.ts','healthy'],['This Video is Not For Streaming','dead']]){
  const records={};
  await auditRejectedSourceLinks([{id,type:'movie',streamUrl}],records,{now:Date.now(),maxRequests:2,canContinue:()=>true,
    request:async()=>new Response(body,{status:200,headers:{'content-type':'application/vnd.apple.mpegurl'}})});
  assert.equal(records['movie:'+id].outcome,expected);
 }
});

test('single HLS gets a bounded slot before long series spend the shared budget',async()=>{
 const {auditDirectLanes}=await import('../audit-unavailable.mjs');
 const film={id,type:'movie',streamUrl:'https://cdn.upera.tv/film.m3u8'};
 const show={id:ep,type:'series',ir:true,downloads:[{files:Array.from({length:80},(_,i)=>({url:'https://cdn.upera.tv/'+i+'.mp4'}))}]};
 const records={}, calls=[];
 const r=await auditDirectLanes([film],[show,film],records,{now:Date.now(),maxRequests:3,canContinue:()=>true,
  request:async u=>{calls.push(String(u));return new Response('',{status:404})}});
 assert.equal(calls[0],film.streamUrl);
 assert.equal(calls.length,3);
 assert.equal(r.requests,3);
 assert.equal(r.checked,2);
 assert.equal(records['movie:'+id].outcome,'dead');
 assert.equal(records['movie:'+id].hidden,false);
});

test('second HLS check gets priority only after the confirmation window',async()=>{
 const {playlistPriority}=await import('../audit-unavailable.mjs');
 const record={outcome:'dead',checkedAt:1000,hidden:false};
 const now=1000+12*3600000;
 assert.ok(playlistPriority(record,now,true)<playlistPriority(undefined,now,false));
 assert.ok(playlistPriority(record,now-3600000,true)>0);
 assert.ok(playlistPriority({...record,hidden:true},now,true)>0);
});
