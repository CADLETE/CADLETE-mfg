/** ISO 3166-1 alpha-2 codes. Names come from the browser's own locale data,
 * so this list never carries translated strings. */
const CODES =
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ ' +
  'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GI GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP ' +
  'KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ ' +
  'OM PA PE PG PH PK PL PR PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ ' +
  'UA UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW';

export const COUNTRY_CODES: readonly string[] = CODES.split(' ');

/** Countries CADLETE ships to most often, offered first in pickers. */
export const COMMON_COUNTRY_CODES: readonly string[] = ['IN', 'US', 'GB', 'DE', 'CA', 'AU', 'SG', 'AE'];

let names: Intl.DisplayNames | null = null;

export function countryName(code: string | null | undefined): string {
  if (!code) return '';
  try {
    names ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return names.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** [code, name] pairs sorted by name. */
export function countryOptions(): [string, string][] {
  return COUNTRY_CODES.map((c): [string, string] => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
}

export const isCountryCode = (v: string) => COUNTRY_CODES.includes(v.toUpperCase());
