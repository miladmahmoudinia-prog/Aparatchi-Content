import test from 'node:test';
import assert from 'node:assert/strict';
import { animationIdentity, animationCacheSignature, animationEvidenceFromTmdb, cachedAnimationEvidence } from '../animation-evidence.mjs';
import { classifyCatalogItem, repairAnimationShelf, repairAnimationCatalog, restorePendingAnimationShelves } from '../classification.mjs';

const movie = {id:'sample-film',type:'movie',name:'A narrative film',nameFa:'یک فیلم داستانی',year:2025,imdb:'tt1234567',countryCodes:['KR'],originalLanguage:'ko',genres:['درام','انیمیشن'],isAnimation:true,categoryKeys:['animation-movies','mobile-operator'],categoryLabels:['انیمیشن سینمایی','ویژه اینترنت همراه'],contentKind:'animation-movie'};
const tmdb = {id:123,mediaType:'movie',source:'imdb'};
const verified = (item, animated, anime=false) => ({signature:animationCacheSignature(item),tmdb:{...tmdb,mediaType:item.type==='series'?'tv':'movie'},metadata:{validationVersion:7,isAnimation:animated,isAnime:anime}});
test('single wrong source tag and stale derived flags are not animation evidence',()=>{
  const result=classifyCatalogItem(movie);
  assert.equal(result.isAnimation,false);
  assert.equal(result.animationClassificationPending,true);
  assert.ok(result.categoryKeys.includes('korean-movies'));
  assert.ok(!result.categoryKeys.includes('animation-movies'));
});
test('verified live action overrides old source tag permanently without dropping media or custom keys',()=>{
  const item=structuredClone(movie);
  item.downloads=[{files:[{url:'https://example.test/movie.mp4'}]}];
  const saved=structuredClone(item.downloads);
  const result=repairAnimationShelf(item,verified(item,false));
  assert.equal(result.verified,true);assert.equal(result.movedOut,true);
  assert.equal(item.isAnimation,false);assert.equal(item.isAnime,false);
  assert.ok(item.categoryKeys.includes('korean-movies'));
  assert.ok(item.categoryKeys.includes('mobile-operator'));
  assert.deepEqual(item.genres,['درام']);
  assert.ok(item.sourceGenres.includes('انیمیشن'));
  assert.deepEqual(item.downloads,saved);
  item.genres.push('انیمیشن');
  assert.equal(classifyCatalogItem(item).isAnimation,false);
  repairAnimationShelf(item);
  assert.deepEqual(item.genres,['درام']);
  assert.equal(repairAnimationShelf(item).changed,false);
});
test('real animation with mixed drama/action genre survives and Japanese anime is separate',()=>{
  const item={...movie,type:'series',countryCodes:['JP'],originalLanguage:'ja',genres:['اکشن','درام','انیمیشن']};
  const result=repairAnimationShelf(item,verified(item,true,true));
  assert.ok(result.verified);assert.equal(result.animated,true);
  assert.equal(item.isAnime,true);assert.ok(item.categoryKeys.includes('anime-series'));
  assert.ok(!item.categoryKeys.includes('foreign-series'));
});
test('stale cache, mismatching title/year or wrong media type cannot become evidence',()=>{
  assert.equal(cachedAnimationEvidence({...movie,year:2024},verified(movie,true)),null);
  const bad={...verified(movie,true),tmdb:{id:123,mediaType:'tv'}};
  assert.equal(cachedAnimationEvidence(movie,bad),null);
  assert.equal(cachedAnimationEvidence({...movie,tmdb:{id:999,mediaType:'movie'}},verified(movie,true)),null);
});
test('source genre plus explicit work description admits probable animation, not a live action manga adaptation',()=>{
  assert.equal(animationIdentity({...movie,overview:'An animated film about friendship.'}).animated,true);
  assert.equal(animationIdentity({...movie,overview:'A live-action film adapted from a manga.'}).animated,false);
  assert.equal(animationIdentity({...movie,overview:'این انیمیشن ماجرای دوستان را روایت می‌کند.'}).animated,true);
  assert.equal(animationIdentity({...movie,overview:'The story is about an anime artist.'}).animated,false);
});
test('catalog sweep publishes verified positive and negative verdicts, pending old labels remain searchable',()=>{
  const positive={...movie,id:'real-animation',name:'Real animation',countryCodes:['US'],originalLanguage:'en'};
  const negative=structuredClone(movie);
  const pending={...movie,id:'unmatched',name:'No match'};
  const catalog={items:[positive,negative,pending]};
  const report=repairAnimationCatalog(catalog,{items:{[positive.id]:verified(positive,true),[negative.id]:verified(negative,false)}});
  assert.equal(report.verified,2);assert.equal(report.pending,1);
  assert.equal(report.movedOut,2);
  assert.equal(catalog.items.length,3);
  assert.ok(pending.categoryKeys.includes('movies'));
});
test('same verified evidence is not copied to different title',()=>{
  const evidence=animationEvidenceFromTmdb(movie,{validationVersion:7,isAnimation:true,isAnime:false},tmdb);
  const item={...movie,animationEvidence:evidence};
  assert.equal(animationIdentity(item).animated,true);
  assert.equal(animationIdentity({...item,name:'Another work'}).animated,false);
});

test('compound genre strings cannot trick the installed mobile app through the old genre fallback',()=>{
  const item={...movie,genres:['درام، انیمیشن','Animation / Action','Comedy & Adventure']};
  repairAnimationShelf(item,verified(item,false));
  assert.deepEqual(item.genres,['درام','Action','Comedy & Adventure']);
  assert.ok(item.sourceGenres.includes('Animation / Action'));
});

test('uncertain previously published animations retain the old shelf until verified',()=>{
  const prior={...movie,originalLanguage:'ja',countryCodes:['JP'],isAnimation:true,isAnime:true,categoryKeys:['anime-movies']};
  const item={...prior,isAnimation:false,isAnime:false,animationClassificationPending:true,categoryKeys:['foreign-movies'],genres:['درام'],sourceGenres:['درام','انیمیشن']};
  const catalog={items:[item]};
  assert.equal(restorePendingAnimationShelves(catalog,{items:[prior]}),1);
  repairAnimationCatalog(catalog);
  assert.equal(item.isAnimation,true);
  assert.equal(item.isAnime,true);
  assert.equal(item.animationClassificationPending,true);
  assert.ok(item.categoryKeys.includes('anime-movies'));
  repairAnimationShelf(item,verified(item,false));
  assert.equal(item.isAnimation,false);
  assert.equal(item.animationLegacyShelf,undefined);
  assert.equal(item.animationClassificationPending,undefined);
  assert.ok(item.categoryKeys.includes('foreign-movies'));
});
