import fs from 'node:fs/promises';
import { animationCacheSignature } from './animation-evidence.mjs';
import { classifyCatalogItem, repairKoreanShelf, regionalCountryCodes, normalizeOriginalLanguage } from './classification.mjs';
import { reviewedKoreanSeries, reviewedKoreanCandidate, regionalTitleKey, regionalEvidence, regionalEvidenceFromDetails, applyVerifiedRegionalIdentity, exactTitleYearResults, hasKoreanSourceHint } from './regional-identity.mjs';

const read = async (path, fallback = {}) => {try{return JSON.parse(await fs.readFile(path,'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw e;}};
const catalog = await read('catalog.json');
const index = await read('catalog-index.json');
const cache = await read('tmdb-cache.json');
const retry = await read('regional-review-state.json');
const token = String(process.env.TMDB_READ_ACCESS_TOKEN || process.env.TMDB_BEARER_TOKEN || '').trim();
const limit = Math.max(0,Number(process.env.REGION_REVIEW_LIMIT ?? 220)||0);
const deadline = Date.now()+Math.max(1,Number(process.env.REGION_REVIEW_MINUTES||8))*60000;
const delay = Math.max(120,Number(process.env.REGION_REVIEW_DELAY_MS||180));
const now = new Date().toISOString();
const current = new Map((index.items || []).map(x=>[x.id,x]));
const allSeries = catalog.items.filter(i=>i.type==='series' && !i.operatorOnly && !/--operator$/i.test(i.id));
const isForeign = item => (item.categoryKeys || []).includes('foreign-series');
const isKorean = item => (item.categoryKeys || []).includes('korean-series');
const compact = item => ({id:item.id,name:item.name,nameFa:item.nameFa,year:item.year,imdb:item.imdb||null,
  countries:item.countryCodes||[],countryNames:item.countryNames||[],countryLabels:item.countryLabels||[],origin:item.originCountryCodes||[],
  language:item.originalLanguage||null,sourceCountries:item.sourceCountryCodes||[],sourceLanguage:item.sourceOriginalLanguage||null,
  validation:item.tmdbValidationVersion||0,tmdb:item.tmdb||null,categoryKeys:item.categoryKeys||[]});
const cachedFor = item => cache.items?.[String(item.id||item.slug)] || null;
const cacheMatches = (item,cached) => cached?.signature === animationCacheSignature(item) && cached?.tmdb?.mediaType==='tv' &&
  Number(cached.tmdb.id)>0 && (!item.tmdb?.id || Number(item.tmdb.id)===Number(cached.tmdb.id)) &&
  Number(cached.metadata?.validationVersion||0)>=7;
const knownLanguage = item => /^[a-z]{2}$/.test(normalizeOriginalLanguage(item.originalLanguage||item.sourceOriginalLanguage));
const knownRegion = item => Boolean(regionalCountryCodes(item.countryCodes,item.originCountryCodes,item.countryNames,item.countryLabels,item.sourceCountryCodes).length || knownLanguage(item));
const report={checkedAt:now,visibleSeries:[...(index.items||[])].filter(i=>i.type==='series').length,
  foreignBefore:[...(index.items||[])].filter(i=>i.type==='series'&&isForeign(i)).length,
  koreanBefore:[...(index.items||[])].filter(i=>i.type==='series'&&isKorean(i)).length,
  foreignMissingRegionBefore:[...(index.items||[])].filter(i=>i.type==='series'&&isForeign(i)&&!knownRegion(i)).length,
  reviewedScreenshots:[],cacheRecovered:0,apiAttempted:0,apiIdentified:0,apiKorean:0,apiErrors:0,unresolved:0,remaining:0,corrections:[],missingRegionSamples:[]};
let changed=false;
for (const item of allSeries) {
  const prior=current.get(item.id);
  if (!prior || !reviewedKoreanCandidate(item)) continue;
  const cached=cachedFor(item);
  report.reviewedScreenshots.push({before:compact(item),publicBefore:compact(prior),cache:{match:cacheMatches(item,cached),tmdb:cached?.tmdb||null,
    countries:cached?.metadata?.countryCodes||[],language:cached?.metadata?.originalLanguage||null}});
}
const apply = (item, method) => {
  const old=JSON.stringify(compact(item));
  const pendingBefore=item.regionalClassificationPending===true;
  applyVerifiedRegionalIdentity(item);
  const classification=classifyCatalogItem(item);
  // Only reconcile regional shelves; keep unrelated genre/language/collection tags.
  if (classification.categoryKeys.includes('korean-series') || classification.categoryKeys.includes('foreign-series') || classification.categoryKeys.includes('iranian-series')) {
    const keys=new Set(['iranian-series','foreign-series','korean-series']);
    const labels=new Set(['سریال ایرانی','سریال خارجی','سریال کره‌ای']);
    item.categoryKeys=[...new Set([...(item.categoryKeys||[]).filter(k=>!keys.has(k)),...classification.categoryKeys.filter(k=>keys.has(k))])];
    item.categoryLabels=[...new Set([...(item.categoryLabels||[]).filter(k=>!labels.has(k)),...classification.categoryLabels.filter(k=>labels.has(k))])];
  }
  repairKoreanShelf(item);
  if (old!==JSON.stringify(compact(item)) || pendingBefore!==Boolean(item.regionalClassificationPending)) {
    changed=true;
    if (report.corrections.length<160) report.corrections.push({name:item.nameFa||item.name,id:item.id,method,countries:item.countryCodes,language:item.originalLanguage,categories:item.categoryKeys});
  }
};
const isEligible = item => Boolean(current.has(item.id) && (isForeign(current.get(item.id)) || item.regionalClassificationPending || isKorean(current.get(item.id)) || reviewedKoreanSeries(item)));
for (const item of allSeries.filter(isEligible)) {
  if (reviewedKoreanSeries(item) || regionalEvidence(item)) {apply(item,reviewedKoreanSeries(item)?'reviewed-title-year':'stored-regional-evidence');continue;}
  const entry=cachedFor(item);
  if (!knownRegion(item) && hasKoreanSourceHint(item)) {
    const before=JSON.stringify(item.categoryKeys);
    const pending=item.regionalClassificationPending;
    repairKoreanShelf(item);
    if(before!==JSON.stringify(item.categoryKeys)||pending!==item.regionalClassificationPending)changed=true;
  }
  if (!cacheMatches(item,entry)) continue;
  const md=entry.metadata;
  const codes=regionalCountryCodes(md.countryCodes,md.originCountryCodes);
  const language=normalizeOriginalLanguage(md.originalLanguage);
  // A validated cache may fill missing fields; never overwrite a stronger
  // contradictory source or reviewed identity with a loose old title match.
  if ((codes.includes('KR')||language==='ko') && (language==='ko'||codes.length===1||regionalCountryCodes(md.originCountryCodes).join()==='KR')) {
    const before=JSON.stringify(compact(item));
    item.regionalIdentityEvidence={signature:animationCacheSignature(item),source:'tmdb-regional-review',tmdbId:Number(entry.tmdb.id),match:'validated-cache',countryCodes:codes,originCountryCodes:regionalCountryCodes(md.originCountryCodes),originalLanguage:language};
    apply(item,'validated-cache');
    changed=true;
    if(before!==JSON.stringify(compact(item)))report.cacheRecovered++;
  }
}

const needsReview = item => {
  if (!isEligible(item)||reviewedKoreanSeries(item)||regionalEvidence(item)||isKorean(item)) return false;
  const entry=cachedFor(item);
  // Previous failed searches and name-only matches are not proof of region.
  if (reviewedKoreanCandidate(item)||!knownRegion(item)||hasKoreanSourceHint(item)||!cacheMatches(item,entry)) return true;
  return !/^imdb(?:$|-)/i.test(String(entry.tmdb?.source||'')) && !item.originCountryCodes?.length;
};
const priority = item => reviewedKoreanCandidate(item)||hasKoreanSourceHint(item)?0:!knownRegion(item)?1:!item.originCountryCodes?.length?2:3;
const candidates=allSeries.filter(needsReview).sort((a,b)=>priority(a)-priority(b)||String(a.firstSeenAt||'').localeCompare(String(b.firstSeenAt||'')));
report.candidates=candidates.length;
for(const item of candidates.filter(x=>!knownRegion(x)).slice(0,60))report.missingRegionSamples.push(compact(item));
let last=0;
async function get(path,params={}) {
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,delay-(Date.now()-last))));
  last=Date.now();
  const url=new URL('https://api.themoviedb.org/3'+path);
  for(const [k,v]of Object.entries(params))url.searchParams.set(k,String(v));
  for(let i=0;i<2;i++){
    const response=await fetch(url,{headers:{accept:'application/json',authorization:'Bearer '+token},signal:AbortSignal.timeout(12000)});
    if(response.ok)return response.json();
    if(response.status===429||response.status>=500){await new Promise(r=>setTimeout(r,2000));continue;}
    throw new Error('TMDB HTTP '+response.status);
  }
  throw new Error('TMDB retry exhausted');
}
async function resolve(item) {
  const imdb=String(item.imdb||item.imdbId||'').match(/tt\d{6,12}/i)?.[0];
  const year=Number(item.year);
  if(imdb){
    const found=await get('/find/'+imdb,{external_source:'imdb_id'});
    const tv=(found.tv_results||[]).filter(x=>Number(x.id)>0 && (!year||Math.abs(year-Number(String(x.first_air_date||'').slice(0,4)))<=1));
    if(tv.length===1){
      const details=await get('/tv/'+tv[0].id,{language:'en-US',append_to_response:'external_ids'});
      if(details.external_ids?.imdb_id===imdb)return {details,match:'imdb-external-id'};
    }
  }
  if(!year||year<1900)return null;
  let title=String(item.name||item.originalName||item.nameFa||'').trim();
  if(!title)return null;
  const search=await get('/search/tv',{query:title,first_air_date_year:year,language:'en-US',include_adult:'false'});
  const exact=exactTitleYearResults(item,search.results);
  if(exact.length!==1)return null;
  const details=await get('/tv/'+exact[0].id,{language:'en-US',append_to_response:'external_ids'});
  if(!exactTitleYearResults(item,[details]).length)return null;
  // Do not change the identity of a same-year namesake with another external ID.
  if(imdb&&details.external_ids?.imdb_id&&details.external_ids.imdb_id!==imdb)return null;
  return {details,match:'exact-title-year'};
}
for (const item of candidates) {
  if (!token||report.apiAttempted>=limit||Date.now()>deadline)break;
  const signature=animationCacheSignature(item);
  const prior=retry[item.id];
  if(prior?.signature===signature && Date.now()-Date.parse(prior.checkedAt)<7*86400000)continue;
  report.apiAttempted++;
  try {
    const result=await resolve(item);
    const evidence=result&&regionalEvidenceFromDetails(item,result.details,result.match);
    if(evidence){
      item.regionalIdentityEvidence=evidence;
      apply(item,evidence.match);
      report.apiIdentified++;
      if(isKorean(item))report.apiKorean++;
      changed=true;
    }else{
      report.unresolved++;
      // A Korean source hint plus an unresolved identity is not evidence that
      // the title is foreign. Keep it in general search, never delete media.
      if(hasKoreanSourceHint(item)&&!knownRegion(item)){
        item.regionalClassificationPending=true;
        repairKoreanShelf(item);
        changed=true;
      }
    }
    retry[item.id]={signature,checkedAt:now,result:evidence?'identified':'unresolved'};
  }catch(e){report.apiErrors++;if(report.apiErrors<=5)console.warn(String(e.message).slice(0,120));if(report.apiErrors>=12)break;}
}
report.remaining=allSeries.filter(needsReview).length;
report.reviewedScreenshots=report.reviewedScreenshots.map(row=>({...row,after:compact(allSeries.find(i=>i.id===row.before.id))}));
report.canonicalKoreanAfter=allSeries.filter(i=>current.has(i.id)&&isKorean(i)).length;
if(changed){catalog.updatedAt=now;await fs.writeFile('catalog.json',JSON.stringify(catalog)+'\n');}
await fs.writeFile('regional-review-state.json',JSON.stringify(retry)+'\n');
await fs.writeFile('regional-review-report.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,reviewedScreenshots:report.reviewedScreenshots,corrections:report.corrections.slice(0,12),missingRegionSamples:report.missingRegionSamples.slice(0,10)}));
