import fs from 'node:fs/promises';
import {sourceAvailabilitySignature, applyAvailability} from './title-availability.mjs';
import {pathToFileURL} from 'node:url';
const DAY=86400000, publicApi='https://seeko.film/api/v1/ghost/get/', panel='https://panel-api.upera.tv/api/v1/owner/';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const unknown=()=>{throw Error('unconfirmed')};
const check=x=>x||unknown();
export function stored(item){return [...new Set([item.streamUrl,...(item.downloads||[]).flatMap(g=>[g.streamUrl,...(g.files||[]).map(f=>f.url)])].filter(Boolean))].sort()}
export function confirmed(previous,key,now){return previous?.key===key && Number.isFinite(previous.first) && now-previous.first>=DAY}
async function request(url,opts={}){return fetch(url,{...opts,redirect:'error',signal:AbortSignal.timeout(4500)})}
const headers={Accept:'application/json'};
async function json(url,opts){const r=await request(url,opts);check(r.ok && r.headers.get('content-type')?.includes('json'));const j=await r.json();check(j && j.success!==false && !j.error);return j}
async function panelJson(route,method='GET'){const token=check(process.env.UPERA_PANEL_TOKEN);return json(panel+route,{method,headers:{...headers,Authorization:/^Bearer /i.test(token)?token:'Bearer '+token}})}
async function deadUrl(raw){const u=new URL(raw);if(u.protocol!=='https:'||!/(^|\.)(upera\.tv|upera\.ir|upera\.net)$/i.test(u.hostname))return false;
 const r=await request(u,{headers:{Range:'bytes=0-2047'}});if([404,410].includes(r.status)){await r.body?.cancel();return true}
 if(!r.ok||!r.body){await r.body?.cancel();return false}const reader=r.body.getReader();try{let parts=[],n=0;while(n<128){const {value,done}=await reader.read();if(done)return /^This Video is Not For Streaming[.!]?$/i.test(Buffer.concat(parts).toString().trim());n+=value.length;if(n>=128)return false;parts.push(value)}return false}finally{await reader.cancel().catch(()=>{})}}
// Reject unknown payload shapes rather than interpreting them as an empty link set.
function linkRows(j){const a=j?.data?.links??j?.links??j?.data;check(Array.isArray(a));return a.map(row=>check(typeof row==='string'?row:row?.link||row?.url))}
async function freshDead(id,type,deadline){const routes=[()=>panelJson('show_links/'+type+'/'+id)];for(const traffic of [0,1])for(const free of [false,true])routes.push(()=>{const q=new URLSearchParams({id,type,traffic:String(traffic),ref:check(process.env.UPERA_REF_ID),token:check(process.env.UPERA_TOKEN)});if(free)q.set('free','1');return json(publicApi+'getaffiliatelinks?'+q,{method:'POST',headers})});
 for(const route of routes){check(Date.now()<deadline);for(const link of linkRows(await route())){check(Date.now()<deadline);if(!await deadUrl(link))return false}}return true}
export async function audit(item,deadline){const id=String(item.sourceContentId||item.id).replace(/--operator$/,'');check(uuid.test(id));const urls=stored(item);for(const url of urls){check(Date.now()<deadline);if(!await deadUrl(url))return false}
 const detail=await request(publicApi+item.type+'/'+id+(item.type==='series'?'?affiliate=1':''),{headers});check(detail.headers.get('content-type')?.includes('json'));const j=await detail.json();if([404,410].includes(detail.status)&&/^(movie|series|title) (not found|removed)\.?$/i.test(j?.message||''))return true;
 check(detail.ok && !j.error && j.success!==false);const data=j?.data??j;const record=data?.[item.type]??data?.[item.type+'s']??data;check(String((Array.isArray(record)?record[0]:record)?.id)===id);if(item.type==='movie')return freshDead(id,'movie',deadline);
 const ids=new Set();let page=1,last;do{check(Date.now()<deadline);const j=await panelJson('get/series/season/'+id+'?page='+page,'POST');const p=j?.data?.season??j?.data;check(Array.isArray(p?.data)&&Number(p.current_page)===page&&Number.isInteger(Number(p.last_page))&&Number(p.last_page)>=page&&Number.isInteger(p.total)&&p.total>=0);last=Number(p.last_page);for(const row of p.data){check(uuid.test(row?.id));ids.add(row.id)}if(page===last)check(ids.size===p.total);page++}while(page<=last);
 for(const g of item.downloads||[]){check(uuid.test(g.sourceEpisodeId));ids.add(g.sourceEpisodeId)}for(const ep of ids){check(Date.now()<deadline);if(!await freshDead(ep,'episode',deadline))return false}return true}
export async function run(){
 const file='cleanup-state.json',catalog=JSON.parse(await fs.readFile('catalog.json'));let state;
 try{state=JSON.parse(await fs.readFile(file))}catch(e){if(e.code!=='ENOENT')throw e;state={seen:{},suspect:{},removed:[]}}
 state.seen ||= {}; state.suspect ||= {}; state.removed ||= []; state.hidden ||= [];
 const now=Date.now(),deadline=now+90000;
 const items=catalog.items.filter(i=>['movie','series'].includes(i.type));
 const byAge=(a,b)=>(state.seen[a.id]||0)-(state.seen[b.id]||0);
 const ordered=[...items].sort(byAge);
 const iranian=ordered.filter(i=>i.type==='series'&&(i.ir||i.categoryKeys?.includes('iranian-series')));
 const due=ordered.filter(i=>state.suspect[i.id]?.first<=now-DAY);
 // Give the known Iranian-series problem a reserved lane before the broad
 // archive rotation. Source checks are still bounded to the existing job.
 const batch=[...new Set([...due.slice(0,6),...iranian.slice(0,12),...ordered])];
 let changed=false,checked=0;const hidden=[];
 for(const item of batch){
   if(Date.now()>=deadline||checked>=48||hidden.length>=12)break;
   state.seen[item.id]=now;checked++;
   let dead=false;try{dead=await audit(item,deadline)}catch{/* network/shape/budget errors are not removal evidence */}
   if(!dead){delete state.suspect[item.id];continue}
   const key=sourceAvailabilitySignature(item),prev=state.suspect[item.id];
   if(confirmed(prev,key,now)){
     if(item.sourceAvailabilityStatus!=='confirmed-unavailable'||item.sourceAvailabilitySignature!==key){
       // Retain full credits, metadata and link history for restoration; only
       // the generated public catalog excludes confirmed unavailable titles.
       item.sourceAvailabilityStatus='confirmed-unavailable';
       item.sourceAvailabilitySignature=key;
       hidden.push(item.id);state.hidden.push({id:item.id,at:now,key});changed=true;
     }
     delete state.suspect[item.id];
   }else if(prev?.key!==key)state.suspect[item.id]={key,first:now};
 }
 // A changed source link is a new piece of evidence: retry instead of
 // perpetuating an old tombstone after a legitimate catalog refresh.
 const before=items.filter(i=>i.sourceAvailabilityStatus==='confirmed-unavailable').length;
 applyAvailability(items,{});
 if(items.filter(i=>i.sourceAvailabilityStatus==='confirmed-unavailable').length!==before)changed=true;
 if(changed){catalog.updatedAt=new Date().toISOString();await fs.writeFile('catalog.json',JSON.stringify(catalog,null,2)+'\n')}
 await fs.writeFile(file,JSON.stringify(state,null,2)+'\n');
 console.log(JSON.stringify({checked,suspects:Object.keys(state.suspect).length,hidden}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run();
