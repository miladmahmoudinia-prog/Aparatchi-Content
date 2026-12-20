import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const names = ['UPERA_TOKEN','UPERA_PANEL_TOKEN','TMDB_READ_ACCESS_TOKEN','TMDB_BEARER_TOKEN'];
const configured = names.flatMap(name => {
  const value = String(process.env[name] || '').trim();
  if (value.length < 8) return [];
  return [...new Set([value, encodeURIComponent(value)])].map(token => ({ name, bytes: Buffer.from(token) }));
});
const argv = process.argv.includes('--staged') ? ['diff','--cached','--name-only','--diff-filter=ACMR','-z'] : ['ls-files','-z'];
const files = execFileSync('git', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0')
  .filter(file => /\.(?:json|mjs|js|cjs|ts|tsx|yml|yaml|txt|md|log|env|ini|toml|xml|html|sh|py|properties)$/i.test(file) || /(?:^|\/)\.env(?:\.|$)/i.test(file));
const hits = [];
for (const file of files) {
  let data;
  try { data = await fs.readFile(file); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  for (const {name, bytes} of configured) {
    if (data.includes(bytes)) hits.push({ file, credential: name });
  }
}
if (hits.length) {
  // Never write credential values or matching content into public logs.
  console.error(JSON.stringify({ checkedFiles: files.length, secretMatches: hits }));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ checkedFiles: files.length, configuredCredentialNames: [...new Set(configured.map(x => x.name))], exactSecretMatches: 0 }));
}
