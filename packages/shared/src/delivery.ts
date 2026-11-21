/** Delivery terms and import details a customer gives on a job (API: src/delivery). */

export type DeliveryTerms = 'EXW' | 'FOB' | 'DAP' | 'DDP' | 'NOT_SURE';
export type YesNo = 'YES' | 'NO' | 'NOT_SURE';

export interface DeliveryAnswersDto {
  terms: DeliveryTerms;
  country: string;
  city?: string;
  postalCode?: string;
  addressType?: 'BUSINESS' | 'RESIDENTIAL';
  importer?: 'CUSTOMER' | 'CADLETE' | 'NOT_SURE';
  customsBond?: YesNo;
  importId?: string;
  taxRegistered?: YesNo;
  hsCode?: string;
  speed?: 'FASTEST' | 'BALANCED' | 'CHEAPEST' | 'NOT_SURE';
  neededBy?: string;
  notes?: string;
}

/** The terms in the customer's words, with the Incoterm in brackets. */
export const DELIVERY_TERMS: { value: DeliveryTerms; label: string; hint: string }[] = [
  {
    value: 'DDP',
    label: 'To my door, duty paid (DDP)',
    hint: 'CADLETE ships, clears customs and pays the import duty. Nothing more to pay on arrival.',
  },
  {
    value: 'DAP',
    label: 'To my door, I pay the import duty (DAP)',
    hint: 'CADLETE ships to your address. You or your courier clear customs and pay the duty.',
  },
  { value: 'FOB', label: 'To the port or airport in India (FOB)', hint: 'CADLETE clears export. Your forwarder ships it on.' },
  { value: 'EXW', label: 'Collected from CADLETE (EXW)', hint: 'Your forwarder collects the packed parts from our factory.' },
  { value: 'NOT_SURE', label: 'Not sure', hint: 'Your engineer suggests the best option for your country and quantity.' },
];

export const DELIVERY_TERMS_LABEL: Record<DeliveryTerms, string> = Object.fromEntries(
  DELIVERY_TERMS.map((t) => [t.value, t.label]),
) as Record<DeliveryTerms, string>;

export const DELIVERY_SPEED_LABEL: Record<NonNullable<DeliveryAnswersDto['speed']>, string> = {
  FASTEST: 'Fastest',
  BALANCED: 'Balanced',
  CHEAPEST: 'Lowest cost',
  NOT_SURE: 'Not sure',
};

export const IMPORTER_LABEL: Record<NonNullable<DeliveryAnswersDto['importer']>, string> = {
  CUSTOMER: 'My company',
  CADLETE: 'CADLETE or its customs broker',
  NOT_SURE: 'Not sure',
};

const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' ');
export const isEuCountry = (c: string) => EU.includes(c.toUpperCase());

/** The import ID a country's customs asks for, and whether it has a VAT or GST question. */
export function importQuestions(country: string): { idLabel: string; idHint: string; bond: boolean; taxLabel: string | null } {
  const c = country.toUpperCase();
  if (c === 'US') return { idLabel: 'EIN or CBP importer number', idHint: 'Used on the customs entry.', bond: true, taxLabel: null };
  if (c === 'GB' || isEuCountry(c))
    return { idLabel: 'EORI number', idHint: 'Starts with your country code, for example GB or DE.', bond: false, taxLabel: 'VAT' };
  if (c === 'CA')
    return {
      idLabel: 'Business number (BN) with an import account',
      idHint: 'For example 123456789RM0001.',
      bond: false,
      taxLabel: 'GST/HST',
    };
  if (c === 'AU') return { idLabel: 'ABN', idHint: 'Australian Business Number.', bond: false, taxLabel: 'GST' };
  if (c === 'SG') return { idLabel: 'UEN', idHint: 'Unique Entity Number.', bond: false, taxLabel: 'GST' };
  return { idLabel: 'Import or tax ID', idHint: 'If your customs asks for one.', bond: false, taxLabel: null };
}
