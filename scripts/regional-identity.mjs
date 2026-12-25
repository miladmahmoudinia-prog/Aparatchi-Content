import { animationCacheSignature } from './animation-evidence.mjs';

export const regionalTitleKey = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/\p{M}+/gu,'')
  .replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[’']/g,'')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();

// Exact title + release year + TV media type. These are reviewed originals,
// not fuzzy words or a blanket rule for similarly named remakes.
const reviewedSeries = [
  [2022, ['Rookie Cops','پلیس های تازه کار','پلیس تازه کار','پلیس های تازهکار','너와 나의 경찰수업']],
  [2017, ['While You Were Sleeping','وقتی تو خواب بودی','وقتی خواب بودی','당신이 잠든 사이에']],
  [2022, ["Under the Queen's Umbrella",'Under The Queens Umbrella','زیر چتر ملکه','슈룹']],
  [2021, ['Law School','دانشکده حقوق','دانشکده ی حقوق','로스쿨']],
  [2017, ['Tunnel','تونل','터널']],
  // Exact aliases verified against official Viki/Netflix descriptions and the current source rows.
  [2025, ['The Moon Flows Through the River','Moon River','طلوع ماه در رودخانه','이강에는 달이 흐른다']],
  [2025, ['Bon Appetit, Your Majesty','Bon Appétit Your Majesty','نوش جان، اعلی‌حضرت','폭군의 셰프']],
  [2017, ["I'm Not a Robot",'I Am Not a Robot','من ربات نیستم','로봇이 아니야']],
  [2016, ['Cinderella and the Four Knights','Cinderella and Four Knights','سیندرلا و چهار شوالیه','신데렐라와 네 명의 기사']],
  [2022, ['Poong the Joseon Psychiatrist','Poong, the Joseon Psychiatrist','پونگ روانپزشک چوسان','پونگ روان پزشک چوسان','پونگ روانشناس چوسان','조선 정신과 의사 유세풍']],
];
export function reviewedKoreanCandidate(item = {}) {
  if(item.type!=='series')return false;
  const names=[item.name,item.nameFa,item.originalName].map(regionalTitleKey);
  return reviewedSeries.some(([,aliases])=>aliases.some(alias=>names.includes(regionalTitleKey(alias))));
}
export function reviewedKoreanSeries(item = {}) {
  if (item.type !== 'series') return false;
  const names = [item.name,item.nameFa,item.originalName].map(regionalTitleKey);
  return reviewedSeries.some(([year,aliases])=>Number(item.year)===year && aliases.some(alias=>names.includes(regionalTitleKey(alias))));
}

export const reviewedRegionalPending = item => item.type==='series' &&
  item.id==='46a06590-42fb-11ed-8364-2971d010de5c' &&
  regionalTitleKey(item.name)==='tunnel' && Number(item.year)===2019;

export function regionalEvidence(item) {
  const evidence = item?.regionalIdentityEvidence;
  return evidence?.signature === animationCacheSignature(item) && evidence?.source === 'tmdb-regional-review' &&
    Number(evidence.tmdbId)>0 && typeof evidence.originalLanguage === 'string' &&
    Array.isArray(evidence.countryCodes) && Array.isArray(evidence.originCountryCodes) ? evidence : null;
}
export function regionalEvidenceFromDetails(item, details, match) {
  const normalized = values=>[...new Set(values.map(v=>String(v||'').toUpperCase()).filter(v=>/^[A-Z]{2}$/.test(v)))];
  const origin = normalized(details.origin_country || []);
  const countryCodes = normalized([...origin,...(details.production_countries || []).map(c=>c.iso_3166_1)]);
  const originalLanguage=String(details.original_language||'').toLowerCase();
  if (item.type !== 'series' || !Number(details.id) || !((/^[a-z]{2}$/.test(originalLanguage)) || countryCodes.length)) return null;
  return {signature:animationCacheSignature(item),source:'tmdb-regional-review',tmdbId:Number(details.id),
    match,originalLanguage,countryCodes,originCountryCodes:origin};
}
export function applyVerifiedRegionalIdentity(item) {
  const reviewed=reviewedKoreanSeries(item);
  const evidence=regionalEvidence(item);
  if (!reviewed && !evidence) return false;
  const before=JSON.stringify([item.countryCodes,item.originCountryCodes,item.countryNames,item.countryLabels,item.originalLanguage,item.ir]);
  const oldCodes=Array.isArray(item.countryCodes)?item.countryCodes:[];
  const oldLabels=Array.isArray(item.countryLabels)?item.countryLabels:[];
  const oldNames=Array.isArray(item.countryNames)?item.countryNames:[];
  const codes=reviewed?['KR']:(evidence.countryCodes.length ? evidence.countryCodes : evidence.originalLanguage==='ko'?['KR']:oldCodes);
  item.countryCodes=codes;
  item.originCountryCodes=reviewed?['KR']:evidence.originCountryCodes;
  const labels={KR:'کره جنوبی',IR:'ایران',US:'آمریکا',GB:'بریتانیا',JP:'ژاپن',CN:'چین',IN:'هند',TR:'ترکیه',TH:'تایلند',TW:'تایوان',FR:'فرانسه',DE:'آلمان',CA:'کانادا',AU:'استرالیا'};
  const names={KR:'South Korea',IR:'Iran',US:'United States',GB:'United Kingdom',JP:'Japan',CN:'China',IN:'India',TR:'Turkey',TH:'Thailand',TW:'Taiwan',FR:'France',DE:'Germany',CA:'Canada',AU:'Australia'};
  item.countryLabels=codes.map(c=>labels[c]||oldLabels[oldCodes.indexOf(c)]||c);
  item.countryNames=codes.map(c=>names[c]||oldNames[oldCodes.indexOf(c)]||c);
  if (reviewed || evidence.originalLanguage) item.originalLanguage=reviewed?'ko':evidence.originalLanguage;
  item.ir=codes.includes('IR')||item.originalLanguage==='fa';
  delete item.regionalClassificationPending;
  return before!==JSON.stringify([item.countryCodes,item.originCountryCodes,item.countryNames,item.countryLabels,item.originalLanguage,item.ir]);
}

export const hasKoreanSourceHint = item => {
  const explicit = [item.sourceOriginalLanguage,...(Array.isArray(item.sourceCountryCodes)? item.sourceCountryCodes:[])].some(v=>/^(?:kr|kor|ko|ko[-_]kr|korean|south korea|کره(?: جنوبی| ای)?)$/i.test(String(v||'').replace(/\u200c/g,' ').trim()));
  const hangul = [item.originalName,item.original_name,item.name].some(v=>/[가-힣]{2,}/u.test(String(v||'')));
  const overview=String(item.overview||'').replace(/\u200c/g,' ');
  const explicitOverview = /^(?:(?:این|یک)\s+)?(?:فیلم(?: سینمایی)?|سریال|مجموعه(?: تلویزیونی)?)\s+(?:کره(?: ای| جنوبی)?(?:\s|$|[،.,])|ساخت کره|محصول کره)|^(?:an? |the )?(?:south )?korean\s+(?:television|tv|drama|series|film|movie)\b/i.test(overview.trim());
  const joseon = /(?:دوران|سلسله|پادشاهی|دربار)\s+(?:چوسان|چوسون)|\bJoseon (?:dynasty|era)\b/i.test(overview);
  return explicit||hangul||explicitOverview||joseon||reviewedRegionalPending(item);
};

export function exactTitleYearResults(item, results) {
  const year=Number(item.year);
  if (!year || year<1900) return [];
  const names=[item.name,item.nameFa,item.originalName,item.original_name].map(regionalTitleKey).filter(Boolean);
  return [...new Map((results||[]).filter(row=>Number(row.id)>0 && Number(String(row.first_air_date||'').slice(0,4))===year &&
    [row.name,row.original_name].map(regionalTitleKey).some(t=>t && names.includes(t))).map(row=>[row.id,row])).values()];
}
