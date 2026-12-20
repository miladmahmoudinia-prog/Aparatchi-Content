import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCatalogItem, repairKoreanShelf } from '../classification.mjs';
import { animationEvidenceFromTmdb } from '../animation-evidence.mjs';
import { buildClientCatalogArtifacts } from '../client-catalog.mjs';

const direct = { mode: 'download', language:'subtitled', url:'https://cdn.test/regular.mp4' };
const carrier = { mode:'operator-play', operatorOnly:true, panelVerified:true, trafficOo:1, url:'https://cdn.test/carrier.mp4' };
const movie = {id:'ordinary',type:'movie',name:'Film',nameFa:'فیلم',year:2024,ir:true,access:'free',countryCodes:['IR'],genres:['درام'],downloads:[{files:[direct,carrier]}],categoryKeys:['iranian-movies','mobile-operator'],categoryLabels:['فیلم ایرانی','ویژه اینترنت همراه']};
const series = {id:'k-drama',type:'series',name:'Rookie Cops',nameFa:'پلیس های تازه کار',year:2022,ir:false,originalLanguage:'en',countryCodes:['US'],genres:['درام'],categoryKeys:['series','foreign-series'],categoryLabels:['سریال خارجی'],publicationStatus:'published',episodeCount:1,latestEpisode:{episodeNumber:1,seasonNumber:1},downloads:[{seasonNumber:1,episodeNumber:1,files:[direct]}]};

test('retired operator-only editions never appear in index, bootstrap, or detail shards; normal media stays',()=>{
  const retired={...movie,id:'ordinary--operator',access:'operator',operatorOnly:true,downloads:[{files:[carrier]}]};
  const mixed={...movie,operatorAccess:'stream',supportedOperators:['x']};
  const artifacts=buildClientCatalogArtifacts({items:[mixed,retired]});
  assert.deepEqual(artifacts.index.items.map(x=>x.id),['ordinary']);
  assert.deepEqual(artifacts.bootstrap.items.map(x=>x.id),['ordinary']);
  assert.equal(artifacts.detailFiles.length,1);
  const item=JSON.parse(artifacts.detailFiles[0].serialized);
  assert.deepEqual(item.downloads.flatMap(s=>s.files).map(f=>f.url),[direct.url]);
  assert.ok(!item.categoryKeys.includes('mobile-operator'));
  assert.ok(!item.categoryLabels.includes('ویژه اینترنت همراه'));
  assert.equal(item.operatorOnly,false);
  assert.ok(!item.operatorAccess);
  assert.equal(mixed.downloads[0].files.length,2,'canonical source metadata is not destructively edited');
});
test('retired portal-only ordinary shells are not published as usable media',()=>{
  const portal = {...movie,downloads:[{files:[{...carrier,operatorOnly:false,trafficOo:0}]}]};
  assert.equal(buildClientCatalogArtifacts({items:[portal]}).index.items.length,0);
});
test('Rookie Cops exact reviewed identity wins over wrong imported country; other years are not guessed',()=>{
  const r=structuredClone(series);
  assert.ok(repairKoreanShelf(r));
  assert.deepEqual(r.countryCodes,['KR']);
  assert.equal(r.originalLanguage,'ko');
  assert.ok(r.categoryKeys.includes('korean-series'));
  assert.ok(!r.categoryKeys.includes('foreign-series'));
  assert.ok(classifyCatalogItem({...series,year:2023}).categoryKeys.includes('foreign-series'));
  const published=buildClientCatalogArtifacts({items:[series]}).bootstrap.items[0];
  assert.ok(published.categoryKeys.includes('korean-series'));
  assert.ok(!published.categoryKeys.includes('foreign-series'));
});
test('Korean language, country, origin and source evidence work without misrouting foreign coproductions',()=>{
  const base={...series,name:'Other series',nameFa:'سریال دیگر'};
  for(const identity of [
    {originalLanguage:'ko-KR',countryCodes:['US']},
    {originalLanguage:'en',countryCodes:['KR']},
    {originalLanguage:'en',countryCodes:['US','KR'],originCountryCodes:['KR']},
    {originalLanguage:'en',countryCodes:['US'],sourceCountryCodes:['KR']},
    {originalLanguage:'en',countryCodes:['US'],sourceOriginalLanguage:'ko'},
  ]) { const result=classifyCatalogItem({...base,...identity}); assert.ok(result.categoryKeys.includes('korean-series'));assert.ok(!result.categoryKeys.includes('foreign-series')); }
  assert.ok(classifyCatalogItem({...base,countryCodes:['US','KR'],originalLanguage:'en',tmdbValidationVersion:8}).categoryKeys.includes('foreign-series'));
});
test('verified animations route exclusively; dubious series stay out of regional shelves while awaiting verification',()=>{
  const suspect={...series,id:'suspicious',name:'Unknown show',nameFa:'سریال نمونه',year:2024,genres:['درام','انیمیشن'],categoryKeys:['foreign-series']};
  let result=classifyCatalogItem(suspect);
  assert.equal(result.isAnimation,false);
  assert.equal(result.animationClassificationPending,true);
  assert.ok(!result.categoryKeys.includes('foreign-series'));
  assert.ok(!result.categoryKeys.includes('animation-series'));
  const tmdb={id:12345,mediaType:'tv'};
  const yes={...suspect,animationEvidence:animationEvidenceFromTmdb(suspect,{validationVersion:8,isAnimation:true,isAnime:false},tmdb)};
  const no={...suspect,animationEvidence:animationEvidenceFromTmdb(suspect,{validationVersion:8,isAnimation:false,isAnime:false},tmdb)};
  assert.ok(classifyCatalogItem(yes).categoryKeys.includes('animation-series'));
  assert.ok(!classifyCatalogItem(yes).categoryKeys.includes('foreign-series'));
  assert.ok(classifyCatalogItem(no).categoryKeys.includes('foreign-series'));
  const items=buildClientCatalogArtifacts({items:[suspect,yes,no].map((item,i)=>({...item,id:item.id}))}).bootstrap.items;
  assert.ok(items[0].animationClassificationPending);
  assert.ok(!items[0].categoryKeys.includes('foreign-series'));
});
