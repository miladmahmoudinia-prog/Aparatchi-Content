// Verified duplicate provider IDs from the 2026-12-20 sync/merge diff.
// These aliases only resolve when the matching canonical movie is still present.
const reviewedAliases = new Map([
  [
    "5dfbdaa0-927e-11ee-9a18-2f5253183ae4",
    "437c8c20-2221-11ee-87e4-b7dea01e8ab7",
    "Epic Tails",
    2023
  ],
  [
    "8383cfb0-3c14-11ee-a3d4-21da4ca70ab0",
    "7ad18e60-010c-11f1-8048-87ea785530c9",
    "About My Father",
    2023
  ],
  [
    "ce2b41c0-26a3-11ed-a3e5-0d365e59560f",
    "f206b3d0-61d4-11ed-9ae3-ad30168c19c7",
    "Boonie Bears: The Wild Life",
    2021
  ],
  [
    "b95a1880-3499-11ee-ab9f-7dad09879043",
    "fe12ac70-65ac-11ee-8c6b-4fcec47074a6",
    "Zom 100: Bucket List of the Dead",
    2023
  ],
  [
    "790a4fc0-3c13-11ee-93e4-a59a1be3db83",
    "fce9d260-f226-11ed-8149-3f1034f00531",
    "Air",
    2023
  ],
  [
    "aa9df180-927d-11ee-bb37-173d421f9763",
    "eda96ac0-0108-11f1-9bbc-d532cd9c7432",
    "Snoopy Presents: One-of-a-Kind Marcie",
    2023
  ],
  [
    "f53945b0-1ff2-11ef-b055-293d7ad43535",
    "294d5920-c02b-11ee-830e-8fc760cbbfc1",
    "Migration",
    2023
  ],
  [
    "6a2862c0-51fd-11ed-b692-677a62ba750e",
    "8d8df8b0-010e-11f1-862b-4567048dad71",
    "The Killer",
    2022
  ],
  [
    "9bceabf0-f4c1-11ee-a8b5-c73ee899c102",
    "76440b00-8b0e-11ee-ae62-d1d51ef875d2",
    "Napoleon",
    2023
  ],
  [
    "8f529ce0-5631-11ed-9975-43a0211adc24",
    "3193df70-010f-11f1-8d91-cb464c4d2d70",
    "The Good Nurse",
    2022
  ],
  [
    "5c09b260-60f2-11ee-92fb-ad26b7b1aa2c",
    "ca23c680-2967-11ee-aeb3-196917c58095",
    "The Childe",
    2023
  ],
  [
    "9a246f30-61d4-11ed-aae5-fd9bc8001403",
    "850af230-0118-11f1-9ef9-174530bb01d0",
    "Bell Bottom",
    2021
  ],
  [
    "37753b90-2de4-11ed-b7e2-27f404459ea4",
    "6d4b4120-14c7-11ed-ae88-397940090089",
    "DC League of Super-Pets",
    2022
  ],
  [
    "5f19cb90-ff71-11ec-ab30-7bb9e7c13c9b",
    "ab2693e0-0117-11f1-8f1e-19f6d6e187e4",
    "Sardar Udham",
    2021
  ],
  [
    "807b3cb0-1fec-11ef-80d9-1b8727c9f19f",
    "7602a480-8847-11ee-83db-a3e50cef8403",
    "Under the Boardwalk",
    2023
  ],
  [
    "ac65e950-7257-11ee-933b-39175d74667d",
    "dc8fa7d0-0107-11f1-83c9-45c3a16ba887",
    "Gran Turismo",
    2023
  ],
  [
    "67e5de70-3c19-11ee-b630-3d0f0b3d9814",
    "abd4f530-c19e-11ec-8be2-03533ac3485d",
    "My Sweet Monster",
    2021
  ],
  [
    "4758cac0-2a21-11ee-9da4-35a470805d72",
    "4b9bee20-65ad-11ee-8bbb-0b9b7e3c9507",
    "Bawaal",
    2023
  ],
  [
    "3ca21c50-927f-11ee-bb9f-39fee41573b1",
    "e5bff920-0107-11f1-9e3b-818e10cbc361",
    "Titina",
    2022
  ],
  [
    "fe4b0e00-26a4-11ed-b56d-d1a7040de09d",
    "73b7c4c0-0113-11f1-9f63-a3e4ac802602",
    "Fullmetal Alchemist the Revenge of Scar",
    2022
  ],
  [
    "48f153c0-4fb7-11ed-a70c-239dbf7fb884",
    "321b1290-010f-11f1-b65b-819845e20293",
    "Three Wishes for Cinderella",
    2021
  ],
  [
    "5ef946e0-ad58-11ee-a6d4-dbecc8480432",
    "708e2320-e4b7-11f0-8041-bb730a9cab6d",
    "Diary of a Wimpy Kid Christmas: Cabin Fever",
    2023
  ],
  [
    "8e624960-ac54-11ed-bcae-edeaa21a7533",
    "0717ea80-010e-11f1-be5b-07e0709a3c82",
    "Puss in Boots: The Last Wish",
    2022
  ],
  [
    "a3c62660-6fe0-11ee-8a6e-85dffab1327b",
    "0027f0b0-0108-11f1-bc4f-cff8dcf5786c",
    "The Moon",
    2023
  ],
  [
    "800c9000-3c12-11ee-bc0e-03e68bd65c33",
    "8b225a10-010c-11f1-ade6-11f812958a47",
    "Ride On",
    2023
  ],
  [
    "b7250b80-1ff1-11ef-a035-91c20d001bde",
    "e06613d0-bf80-11ee-a419-dfe6de47de16",
    "Mickey and Friends: Trick or Treats",
    2023
  ],
  [
    "95aa5550-1fec-11ef-8db7-d9f6398ea390",
    "96b42a30-0106-11f1-a3c8-ab17eb8dd98f",
    "Society of the Snow",
    2023
  ],
  [
    "86724fe0-3e93-11ee-ab46-6febfbafff09",
    "10b591d0-010e-11f1-abda-dfa4025fabf2",
    "The Boy, the Mole, the Fox and the Horse",
    2022
  ],
  [
    "7d85b1d0-5c67-11ed-b5d8-53ee49bb7440",
    "cd0bd890-010e-11f1-95bc-65bd73041543",
    "Smile",
    2022
  ],
  [
    "c3ec69b0-ee43-11ed-95dc-25a3809a666b",
    "f14c2090-5fb4-11f0-859e-5b408da0ddf5",
    "Phantom Pups",
    2022
  ],
  [
    "3d8d5ee0-9405-11ed-bb88-7f31106b7d66",
    "8346c2f0-67f2-11ed-92c5-795e43f8dbe8",
    "Slumberland",
    2022
  ],
  [
    "2c89a5d0-18ae-11ed-90bc-af5cef1c81ff",
    "2b863620-0110-11f1-896e-138a5ef9e7dc",
    "Carter",
    2022
  ],
  [
    "7bb96480-b100-11ed-8eb6-d5cdacfd83b6",
    "6d870ee0-010e-11f1-8dbd-11ae8e4917e7",
    "Warriors of Future",
    2022
  ],
  [
    "3e681580-1828-11ed-b789-7b8fbcd8da91",
    "2d00cc20-0110-11f1-abba-47b966c3cdec",
    "Luck",
    2022
  ],
  [
    "63cb1e00-f4c1-11ee-a788-d9b79aabe666",
    "ed642ff0-010c-11f1-a02c-b57bc8506768",
    "The Equalizer 3",
    2023
  ],
  [
    "b1977510-7b31-11ef-9e7f-6f0fb1ae10e8",
    "f59e1fb0-0103-11f1-b315-fbebca1d00d3",
    "The Garfield Movie",
    2024
  ],
  [
    "56e427e0-f4c3-11ee-8935-bfb44f99c053",
    "12869910-010c-11f1-8654-4f4c6d5d0eec",
    "Ruby Gillman, Teenage Kraken",
    2023
  ],
  [
    "e0431670-927f-11ee-beae-bff9b2bbcd91",
    "fc0c03e0-3393-11ee-a677-9f479573276a",
    "Flamin' Hot",
    2023
  ],
  [
    "daec0ca0-ee50-11ed-ad67-e37b89372292",
    "630a4e60-8470-11ed-ac59-494880bfcec8",
    "Glass Onion: A Knives Out Mystery",
    2022
  ],
  [
    "85c3fe20-940b-11ed-bab2-ab444c26c390",
    "8bf94820-2901-11ed-a539-57b79731355f",
    "Samaritan",
    2022
  ],
  [
    "7469a430-b44f-11ee-8cf3-0b1309999dfa",
    "8e694110-0108-11f1-8670-25a0e87d8586",
    "The Boogeyman",
    2023
  ],
  [
    "7938c900-b592-11ec-bd43-d39c09695e83",
    "32464070-0110-11f1-8503-137a0cd78185",
    "Checkered Ninja 2",
    2021
  ],
  [
    "ae734140-35e2-11ee-b0ed-87133f9d2697",
    "e56ddac0-b129-11ed-9336-d757feb52e87",
    "Josee, the Tiger and the Fish",
    2020
  ],
  [
    "ed690f80-6b34-11ed-b68e-c9d0be0f727e",
    "98045fd0-010e-11f1-a073-417a2beed396",
    "Lyle, Lyle, Crocodile",
    2022
  ],
  [
    "3cdf1810-40d7-11ee-928a-8f4423f43527",
    "71b0c730-1401-11ee-b451-9baec52b066d",
    "Salaam Venky",
    2022
  ],
  [
    "de11bb00-eaea-11ec-ad81-4118623f51bc",
    "9b76e2d0-0116-11f1-ab71-b3649a5cb527",
    "The Monkey King: Reborn",
    2021
  ],
  [
    "31f92730-40d2-11ee-89b1-27b63867959e",
    "ad536570-010c-11f1-80f2-57fdc0c440fa",
    "Blood & Gold",
    2023
  ],
  [
    "80d50e80-927e-11ee-bda9-3d00300c3353",
    "c532dc10-8068-11ee-8ea4-fbe8c8f3af80",
    "Oppenheimer",
    2023
  ],
  [
    "2d5c44f0-f4c4-11ee-b0f3-3dcf239827ac",
    "871ab090-31dd-11ee-b1ee-677b5ab45593",
    "Gumraah",
    2023
  ],
  [
    "7054b970-3c16-11ee-beff-fd598966b758",
    "b96c0760-ced9-11ed-9509-2762bb14e905",
    "Kantara",
    2022
  ]
].map(([alias,id,name,year])=>[alias,{id,name,year}]));
const clean = v => String(v ?? '').trim();
const name = v => clean(v).toLowerCase().normalize('NFKC').replace(/\s+/g,' ');
const imdb = x => clean(x?.imdb || x?.imdbId || x?.imdb_id).match(/tt\d{6,12}/i)?.[0]?.toLowerCase() || '';
const year = x => Number(x?.year) || 0;
const ids = x => [x?.id,x?.sourceContentId,...(Array.isArray(x?.sourceMovieAliases)?x.sourceMovieAliases:[])].map(clean).filter(Boolean);
const contradicts = (a,b) => Boolean(imdb(a)&&imdb(b)&&imdb(a)!==imdb(b));
const standardMovie = x => x?.type === 'movie' && x?.contentVariant !== 'operator';
export function mergedMovieSourceAliases(a,b) {
  // Retain provider identities only for exact same-year names or matching IMDb.
  // Never infer an alias when two explicit IMDb IDs conflict.
  if (!standardMovie(a)||!standardMovie(b)||contradicts(a,b)) return [];
  const sameTitle = name(a.name) && name(a.name) === name(b.name) && year(a)>0 && year(a) === year(b);
  const sameImdb = imdb(a)&&imdb(a)===imdb(b);
  return sameTitle||sameImdb ? [...new Set([...ids(a),...ids(b)])] : [];
}
export function findKnownMovieAlias(items,candidate) {
  const id = clean(candidate?.id||candidate?.t_id);
  if (!id) return null;
  const seed = reviewedAliases.get(id);
  const matches = items.filter(item=>{
    if (!standardMovie(item)||contradicts(item,candidate)) return false;
    if (Array.isArray(item.sourceMovieAliases)&&item.sourceMovieAliases.includes(id)) return true;
    return seed && clean(item.id)===seed.id && name(item.name)===name(seed.name) && year(item)===seed.year;
  });
  return matches.length===1 ? matches[0] : null;
}
