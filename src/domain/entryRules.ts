import { SCHENGEN } from './countries';
import type { LocalDate } from './types';

/**
 * Visa and entry rules for the places Indian and British passport holders
 * go most, written up by hand from official sources and checked on the
 * date given. Rules change often: every rule names its source and the day
 * it was checked, and the app shows both.
 *
 * Keyed "passport:destination", with "SCHENGEN" for the Schengen area and
 * "OCI:IN" for anyone entering India on an OCI card.
 */

/** What a traveller has to sort out before they go. */
export type EntryNeed =
  /** Nothing: no visa, no form to get approved. */
  | 'none'
  /** No visa for a short stay. */
  | 'visaFree'
  /** A visa given at the airport, free or paid there. */
  | 'onArrival'
  /** An online travel authorisation, like ESTA or a free ETA. */
  | 'eta'
  /** A visa applied for online. */
  | 'evisa'
  /** A visa from an embassy, agent or visa centre. */
  | 'visa';

/** An online form to fill in before landing, like India's e-Arrival card. */
export interface EntryForm {
  name: string;
  url: string;
  /** When to fill it in, in words. */
  when: string;
  /** How many hours before landing it can be filled in, when there is a window. */
  hoursBefore?: number;
  /** True when the window counts from the flight's departure, not its landing. */
  fromDeparture?: boolean;
  /** True when it's worth doing but not required. */
  optional?: boolean;
}

export interface EntryRule {
  need: EntryNeed;
  /** The longest stay this rule covers, in days, when it has a limit. */
  maxDays?: number;
  /** Short: "e-visa needed", "No visa for up to 30 days". */
  headline: string;
  /** A sentence or two more. */
  detail?: string;
  /** How to get the visa or authorisation. */
  apply?: {
    url?: string;
    how?: string;
    cost?: string;
    takes?: string;
    /** Days before the flight to start: the visa reminders work back from this. */
    leadDays: number;
  };
  forms?: EntryForm[];
  /** The passport rule, in words. */
  passport: string;
  /** Months the passport must still have left on arrival (0: just the stay). */
  passportMonths: number;
  /** True when those months count from leaving the country, not arriving. */
  passportFromLeaving?: boolean;
  notes?: string[];
  /** The last day a temporary rule applies, like a visa-free trial. After it, check again. */
  until?: LocalDate;
  source: string;
  checked: LocalDate;
  /** Written by AI from the web, not checked by StashCall: shown with a warning, never ticks anything off. */
  ai?: boolean;
}

const CHECKED = '2026-12-17';
const govUk = (slug: string) => `https://www.gov.uk/foreign-travel-advice/${slug}/entry-requirements`;

// Forms shared by both passports.
const TDAC: EntryForm = { name: 'Thailand Digital Arrival Card', url: 'https://tdac.immigration.go.th/', when: 'Within 3 days before you land. Free.', hoursBefore: 72 };
const SGAC: EntryForm = { name: 'SG Arrival Card (with health declaration)', url: 'https://eservices.ica.gov.sg/sgarrivalcard/', when: 'Within 3 days before you land. Free.', hoursBefore: 72 };
const MDAC: EntryForm = { name: 'Malaysia Digital Arrival Card', url: 'https://imigresen-online.imi.gov.my/mdac/main', when: 'Within 3 days before you land. Airlines may ask for it at check-in.', hoursBefore: 72 };
const ALL_INDONESIA: EntryForm = { name: 'All Indonesia arrival card (customs and health)', url: 'https://allindonesia.imigrasi.go.id', when: 'Within 3 days before you land. Free: ignore sites that charge.', hoursBefore: 72 };
const IMUGA: EntryForm = { name: 'IMUGA traveller declaration', url: 'https://imuga.immigration.gov.mv/traveller', when: 'Within 4 days (96 hours) before you land.', hoursBefore: 96 };
const INDIA_ARRIVAL: EntryForm = { name: 'India e-Arrival card', url: 'https://indianvisaonline.gov.in/earrival/', when: 'Within 3 days before you land. Free, every visit.', hoursBefore: 72 };
const AIR_SUVIDHA: EntryForm = { name: 'Air Suvidha health self-declaration', url: 'https://airsuvidha.civilaviation.gov.in', when: 'Within 24 hours before you land.', hoursBefore: 24 };
const NZTD: EntryForm = { name: 'New Zealand Traveller Declaration', url: 'https://www.travellerdeclaration.govt.nz', when: 'From 24 hours before your flight, by passport control at the latest. Free.', hoursBefore: 24, fromDeparture: true };
const MAURITIUS: EntryForm = { name: 'Mauritius All in One travel form', url: 'https://safemauritius.govmu.org/', when: 'Before you fly. Print it or keep the QR code for the airport.' };
const VISIT_JAPAN: EntryForm = { name: 'Visit Japan Web (immigration and customs)', url: 'https://services.digital.go.jp/en/visit-japan-web/', when: 'Before you fly, to get through the airport faster.', optional: true };
const BALI_LEVY = 'Bali charges foreign tourists a levy of IDR 150,000, paid online at lovebali.baliprov.go.id or on arrival.';
const EES = 'The EU Entry/Exit System takes your fingerprints and photo at the border on your first visit: allow extra time.';

