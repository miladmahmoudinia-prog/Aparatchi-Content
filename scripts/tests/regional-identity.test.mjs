import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewedKoreanSeries,regionalEvidenceFromDetails,applyVerifiedRegionalIdentity,exactTitleYearResults,hasKoreanSourceHint} from '../regional-identity.mjs';
import {classifyCatalogItem,repairKoreanShelf} from '../classification.mjs';
const base={id:'a',type:'series',name:'Tunnel',nameFa:'تونل',year:2017,genres:['Drama'],countryCodes:[],categoryKeys:['series','foreign-series'],categoryLabels:['سریال خارجی']};
test('reviewed TV names include every screenshot; remakes and movies are not swept in',()=>{
  for(const [name,year]of [['Tunnel',2017],['While You Were Sleeping',2017],["Under the Queen’s Umbrella",2022],['Law School',2021],['Poong, The Joseon Psychiatrist',2022],['Rookie Cops',2022],['The Moon Flows Through the River',2025],['Bon Appetit, Your Majesty',2025],["I'm Not a Robot",2017],['Cinderella and the Four Knights',2016]]) {
    const item={...base,name,nameFa:'نمونه',year};assert.ok(reviewedKoreanSeries(item),name);
    assert.ok(repairKoreanShelf(item));assert.deepEqual(item.countryCodes,['KR']);assert.equal(item.originalLanguage,'ko');assert.ok(item.categoryKeys.includes('korean-series'));assert.ok(!item.categoryKeys.includes('foreign-series'));
  }
  assert.equal(reviewedKoreanSeries({...base,year:2019}),false);
  assert.equal(reviewedKoreanSeries({...base,type:'movie'}),false);
});
test('independent verified TMDB identity is bound to the exact title and survives stale country fields',()=>{
 const item={...base,id:'b',name:'Another title',nameFa:'نمونه',year:2024,originalLanguage:'en',countryCodes:['US']};
 const evidence=regionalEvidenceFromDetails(item,{id:5,origin_country:['KR'],original_language:'ko'},'imdb-external-id');
 item.regionalIdentityEvidence=evidence;
 assert.ok(classifyCatalogItem(item).categoryKeys.includes('korean-series'));
 assert.ok(applyVerifiedRegionalIdentity(item));assert.deepEqual(item.countryCodes,['KR']);assert.equal(item.originalLanguage,'ko');
 const changed={...item,name:'Not the same',originalLanguage:'en',countryCodes:['US'],originCountryCodes:[]};
 assert.equal(applyVerifiedRegionalIdentity(changed),false);
});
test('exact year AND exact name; multiple results cannot be blindly chosen',()=>{
 const item={...base,name:'Other',nameFa:'نمونه'};
 const results=[{id:1,name:'Other',first_air_date:'2017-01-01'},{id:2,name:'Other',first_air_date:'2019-01-01'},{id:3,name:'Other Story',first_air_date:'2017-01-01'}];
 assert.equal(exactTitleYearResults(item,results).length,1);
 assert.equal(exactTitleYearResults(item,[...results,{...results[0],id:4}]).length,2);
});
test('Korean explicit source hints are not fuzzy actor/dub tags; unresolved series kept searchable',()=>{
 const item={...base,name:'Other',nameFa:'نمونه',year:2024,overview:'این سریال کره‌ای درباره...'};
 assert.ok(hasKoreanSourceHint(item));
 assert.equal(classifyCatalogItem(item).categoryKeys.includes('foreign-series'),false);
 assert.ok(classifyCatalogItem(item).categoryKeys.includes('series'));
 assert.ok(!hasKoreanSourceHint({...item,overview:'A man visits Korea.',availableLanguages:['dubbed']}));
});

test('specific Tunnel source row is ambiguous, not assumed to be the 2017 Korean show',()=>{
 const item={...base,id:'46a06590-42fb-11ed-8364-2971d010de5c',year:2019};
 assert.equal(reviewedKoreanSeries(item),false);
 assert.equal(classifyCatalogItem(item).categoryKeys.includes('foreign-series'),false);
 repairKoreanShelf(item);
 assert.equal(item.regionalClassificationPending,true);
 assert.equal(item.categoryKeys.includes('foreign-series'),false);
 assert.equal(item.categoryKeys.includes('series'),true);
});
