import test from 'node:test';
import assert from 'node:assert/strict';
import {findKnownMovieAlias, mergedMovieSourceAliases} from '../source-movie-aliases.mjs';
test('observed alternate provider ID finds the existing movie rather than creating it again',()=>{
 const old={type:'movie',contentVariant:'standard',id:'437c8c20-2221-11ee-87e4-b7dea01e8ab7',name:'Epic Tails',year:2023};
 const candidate={id:'5dfbdaa0-927e-11ee-9a18-2f5253183ae4'};
 assert.equal(findKnownMovieAlias([old],candidate),old);
 assert.equal(findKnownMovieAlias([{...old,year:2024}],candidate),null);
 assert.equal(findKnownMovieAlias([{...old,contentVariant:'operator'}],candidate),null);
});
test('merged movies preserve aliases but conflicting identities cannot create a new alias',()=>{
 const a={type:'movie',id:'a',name:'Example',year:2024,imdb:'tt1234567'};
 const b={...a,id:'b'};
 assert.deepEqual(mergedMovieSourceAliases(a,b),['a','b']);
 assert.deepEqual(mergedMovieSourceAliases(a,{...b,imdb:'tt9876543'}),[]);
 assert.deepEqual(mergedMovieSourceAliases(a,{...b,imdb:undefined,year:2020}),[]);
 const merged={...a,sourceMovieAliases:['a','b']};
 assert.equal(findKnownMovieAlias([merged],{id:'b'}),merged);
 assert.equal(findKnownMovieAlias([merged,{...merged,id:'c'}],{id:'b'}),null);
});