const RULES: Record<string, EntryRule> = {
  // ---------- British passport (source: GOV.UK foreign travel advice) ----------
  'GB:AE': {
    need: 'onArrival',
    maxDays: 90,
    headline: 'Free visa on arrival',
    detail: 'Stamped at immigration: up to 90 days in any 180.',
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: govUk('united-arab-emirates'),
    checked: CHECKED,
  },
  'GB:TH': {
    need: 'visaFree',
    maxDays: 30,
    headline: 'No visa for up to 30 days',
    forms: [TDAC],
    passport: 'At least 6 months left when you arrive, and a blank page.',
    passportMonths: 6,
    source: govUk('thailand'),
    checked: CHECKED,
  },
  'GB:SG': {
    need: 'visaFree',
    maxDays: 30,
    headline: 'No visa needed',
    detail: 'The officer sets your stay, usually 30 to 90 days.',
    forms: [SGAC],
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: govUk('singapore'),
    checked: CHECKED,
  },
  'GB:VN': {
    need: 'visaFree',
    maxDays: 45,
    headline: 'No visa for up to 45 days',
    detail: 'For longer, get an e-visa for up to 90 days at evisa.gov.vn (US$25 single entry, US$50 multiple).',
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    notes: ['Check the exit date stamped in your passport is 45 days on.'],
    source: govUk('vietnam'),
    checked: CHECKED,
  },
  'GB:MY': {
    need: 'visaFree',
    maxDays: 90,
    headline: 'No visa for up to 90 days',
    forms: [MDAC],
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: govUk('malaysia'),
    checked: CHECKED,
  },
  'GB:ID': {
    need: 'onArrival',
    maxDays: 30,
    headline: 'Visa on arrival, IDR 500,000',
    detail: '30 days, paid at the airport by cash or card. Or apply online a week ahead (e-VOA) to skip the queue.',
    apply: { url: 'https://evisa.imigrasi.go.id', cost: 'IDR 500,000', leadDays: 7 },
    forms: [ALL_INDONESIA],
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    notes: ['Bring proof of a return or onward flight.', BALI_LEVY],
    source: govUk('indonesia'),
    checked: CHECKED,
  },
  'GB:LK': {
    need: 'eta',
    maxDays: 30,
    headline: 'Free ETA needed',
    detail: 'An online travel authorisation for 30 days. Apply before you fly.',
    apply: { url: 'https://www.eta.gov.lk/slvisa/', cost: 'Free', leadDays: 7 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: govUk('sri-lanka'),
    checked: CHECKED,
  },
  'GB:MV': {
    need: 'onArrival',
    maxDays: 30,
    headline: 'Free visa on arrival',
    detail: '30 days.',
    forms: [IMUGA],
    passport: 'At least 1 month left when you arrive.',
    passportMonths: 1,
    source: govUk('maldives'),
    checked: CHECKED,
  },
  'GB:NP': {
    need: 'onArrival',
    headline: 'Visa on arrival, paid at the airport',
    detail: 'Fill in the online form up to 15 days before, then pay at the airport. Bring US dollars in cash in case cards fail.',
    apply: { url: 'https://nepaliport.immigration.gov.np', cost: 'Depends on length of stay', leadDays: 15 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    notes: ['You may be asked for travel insurance and your first night\'s booking.'],
    source: govUk('nepal'),
    checked: CHECKED,
  },
  'GB:JP': {
    need: 'visaFree',
    maxDays: 90,
    headline: 'No visa for up to 90 days',
    forms: [VISIT_JAPAN],
    passport: 'Valid for your whole stay, with a blank page.',
    passportMonths: 0,
    source: govUk('japan'),
    checked: CHECKED,
  },
  'GB:HK': {
    need: 'visaFree',
    maxDays: 180,
    headline: 'No visa for up to 6 months',
    passport: 'At least 1 month left after you leave.',
    passportMonths: 1,
    passportFromLeaving: true,
    source: govUk('hong-kong'),
    checked: CHECKED,
  },
  'GB:QA': {
    need: 'onArrival',
    maxDays: 30,
    headline: 'Free visa waiver on arrival',
    detail: 'Up to 30 days.',
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: govUk('qatar'),
    checked: CHECKED,
  },
  'GB:SA': {
    need: 'evisa',
    maxDays: 90,
    headline: 'Tourist e-visa needed',
    detail: 'Apply online before you go, or get it on arrival at any international airport. Valid a year, up to 90 days in Saudi.',
    apply: { url: 'https://visa.visitsaudi.com/', leadDays: 7 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: govUk('saudi-arabia'),
    checked: CHECKED,
  },
  'GB:TR': {
    need: 'visaFree',
    maxDays: 90,
    headline: 'No visa for up to 90 days',
    detail: '90 days in any 180.',
    passport: 'At least 150 days left when you arrive, and a blank page.',
    passportMonths: 5,
    source: govUk('turkey'),
    checked: CHECKED,
  },
  'GB:US': {
    need: 'eta',
    maxDays: 90,
    headline: 'ESTA needed',
    detail: 'An online travel authorisation, valid 2 years. Only use the official site: others charge more.',
    apply: { url: 'https://esta.cbp.dhs.gov/', cost: 'About US$41', takes: 'Usually within 3 days', leadDays: 21 },
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    source: govUk('usa'),
    checked: CHECKED,
  },
  'GB:CA': {
    need: 'eta',
    headline: 'eTA needed to fly in',
    detail: 'An online travel authorisation, linked to your passport.',
    apply: { url: 'https://ircc.canada.ca/english/visit/visas.asp', cost: 'CAD 7', takes: 'Usually minutes, sometimes days', leadDays: 14 },
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    source: govUk('canada'),
    checked: CHECKED,
  },
  'GB:AU': {
    need: 'eta',
    headline: 'eVisitor or ETA needed',
    detail: 'eVisitor is free online; the ETA is through the Australian ETA app with a service fee.',
    apply: { url: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/evisitor-651', cost: 'eVisitor free', leadDays: 21 },
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    notes: ['Fill in the Incoming Passenger Card and declare food, plants and animal products.'],
    source: govUk('australia'),
    checked: CHECKED,
  },
  'GB:NZ': {
    need: 'eta',
    maxDays: 90,
    headline: 'NZeTA needed',
    detail: 'An online travel authorisation, valid 2 years, plus the tourist levy paid with it.',
    apply: { url: 'https://www.immigration.govt.nz/new-zealand-visas/apply-for-a-visa/about-visa/nzeta', takes: 'Up to 72 hours', leadDays: 14 },
    forms: [NZTD],
    passport: 'At least 3 months left after you leave New Zealand.',
    passportMonths: 3,
    passportFromLeaving: true,
    source: govUk('new-zealand'),
    checked: CHECKED,
  },
  'GB:SCHENGEN': {
    need: 'visaFree',
    maxDays: 90,
    headline: 'No visa for up to 90 days in 180',
    detail: 'Days in any Schengen country count together.',
    passport: 'Issued less than 10 years before you arrive, and at least 3 months left after you leave.',
    passportMonths: 3,
    passportFromLeaving: true,
    notes: [EES, 'ETIAS, the EU travel authorisation, has not started yet.'],
    source: govUk('spain'),
    checked: CHECKED,
  },
  'GB:IE': {
    need: 'none',
    headline: 'No visa or passport check from the UK',
    detail: 'Common Travel Area. Airlines still ask for photo ID, usually your passport.',
    passport: 'No passport rule from the UK; bring photo ID.',
    passportMonths: 0,
    source: govUk('ireland'),
    checked: CHECKED,
  },
  'GB:IN': {
    need: 'evisa',
    headline: 'e-visa needed',
    detail: 'Unless you have an OCI card. Apply on the official site only; other sites charge more.',
    apply: { url: 'https://indianvisaonline.gov.in/evisa/tvoa.html', takes: 'Usually 3 to 5 days', leadDays: 21 },
    forms: [INDIA_ARRIVAL, AIR_SUVIDHA],
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    source: govUk('india'),
    checked: CHECKED,
  },
  'GB:EG': {
    need: 'onArrival',
    maxDays: 30,
    headline: 'Visa on arrival, US$30 cash',
    detail: 'Or get the e-visa before you go. In Cairo the airport visa is digital, US$36 by card.',
    apply: { url: 'https://visa2egypt.gov.eg', leadDays: 14 },
    passport: 'At least 6 months left when you arrive, and a blank page.',
    passportMonths: 6,
    notes: ['Flying into Sharm El-Sheikh for under 15 days and staying in the Sinai resorts needs no visa.'],
    source: govUk('egypt'),
    checked: CHECKED,
  },
  'GB:KR': {
    need: 'visaFree',
    maxDays: 90,
    headline: 'No visa for up to 90 days',
    detail: 'No K-ETA needed until the end of 2027.',
    forms: [{ name: 'Korea e-Arrival card', url: 'https://www.e-arrivalcard.go.kr/portal/main/index.do', when: 'Within 3 days before you land, or on paper.', hoursBefore: 72, optional: true }],
    passport: 'Valid until you leave.',
    passportMonths: 0,
    source: govUk('south-korea'),
    checked: CHECKED,
  },
  'GB:CN': {
    need: 'visaFree',
    maxDays: 30,
    headline: 'No visa for up to 30 days',
    detail: 'For tourism, business and visiting family, until the end of 2028.',
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    until: '2028-12-31',
    source: govUk('china'),
    checked: CHECKED,
  },
  'GB:MU': {
    need: 'visaFree',
    maxDays: 60,
    headline: 'No visa for up to 60 days',
    forms: [MAURITIUS],
    passport: 'Valid for your whole stay, with a blank page.',
    passportMonths: 0,
    notes: ['Bring proof of a return or onward flight.'],
    source: govUk('mauritius'),
    checked: CHECKED,
  },
  'GB:ZA': {
    need: 'visaFree',
    maxDays: 90,
    headline: 'No visa for up to 90 days',
    detail: 'Since July 2026 every traveller fills in an online traveller declaration before travelling.',
    passport: 'At least 30 days left after you leave, and 2 blank pages.',
    passportMonths: 1,
    passportFromLeaving: true,
    notes: ['Children have extra document rules: check with South African Home Affairs.'],
    source: govUk('south-africa'),
    checked: CHECKED,
  },

  // ---------- OCI card holders, any passport ----------
  'OCI:IN': {
    need: 'none',
    headline: 'No visa needed with your OCI card',
    detail: 'Carry your OCI card, or the e-OCI, with the passport it is linked to.',
    forms: [INDIA_ARRIVAL, AIR_SUVIDHA],
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    source: govUk('india'),
    checked: CHECKED,
  },

  // ---------- Indian passport ----------
  'IN:AE': {
    need: 'evisa',
    headline: 'Visa needed before you fly',
    detail: 'Get a tourist visa online through your airline, a travel agent or the UAE\'s ICP. With a valid US visa or green card, or an EU visa or residence permit, you can get a 14-day visa on arrival.',
    apply: { url: 'https://icp.gov.ae/en/', takes: 'Usually a few working days', leadDays: 21 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://icp.gov.ae/en/',
    checked: CHECKED,
  },
  'IN:TH': {
    need: 'visaFree',
    maxDays: 30,
    headline: 'No visa for up to 30 days',
    forms: [TDAC],
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://newdelhi.thaiembassy.org/en/content/latest-update-on-revision-to-thailand-s-visa-exemp',
    checked: CHECKED,
  },
  'IN:SG': {
    need: 'visa',
    headline: 'Visa needed, through an authorised agent',
    detail: 'Apply through one of the High Commission\'s authorised visa agents; you don\'t need a flight booked first.',
    apply: { url: 'https://new-delhi.mfa.gov.sg/consular-services/visa-information/', cost: '₹2,100, plus up to ₹1,300 agent fee', takes: '3 to 5 working days', leadDays: 30 },
    forms: [SGAC],
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://new-delhi.mfa.gov.sg/consular-services/visa-information/',
    checked: CHECKED,
  },
  'IN:VN': {
    need: 'evisa',
    maxDays: 90,
    headline: 'e-visa needed',
    detail: 'Up to 90 days. Apply on the official site only: other sites charge more.',
    apply: { url: 'https://evisa.gov.vn', cost: 'US$25 single entry, US$50 multiple', takes: 'About 3 working days', leadDays: 21 },
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    notes: ['Flying straight to Phu Quoc and staying on the island: up to 30 days without a visa.'],
    source: 'https://evisa.gov.vn',
    checked: CHECKED,
  },
  'IN:MY': {
    need: 'visaFree',
    maxDays: 30,
    headline: 'No visa for up to 30 days',
    detail: 'A trial that runs to 31 December 2026, unless Malaysia extends it.',
    forms: [MDAC],
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    until: '2026-12-31',
    source: 'https://www.kln.gov.my/web/ind_new-delhi/requirement_foreigner',
    checked: CHECKED,
  },
  'IN:ID': {
    need: 'onArrival',
    maxDays: 30,
    headline: 'Visa on arrival, IDR 500,000',
    detail: '30 days for tourism. Or apply online a week ahead (e-VOA) to skip the queue.',
    apply: { url: 'https://evisa.imigrasi.go.id', cost: 'IDR 500,000', leadDays: 7 },
    forms: [ALL_INDONESIA],
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    notes: ['Bring proof of a return or onward flight.', BALI_LEVY],
    source: 'https://www.imigrasi.go.id',
    checked: CHECKED,
  },
  'IN:LK': {
    need: 'eta',
    maxDays: 30,
    headline: 'Free ETA',
    detail: '30 days for tourism. Apply online before you fly to save time at the airport.',
    apply: { url: 'https://www.eta.gov.lk/slvisa/', cost: 'Free', leadDays: 7 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://www.eta.gov.lk/slvisa/',
    checked: CHECKED,
  },
  'IN:MV': {
    need: 'onArrival',
    headline: 'Free visa on arrival',
    forms: [IMUGA],
    passport: 'At least 1 month left when you arrive.',
    passportMonths: 1,
    notes: ['Bring your hotel booking and return ticket.'],
    source: 'http://www.immigration.gov.mv/',
    checked: CHECKED,
  },
  'IN:NP': {
    need: 'none',
    headline: 'No visa needed',
    detail: 'Indian citizens can enter with a passport or a voter ID with photo.',
    passport: 'Passport or voter ID with photo.',
    passportMonths: 0,
    notes: ['Children can use a school ID or birth certificate: check with your airline.'],
    source: 'https://www.immigration.gov.np',
    checked: CHECKED,
  },
  'IN:JP': {
    need: 'visa',
    headline: 'Visa needed, through VFS',
    detail: 'Submit at a VFS centre (no appointment needed); the visa comes as an eVISA. Apply from 3 months before.',
    apply: { url: 'https://www.in.emb-japan.go.jp/itpr_en/Visa.html', cost: '₹500 plus VFS fee', takes: 'Varies, can\'t be rushed', leadDays: 45 },
    forms: [VISIT_JAPAN],
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    source: 'https://www.in.emb-japan.go.jp/itpr_en/Visa.html',
    checked: CHECKED,
  },
  'IN:HK': {
    need: 'eta',
    maxDays: 14,
    headline: 'Free Pre-arrival Registration needed',
    detail: 'Then up to 14 days per visit, for 6 months.',
    apply: { url: 'https://www.gov.hk/en/apps/immdes2indianparreg.htm', cost: 'Free', leadDays: 7 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://www.immd.gov.hk/eng/services/visas/pre-arrival_registration_for_indian_nationals.html',
    checked: CHECKED,
  },
  'IN:QA': {
    need: 'visaFree',
    maxDays: 30,
    headline: 'No visa for up to 30 days',
    detail: 'You need a return ticket and a hotel booked through Discover Qatar.',
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://www.goodreturns.in/classroom/qatar-visa-for-indians-2026-entry-rules-health-insurance-transit-options-011-1515741.html',
    checked: CHECKED,
  },
  'IN:SA': {
    need: 'visa',
    headline: 'Visa needed',
    detail: 'With a valid US, UK or Schengen visa you can get the tourist e-visa or a visa on arrival. Otherwise apply through the embassy\'s visa centre.',
    apply: { url: 'https://visa.visitsaudi.com/', leadDays: 30 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://visa.visitsaudi.com/',
    checked: CHECKED,
  },
  'IN:TR': {
    need: 'visa',
    headline: 'Visa needed',
    detail: 'With a valid Schengen, US, UK or Irish visa or residence permit you can get an e-visa online. Otherwise apply through the embassy\'s visa centre.',
    apply: { url: 'https://www.evisa.gov.tr', leadDays: 30 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://www.mfa.gov.tr/general-information-about-turkish-visas.en.mfa',
    checked: CHECKED,
  },
  'IN:GB': {
    need: 'visa',
    headline: 'Visitor visa needed',
    detail: 'Apply online, then give fingerprints and a photo at a visa centre. A decision usually takes about 3 weeks.',
    apply: { url: 'https://www.gov.uk/standard-visitor', cost: '£135', takes: 'About 3 weeks', leadDays: 60 },
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    source: 'https://www.gov.uk/standard-visitor',
    checked: CHECKED,
  },
  'IN:US': {
    need: 'visa',
    headline: 'Visa needed: book the interview early',
    detail: 'B1/B2 visitor visa. Interview waits in India have been 6 to 12 months.',
    apply: { url: 'https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html', cost: 'US$185 and up', takes: 'Months, mostly waiting for an interview', leadDays: 365 },
    passport: 'At least 6 months left after your stay, for most travellers.',
    passportMonths: 6,
    passportFromLeaving: true,
    source: 'https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html',
    checked: CHECKED,
  },
  'IN:CA': {
    need: 'visa',
    headline: 'Visitor visa needed',
    detail: 'Apply online, then give fingerprints at a visa centre. Applications from India have taken about 12 weeks.',
    apply: { url: 'https://ircc.canada.ca/english/visit/visas.asp', cost: 'CAD 185 with fingerprints', takes: 'About 12 weeks', leadDays: 120 },
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    source: 'https://ircc.canada.ca/english/visit/visas.asp',
    checked: CHECKED,
  },
  'IN:AU': {
    need: 'evisa',
    headline: 'Visitor visa (subclass 600) needed',
    detail: 'Apply online through ImmiAccount.',
    apply: { url: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/visitor-600', cost: 'AUD 250', takes: 'Several weeks', leadDays: 60 },
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    notes: ['Fill in the Incoming Passenger Card and declare food, plants and animal products.'],
    source: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/visitor-600',
    checked: CHECKED,
  },
  'IN:NZ': {
    need: 'evisa',
    headline: 'Visitor visa needed',
    detail: 'Apply online with Immigration New Zealand.',
    apply: { url: 'https://www.immigration.govt.nz/new-zealand-visas', takes: 'Several weeks', leadDays: 60 },
    forms: [NZTD],
    passport: 'At least 3 months left after you leave New Zealand.',
    passportMonths: 3,
    passportFromLeaving: true,
    source: 'https://www.immigration.govt.nz/new-zealand-visas',
    checked: CHECKED,
  },
  'IN:SCHENGEN': {
    need: 'visa',
    headline: 'Schengen visa needed',
    detail: 'Apply to the country you\'ll spend longest in, from 6 months to 15 days before. Aim for 30 to 45 days ahead: appointments fill up.',
    apply: { how: 'Book through that country\'s visa centre in India.', cost: '€90 (children 6 to 12: €45)', takes: '15 days or more', leadDays: 60 },
    passport: 'Issued less than 10 years before you arrive, and at least 3 months left after you leave.',
    passportMonths: 3,
    passportFromLeaving: true,
    notes: [EES, 'Travel insurance of at least €30,000 is part of the application.'],
    source: 'https://www.businesstoday.in/nri/visa/story/applying-for-a-schengen-visa-in-2026-costs-new-digital-rules-what-changes-what-remains-same-details-here-514997-2026-02-06',
    checked: CHECKED,
  },
  'IN:IE': {
    need: 'visa',
    headline: 'Visa needed',
    detail: 'Apply online with Irish Immigration, then hand in documents at the visa centre. A valid UK visitor visa can cover Ireland under the British Irish Visa Scheme.',
    apply: { url: 'https://www.irishimmigration.ie', cost: '€60', takes: 'Several weeks', leadDays: 60 },
    passport: 'At least 6 months left after you leave.',
    passportMonths: 6,
    passportFromLeaving: true,
    source: 'https://www.irishimmigration.ie',
    checked: CHECKED,
  },
  'IN:EG': {
    need: 'evisa',
    maxDays: 30,
    headline: 'e-visa needed',
    detail: '30 days. Apply on the official site.',
    apply: { url: 'https://visa2egypt.gov.eg', cost: 'US$25 single entry', leadDays: 14 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://visa2egypt.gov.eg',
    checked: CHECKED,
  },
  'IN:MU': {
    need: 'visaFree',
    maxDays: 90,
    headline: 'No visa for up to 90 days',
    forms: [MAURITIUS],
    passport: 'Valid for your whole stay.',
    passportMonths: 0,
    notes: ['Bring proof of a return or onward flight and your hotel booking.'],
    source: 'https://safemauritius.govmu.org/',
    checked: CHECKED,
  },
  'IN:KR': {
    need: 'visa',
    headline: 'Visa needed',
    detail: 'Apply through the Korean visa centre in India.',
    apply: { url: 'https://www.visa.go.kr', takes: 'A few weeks', leadDays: 45 },
    passport: 'At least 6 months left when you arrive.',
    passportMonths: 6,
    source: 'https://www.visa.go.kr',
    checked: CHECKED,
  },
  'IN:CN': {
    need: 'visa',
    headline: 'Visa needed',
    detail: 'Apply through the Chinese Visa Application Service Centre.',
    apply: { url: 'https://www.visaforchina.cn', takes: 'A few weeks', leadDays: 45 },
    passport: 'At least 6 months left when you arrive, and 2 blank pages.',
    passportMonths: 6,
    source: 'https://www.visaforchina.cn',
    checked: CHECKED,
  },
};

/**
 * The checked rule for a passport going to a country, if there is one.
 * An OCI card holder entering India uses the OCI rule, whatever the passport.
 */
export function entryRule(passport: string, country: string, opts: { oci?: boolean } = {}): EntryRule | undefined {
  if (country === 'IN' && opts.oci && passport !== 'IN') return RULES['OCI:IN'];
  return RULES[`${passport}:${SCHENGEN.has(country) ? 'SCHENGEN' : country}`];
}

/** Every rule, for tests and for the destinations list. */
export function allRules(): Record<string, EntryRule> {
  return RULES;
}
