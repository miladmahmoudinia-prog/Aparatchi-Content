import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileEditions} from '../edition-policy.mjs';
const base={id:'a',poster:'https://thumb.upera.tv/s3/posters/example.jpg',type:'movie',year:2019,nameFa:'فروزن ۲',animationClassificationPending:true,categoryKeys:['foreign-movies','dubbed']};
const other={...base,id:'b',isAnimation:true,categoryKeys:['animation-movies']};
test('same Upera edition with corroborated animation moves without replacing playback',()=>{
  const [a]=reconcileEditions([base,other]);
  assert.deepEqual(a.categoryKeys,['animation-movies','dubbed']);
  assert.equal(a.id,'a');
  assert.equal(base.isAnimation,undefined);
  for(const patch of [{year:2024},{nameFa:'عنوان دیگر'},{poster:'other'},{type:'series'},{isAnimation:false}])
    assert.equal(reconcileEditions([base,{...other,...patch}])[0],base);
});
test('Iranian source artwork never races an unrelated TMDB poster',()=>{
  const item={...base,ir:true,nameFa:'سحری',posterFallback:'https://image.tmdb.org/t/p/w500/x.jpg'};
  const [a]=reconcileEditions([item]);
  assert.equal(a.poster,item.poster);
  assert.equal(a.posterFallback,undefined);
});
test('matching foreign edition resolves contradictory Iranian dub without dropping independent links',()=>{
  const item={...base,ir:true,name:'The Gutter',nameFa:'گودال',categoryKeys:['iranian-movies','subtitled'],downloads:[{id:7}]};
  const peer={...item,id:'b',ir:false,countryCodes:['US'],categoryKeys:['foreign-movies'],downloads:[]};
  const [a]=reconcileEditions([item,peer]);
  assert.equal(a.ir,false);
  assert.deepEqual(a.categoryKeys,['foreign-movies','subtitled']);
  assert.equal(a.downloads,item.downloads);
  assert.equal(reconcileEditions([item,{...peer,name:'other'}])[0],item);
});

test('rebuilt index has consistent shelves for actual provider duplicates and no conflicting Iranian poster fallback',async t=>{
  const fs=await import('node:fs');
  if (!fs.existsSync('catalog-index.json')) return t.skip('requires generated index');
  const items=reconcileEditions(JSON.parse(fs.readFileSync('catalog-index.json','utf8')).items);
  const ids=['1036f060-3253-11ea-bbd8-cfd44880db48','1dd9ce30-5a6e-11ec-8b78-578a6bee1ecd'];
  for(const x of items.filter(x=>ids.includes(x.id))) {
    assert.ok(x.categoryKeys.includes('animation-movies'),x.nameFa);
    assert.ok(!x.categoryKeys.includes('foreign-movies'));
  }
  const sahari=items.find(x=>x.id==='7d93ee00-eea3-11ef-b4c7-0985c89ddbe5');
  if (sahari) assert.ok(!sahari.posterFallback?.includes('image.tmdb.org'));
  console.log('Verified edition samples',items.filter(x=>ids.includes(x.id)).length,Boolean(sahari));
});
