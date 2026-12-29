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
