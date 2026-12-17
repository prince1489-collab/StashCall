/**
 * Country names by ISO 3166 code, for passports and destinations. Covers
 * every country in the airport table and the usual passports of the people
 * StashCall is for; anything else is shown by its code.
 */
export const COUNTRIES: Record<string, string> = {
  AE: 'United Arab Emirates',
  AT: 'Austria',
  AU: 'Australia',
  BD: 'Bangladesh',
  BE: 'Belgium',
  BH: 'Bahrain',
  BR: 'Brazil',
  BT: 'Bhutan',
  CA: 'Canada',
  CH: 'Switzerland',
  CN: 'China',
  CZ: 'Czechia',
  DE: 'Germany',
  DK: 'Denmark',
  EG: 'Egypt',
  ES: 'Spain',
  FI: 'Finland',
  FR: 'France',
  GB: 'United Kingdom',
  GR: 'Greece',
  HK: 'Hong Kong',
  HU: 'Hungary',
  ID: 'Indonesia',
  IE: 'Ireland',
  IL: 'Israel',
  IN: 'India',
  IS: 'Iceland',
  IT: 'Italy',
  JP: 'Japan',
  KE: 'Kenya',
  KR: 'South Korea',
  LK: 'Sri Lanka',
  MU: 'Mauritius',
  MV: 'Maldives',
  MX: 'Mexico',
  MY: 'Malaysia',
  NG: 'Nigeria',
  NL: 'Netherlands',
  NO: 'Norway',
  NP: 'Nepal',
  NZ: 'New Zealand',
  OM: 'Oman',
  PH: 'Philippines',
  PK: 'Pakistan',
  PL: 'Poland',
  PT: 'Portugal',
  QA: 'Qatar',
  SA: 'Saudi Arabia',
  SE: 'Sweden',
  SG: 'Singapore',
  TH: 'Thailand',
  TR: 'Turkey',
  US: 'United States',
  VN: 'Vietnam',
  ZA: 'South Africa',
};

/** "Indian passport", "British passport": the passports people pick most. */
const ADJECTIVES: Record<string, string> = {
  IN: 'Indian',
  GB: 'British',
  US: 'US',
  CA: 'Canadian',
  AU: 'Australian',
  NZ: 'New Zealand',
  IE: 'Irish',
  PK: 'Pakistani',
  BD: 'Bangladeshi',
  LK: 'Sri Lankan',
  NP: 'Nepali',
};

/** The passports offered first when picking one. */
export const COMMON_PASSPORTS = ['IN', 'GB', 'US', 'CA', 'AU'];

/** Schengen members: one set of entry rules for all of them. */
export const SCHENGEN = new Set([
  'AT', 'BE', 'BG', 'HR', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IS', 'IT', 'LV', 'LI', 'LT', 'LU', 'MT', 'NL',
  'NO', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'CH',
]);

export function countryName(code: string): string {
  return COUNTRIES[code] ?? code;
}

export function passportName(code: string): string {
  return `${ADJECTIVES[code] ?? countryName(code)} passport`;
}

/** Countries whose names start with, or contain, what was typed. */
export function searchCountries(query: string): string[] {
  const q = query.trim().toLowerCase();
  const all = Object.keys(COUNTRIES).sort((a, b) => COUNTRIES[a].localeCompare(COUNTRIES[b]));
  if (!q) return all;
  const starts = all.filter((c) => COUNTRIES[c].toLowerCase().startsWith(q) || c.toLowerCase() === q);
  const contains = all.filter((c) => !starts.includes(c) && COUNTRIES[c].toLowerCase().includes(q));
  return [...starts, ...contains];
}
