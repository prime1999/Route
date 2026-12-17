/**
 * Money parsing shared by every source.
 */

export interface Money {
  amount: number;
  /** An ISO code when the text states one (or a default was given). */
  currency?: string;
  /** True for amounts written like "$120,000+". */
  openEnded?: boolean;
}

const CODES = "USD|EUR|GBP|CAD|AUD|NZD|CHF|JPY|INR|NGN";
const SYMBOL_CURRENCY: Record<string, string> = { "€": "EUR", "£": "GBP" };

const AMOUNT = new RegExp(
  `(?:\\b(${CODES})\\s*)?([$€£])?\\s*(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s*([kKmM])?(\\+)?(?:\\s*\\b(${CODES})\\b)?`,
);

export interface ParseMoneyOptions {
  /** Currency to assume when the text gives only a bare number. */
  defaultCurrency?: string;
  /** Accept a number with no currency symbol or code. */
  allowBare?: boolean;
}

/**
 * Parse an amount such as "$15,000", "$1,500 USD", "USD 120000", "$120K" or
 * "$120,000+". A number with no currency marker is rejected unless
 * `allowBare` is set, so "6 winners" is never read as money.
 */
export function parseMoney(text: string, options: ParseMoneyOptions = {}): Money | undefined {
  const m = AMOUNT.exec(text);
  if (!m) return undefined;

  const code = m[1] ?? m[6];
  const symbol = m[2];

  if (!code && !symbol && !options.allowBare) return undefined;

  let amount = Number(m[3]!.replace(/,/g, ""));
  if (!Number.isFinite(amount)) return undefined;

  const suffix = m[4]?.toLowerCase();
  if (suffix === "k") amount *= 1_000;
  if (suffix === "m") amount *= 1_000_000;

  // "$" alone is ambiguous between several currencies, so no code is assumed.
  const currency = code ?? (symbol ? SYMBOL_CURRENCY[symbol] : undefined) ?? options.defaultCurrency;

  return {
    amount,
    ...(currency ? { currency } : {}),
    ...(m[5] ? { openEnded: true } : {}),
  };
}
