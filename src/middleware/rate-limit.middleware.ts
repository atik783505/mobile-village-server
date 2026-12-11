import { Request, Response, NextFunction } from 'express';

// Simple in-memory per-IP fixed-window limiter for public POST endpoints
// (guest order, repair, trade-in, coupon validate). Best-effort only:
// state is per server instance and resets on redeploy — enough to stop
// casual spam/abuse without a new dependency or Redis.
export function rateLimit(opts: { max: number; windowMs: number; message?: string }) {
  const { max, windowMs } = opts;
  const message =
    opts.message ?? 'Too many requests. Please wait a few minutes and try again.';
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0])?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const now = Date.now();

    // Opportunistic cleanup so the map cannot grow unbounded.
    if (hits.size > 10000) {
      for (const [key, entry] of hits) {
        if (entry.resetAt <= now) hits.delete(key);
      }
    }

    let entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ success: false, message });
    }
    return next();
  };
}

const TEN_MINUTES = 10 * 60 * 1000;

// Guest order / repair / trade-in submissions — separate counters per
// endpoint, 20 per 10 minutes per IP each.
const formLimit = () =>
  rateLimit({
    max: 20,
    windowMs: TEN_MINUTES,
    message: 'Too many submissions from this connection. Please wait a few minutes and try again.',
  });
export const guestOrderRateLimit = formLimit();
export const repairRateLimit = formLimit();
export const tradeInRateLimit = formLimit();

// Coupon validation is hit during checkout typing — allow more.
export const couponValidateRateLimit = rateLimit({
  max: 60,
  windowMs: TEN_MINUTES,
  message: 'Too many coupon checks. Please wait a few minutes and try again.',
});

// Guest order tracking — phone + order code guessing guard.
export const guestTrackRateLimit = rateLimit({
  max: 10,
  windowMs: TEN_MINUTES,
  message: 'Onekbar try kora hoyeche. Kichukhon pore abar try korun.',
});
