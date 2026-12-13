export interface CurrencyInfo {
  readonly code: string;
  readonly name: string;
  readonly symbol: string;
  readonly exponent: 0 | 2 | 3;
}

export const CURATED_CURRENCIES: readonly CurrencyInfo[] = [
  { code: 'USD', name: 'US Dollar', symbol: '$', exponent: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', exponent: 2 },
  { code: 'GBP', name: 'British Pound', symbol: '£', exponent: 2 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', exponent: 2 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', exponent: 2 },
  { code: 'PKR', name: 'Pakistani Rupee', symbol: 'Rs', exponent: 2 },
  { code: 'PHP', name: 'Philippine Peso', symbol: '₱', exponent: 2 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', exponent: 2 },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED ', exponent: 2 },
  { code: 'SAR', name: 'Saudi Riyal', symbol: 'SAR ', exponent: 2 },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', exponent: 2 },
  { code: 'MYR', name: 'Malaysian Ringgit', symbol: 'RM', exponent: 2 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', exponent: 0 },
  { code: 'KRW', name: 'South Korean Won', symbol: '₩', exponent: 0 },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF ', exponent: 2 },
  { code: 'MXN', name: 'Mexican Peso', symbol: 'MX$', exponent: 2 },
  { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', exponent: 2 },
  { code: 'THB', name: 'Thai Baht', symbol: '฿', exponent: 2 },
  { code: 'IDR', name: 'Indonesian Rupiah', symbol: 'Rp', exponent: 2 },
  { code: 'VND', name: 'Vietnamese Dong', symbol: '₫', exponent: 0 },
  { code: 'NZD', name: 'New Zealand Dollar', symbol: 'NZ$', exponent: 2 },
  { code: 'TRY', name: 'Turkish Lira', symbol: '₺', exponent: 2 },
  { code: 'EGP', name: 'Egyptian Pound', symbol: 'E£', exponent: 2 },
  { code: 'BDT', name: 'Bangladeshi Taka', symbol: '৳', exponent: 2 },
  { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'KD ', exponent: 3 },
  { code: 'BHD', name: 'Bahraini Dinar', symbol: 'BD ', exponent: 3 },
  { code: 'HKD', name: 'Hong Kong Dollar', symbol: 'HK$', exponent: 2 },
  { code: 'SEK', name: 'Swedish Krona', symbol: 'kr ', exponent: 2 },
] as const;

const CURRENCY_MAP = new Map<string, CurrencyInfo>(
  CURATED_CURRENCIES.map((c) => [c.code, c]),
);

export function getCurrency(code: string): CurrencyInfo | undefined {
  return CURRENCY_MAP.get(code.toUpperCase());
}

export function isSupportedCurrency(code: string): boolean {
  return CURRENCY_MAP.has(code.toUpperCase());
}

/**
 * Maximum allowed amount in minor units for any single expense or settlement entry
 * (e.g. $10,000,000,000.00, ¥1,000,000,000,000, KD 1,000,000,000.000).
 * Keeps every entry well within Number.MAX_SAFE_INTEGER and yields a human-readable limit.
 */
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;

export function amountTooLargeMessage(currencyCode: string): string {
  return `Amount is too large. The maximum for a single entry is ${formatMinorUnits(
    MAX_AMOUNT_MINOR,
    currencyCode,
  )}.`;
}

/**
 * Formats integer minor units into a clean human-readable currency string
 * using pure integer division/modulo (zero IEEE-754 float arithmetic).
 */
export function formatMinorUnits(
  amountMinor: number,
  currencyCode: string,
  options?: { signed?: boolean; includeCode?: boolean; plainNumber?: boolean },
): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error(`Amount must be a safe integer in minor units, got: ${amountMinor}`);
  }
  const currency = getCurrency(currencyCode) ?? {
    code: currencyCode.toUpperCase(),
    name: currencyCode.toUpperCase(),
    symbol: `${currencyCode.toUpperCase()} `,
    exponent: 2 as const,
  };

  const isNegative = amountMinor < 0;
  const abs = Math.abs(amountMinor);
  const factor = currency.exponent === 0 ? 1 : currency.exponent === 2 ? 100 : 1000;
  const major = Math.floor(abs / factor);
  const minor = abs % factor;

  const majorFormatted = major.toLocaleString('en-US');
  const numberPart =
    currency.exponent === 0
      ? majorFormatted
      : `${majorFormatted}.${String(minor).padStart(currency.exponent, '0')}`;

  if (options?.plainNumber) {
    return `${isNegative ? '-' : ''}${numberPart.replace(/,/g, '')}`;
  }

  const sign = isNegative ? '-' : options?.signed && amountMinor > 0 ? '+' : '';
  const codeSuffix = options?.includeCode ? ` ${currency.code}` : '';
  return `${sign}${currency.symbol}${numberPart}${codeSuffix}`;
}

/**
 * Parses a decimal string (e.g. "45.50", "100", "12.345") strictly into
 * integer minor units without floating-point drift.
 */
export function parseToMinorUnits(input: string, currencyCode: string): number {
  const currency = getCurrency(currencyCode);
  if (!currency) {
    throw new Error(`Unsupported currency: ${currencyCode}`);
  }
  const trimmed = input.trim();
  if (trimmed.includes(',')) {
    throw new Error('Commas are not supported. Use a dot (.) for decimals, e.g., 4.05.');
  }
  if (/^-\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error('Amount must be greater than zero.');
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Please enter a valid amount (got "${input}").`);
  }
  const [majorStr = '0', fracStr = ''] = trimmed.split('.');
  if (fracStr.length > currency.exponent) {
    throw new Error(
      currency.exponent === 0
        ? `${currency.code} doesn't use decimals.`
        : `${currency.code} supports up to ${currency.exponent} decimal places.`,
    );
  }
  const paddedFrac = fracStr.padEnd(currency.exponent, '0');
  const combined = Number(majorStr) * Math.pow(10, currency.exponent) + (paddedFrac ? Number(paddedFrac) : 0);
  if (!Number.isSafeInteger(combined) || combined > MAX_AMOUNT_MINOR) {
    throw new Error(amountTooLargeMessage(currency.code));
  }
  return combined;
}
