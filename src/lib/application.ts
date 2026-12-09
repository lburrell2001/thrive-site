// The application at /apply: its choices, how it scores, and the package it
// points to. Pure; the form, the route and the contact panel share it.

import type { Fit } from './fitScore';

export const TIMELINES = { asap: 'ASAP', '1_3': '1–3 months', '3_6': '3–6 months', exploring: 'Just exploring' } as const;
export const INVESTMENTS = { under_800: 'Under $800', '800_1250': '$800–$1,250', '1250_3500': '$1,250–$3,500', '3500_plus': '$3,500+' } as const;
export const OWNED = { yes: 'Yes', no: 'No', unsaid: 'Prefer not to say' } as const;
export const PAGES = { '1_5': '1–5 pages', '6_15': '6–15 pages', '16_25': '16–25 pages', store: 'Online store' } as const;

/** Which free check brought them here: Website Check leads get two more questions. */
export type ApplyKind = 'brand' | 'website';

export interface ApplyAnswers {
  runs_it: boolean;
  story: string;
  sells: string;
  not_working: string;
  bold: boolean;
  owned: keyof typeof OWNED;
  location: string;
  timeline: keyof typeof TIMELINES;
  investment: keyof typeof INVESTMENTS;
  pages?: keyof typeof PAGES;
  needs_booking?: boolean;
}

export interface Application { kind: ApplyKind; at: string; answers: ApplyAnswers; package: string | null }

export const ASK: Record<keyof ApplyAnswers, string> = {
  runs_it: 'Do you, the owner, run the business day to day and handle your own social and DMs?',
  story: 'What’s the story behind the business?',
  sells: 'What do you sell, and who buys it?',
  not_working: 'What’s not working about how your brand or website looks today?',
  bold: 'Do you want your brand to feel bold, warm and colorful rather than minimal and safe?',
  owned: 'Is the business Black-owned or woman-owned?',
  location: 'Where are you located?',
  timeline: 'When do you want to start?',
  investment: 'What are you ready to invest?',
  pages: 'How many pages do you think you need?',
  needs_booking: 'Do you need booking or online sales?',
};

/** An answer in words. */
export function answerText(key: keyof ApplyAnswers, a: ApplyAnswers): string {
  const v = a[key];
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (!v) return '';
  const words: Record<string, Record<string, string>> = { owned: OWNED, timeline: TIMELINES, investment: INVESTMENTS, pages: PAGES };
  return words[key]?.[v] ?? v;
}

// "Mentions health, beauty, food, retail or hospitality", in the words people use.
const VISUAL = new RegExp(`\\b(${[
  // health
  'health\\w*', 'wellness', 'fitness', 'gyms?', 'yoga', 'pilates', 'nutrition\\w*', 'supplements?', 'herbal\\w*', 'doulas?', 'clinics?', 'dent(al|ists?)', 'chiropract\\w*', 'massages?', 'therap(y|ists?)', 'med ?spas?', 'personal train\\w*',
  // beauty
  'beauty', 'hair\\w*', 'salons?', 'barber\\w*', 'lash\\w*', 'brows?', 'nails?', 'make-?up', 'cosmetics?', 'skin ?care', 'skin', 'spas?', 'esthetic\\w*', 'aesthetic(ian|s)\\w*', 'braid\\w*', 'locs', 'wigs?', 'fragrances?', 'perfumes?', 'soaps?', 'body butters?',
  // food
  'foods?', 'restaurants?', 'cafes?', 'cafés?', 'coffee\\w*', 'teas?', 'baker\\w*', 'bak(ed|ing)', 'cakes?', 'cookies?', 'cupcakes?', 'desserts?', 'sweets', 'cater\\w*', 'chefs?', 'meals?', 'bbq', 'barbecue', 'sauces?', 'seasonings?', 'spices?', 'snacks?', 'juices?', 'smoothies?', 'lemonade', 'drinks?', 'beverages?', 'wines?', 'breweries', 'brewery', 'cocktails?', 'bartend\\w*', 'tacos?', 'ice cream', 'candy',
  // retail
  'retail\\w*', 'boutiques?', 'shops?', 'stores?', 'cloth(es|ing)', 'apparel', 'fashion', 'shoes?', 'sneakers?', 'jewel\\w*', 'accessories', 'handbags?', 'candles?', 'gifts?', 'florists?', 'flowers?', 'plants?', 'home decor', 't-?shirts?', 'merch\\w*', 'stationery',
  // hospitality
  'hospitality', 'hotels?', 'inns?', 'bed and breakfast', 'air ?bnbs?', 'vacation rentals?', 'short[- ]term rentals?', 'venues?', 'lounges?', 'bars?', 'nightclubs?', 'resorts?', 'event spaces?',
].join('|')})\\b`, 'i');

const LOCAL = /\b(dfw|d\.f\.w|dallas|fort worth|ft\.? worth|north texas|metroplex|arlington|plano|frisco|irving|garland|mckinney|mesquite|carrollton|denton|lewisville|richardson|allen|grand prairie|mansfield|desoto|de soto|cedar hill|duncanville|lancaster|rowlett|rockwall|wylie|flower mound|euless|bedford|hurst|grapevine|southlake|coppell|keller|prosper|celina|little elm|the colony|addison|farmers branch|red oak|waxahachie|midlothian|burleson|glenn heights|forney|balch springs|haltom city|north richland hills|colleyville|amarillo)\b/i;
// A place name shared with another state doesn't count.
const ELSEWHERE = /\b(arlington|lancaster|bedford|allen|plano|desoto|keller|addison|mansfield|garland|denton|burleson|richardson|hurst|dallas),?\s+(va|virginia|pa|pennsylvania|ca|california|in|indiana|il|illinois|ma|massachusetts|oh|ohio|ga|georgia|nc|mo|missouri|wa)\b/i;

/** Their score out of 10, as a fit with its breakdown. `wantsBookings`: their Website Check said so. */
export function scoreApplication(a: ApplyAnswers, kind: ApplyKind, wantsBookings = false): Pick<Fit, 'scores' | 'capped'> {
  const needsBookings = kind === 'website' && (wantsBookings || (a.needs_booking === true && a.pages !== 'store'));
  return {
    scores: {
      founder: a.runs_it ? 2 : 0,
      story: a.story.trim().length > 40 ? 2 : 0,
      visual: VISUAL.test(a.sells) || needsBookings ? 2 : 0,
      budget: a.investment === '1250_3500' || a.investment === '3500_plus' ? 2 : a.investment === '800_1250' ? 1 : 0,
      bold: a.bold ? 1 : 0,
      local: a.owned === 'yes' && LOCAL.test(a.location) && !ELSEWHERE.test(a.location) ? 1 : 0,
    },
    capped: a.investment === 'under_800',
  };
}

const BRAND_WORK = /\b(brand\w*|logos?|colou?rs?|fonts?|visuals?|identity|inconsistent|outdated|dated|generic|boring|bland|messy|unprofessional)\b/i;

/** Website Check only, and never shown to them. */
export function recommendPackage(a: ApplyAnswers, noSite: boolean): string | null {
  if (noSite && BRAND_WORK.test(a.not_working)) return 'True Color';
  switch (a.pages) {
    case '1_5': return 'Starter';
    case '6_15': return 'Medium';
    case '16_25': return 'Large';
    case 'store': return 'Shopify';
    default: return null;
  }
}
