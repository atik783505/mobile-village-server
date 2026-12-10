// Shared input validation + pricing helpers (round-2 audit fixes).

// Bangladeshi mobile: 01[3-9]XXXXXXXX, optionally with +880 / 880 prefix.
// Returns the normalised local form (01...) or null when invalid.
export function normalizeBdPhone(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  let digits = String(value).replace(/[\s\-()]/g, '');
  if (digits.startsWith('+880')) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith('880')) digits = `0${digits.slice(3)}`;
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}

export const BD_PHONE_MESSAGE =
  'Sothik Bangladeshi mobile number din — 11 digit, 01 diye shuru (jemon 01712345678). +88 thakleo cholbe.';

// Trimmed string within [min, max] chars, or null when invalid.
export function cleanString(value: unknown, max: number, min = 1): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

// Finite number from a number / numeric string; booleans and junk -> NaN.
export function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// The price a customer actually pays right now: the discount price only
// while it is a genuine discount (0 < discount < price) AND the sale has
// not ended. An expired sale (saleEndsAt in the past) falls back to the
// regular price — used by cart presentation and order totals alike.
export function effectivePrice(
  product: { price: number; discountPrice: number | null; saleEndsAt?: Date | string | null },
  now: Date = new Date(),
): number {
  const { price, discountPrice, saleEndsAt } = product;
  if (discountPrice === null || discountPrice === undefined) return price;
  if (!(discountPrice > 0) || !(discountPrice < price)) return price;
  if (saleEndsAt && new Date(saleEndsAt).getTime() <= now.getTime()) return price;
  return discountPrice;
}

export function hasActiveDiscount(
  product: { price: number; discountPrice: number | null; saleEndsAt?: Date | string | null },
  now: Date = new Date(),
): boolean {
  return effectivePrice(product, now) < product.price;
}

// ?page=&limit= with a high default so existing clients that pass no
// params keep receiving (effectively) the full list in `data`.
export function parsePagination(
  query: Record<string, unknown>,
  defaultLimit = 500,
  maxLimit = 500,
): { page: number; limit: number; skip: number } {
  const pageRaw = parseInt(String(query.page ?? ''), 10);
  const limitRaw = parseInt(String(query.limit ?? ''), 10);
  const page = Number.isNaN(pageRaw) || pageRaw < 1 ? 1 : pageRaw;
  const limit = Number.isNaN(limitRaw) || limitRaw < 1 ? defaultLimit : Math.min(limitRaw, maxLimit);
  return { page, limit, skip: (page - 1) * limit };
}

// Start of today in Asia/Dhaka (UTC+6, no DST) as a UTC instant — so a
// date-only "today" from a Dhaka customer is not rejected as past.
export function startOfTodayDhaka(now: Date = new Date()): Date {
  const dhaka = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  dhaka.setUTCHours(0, 0, 0, 0);
  return new Date(dhaka.getTime() - 6 * 60 * 60 * 1000);
}

// Asia/Dhaka calendar day (YYYY-MM-DD) for a timestamp.
export function dhakaDayKey(date: Date): string {
  return new Date(date.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
