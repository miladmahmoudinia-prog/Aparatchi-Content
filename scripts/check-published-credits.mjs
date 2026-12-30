import fs from 'node:fs/promises';
const read = async name=> JSON.parse(await fs.readFile(name,'utf8'));
const valid = x => x.people?.some(p=>['actor','director'].includes(p.role) && String(p.nameFa||p.name||'').trim());
const key = x => x.type+':'+x.id;
const index = await read('catalog-index.json');
const report = await read('sync-report-people.json');
const manifest = await read('catalog-manifest.json');
if(!index.items?.length || index.items.length!==manifest.clientItemCount) throw Error('Empty or incomplete published index');
const previous = await read(process.argv[2]);
const credited = new Set(previous.items.filter(valid).map(key));
const lost = index.items.filter(x=>credited.has(key(x))&&!valid(x));
const gained = index.items.filter(x=>!credited.has(key(x))&&valid(x));
const missing = index.items.filter(x=>!valid(x));
const affected = missing.filter(x=>x.type==='series').length;
const summary = [
  '### Published credits',
  'Titles checked by the provider job: '+report.peopleEnrichmentProcessed,
  'Provider matches: '+report.peopleEnrichmentSucceeded,
  'New person entries across the archive: '+report.peopleAdded,
  'Published titles gaining credits: '+gained.length,
  'Published titles losing credits: '+lost.length,
  'Missing credits: '+missing.length+' of '+index.items.length+' ('+affected+' series, '+(missing.length-affected)+' movies)'
].join('\n\n');
console.log(summary);
if(process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
if(lost.length) throw Error('Published credits lost on '+lost.length+' existing titles');
if(report.peopleEnrichmentProcessed>0 && !report.peopleEnrichmentSucceeded)
  throw Error('No matches in entire provider pass; check credentials and upstream responses');
if(missing.length) console.log('::warning::'+missing.length+' published titles awaiting credits');
