const COUNTRY_NAMES = {
  US: 'USA',
  UK: 'United Kingdom',
  GB: 'United Kingdom',
  CN: 'China',
  TR: 'Turkey',
  DE: 'Germany',
  GR: 'Greece',
  IT: 'Italy',
  ES: 'Spain',
  PL: 'Poland',
  CY: 'Cyprus',
  GE: 'Georgia',
};

const COUNTRY_PATTERNS = [
  ['US', /\busa\b|america|united states|აშშ|ამერიკა|сша|америк/i],
  ['UK', /britain|united kingdom|დიდი ბრიტანეთი|британ/i],
  ['CN', /china|ჩინეთი|китай/i],
  ['TR', /turkey|თურქეთი|турци/i],
  ['DE', /germany|გერმანია|герман/i],
  ['GR', /greece|საბერძნეთი|греци/i],
  ['IT', /italy|იტალია|итали/i],
  ['ES', /spain|ესპანეთი|испан/i],
  ['PL', /poland|პოლონეთი|польш/i],
  ['CY', /cyprus|კვიპროსი|кипр/i],
  ['GE', /georgia|საქართველო|грузи/i],
];

export function getCountryFromText(text) {
  const countries = new Set();
  for (const code of text.match(/\b[A-Z]{2}\b/g) || []) {
    if (Object.hasOwn(COUNTRY_NAMES, code)) countries.add(code === 'GB' ? 'UK' : code);
  }
  for (const [code, pattern] of COUNTRY_PATTERNS) {
    if (pattern.test(text)) countries.add(code);
  }

  return countries.size === 1 ? [...countries][0] : '';
}

export function getCountryName(countryCode) {
  return COUNTRY_NAMES[countryCode] || '';
}
