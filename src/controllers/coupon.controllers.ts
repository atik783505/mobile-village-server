import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError, parseBool } from '../utils/errors';
import { cleanString, toFiniteNumber } from '../utils/validate';

// Validate coupon fields. `partial` (PATCH) only checks supplied fields.
// Returns an error message or the cleaned data to persist.
function validateCouponFields(
  body: any,
  partial: boolean,
): { error: string } | { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const has = (key: string) => body?.[key] !== undefined;

  if (!partial || has('code')) {
    const code = cleanString(body?.code, 50, 3);
    if (!code || !/^[A-Za-z0-9_-]+$/.test(code)) {
      return { error: 'Coupon code must be 3–50 letters, numbers, dashes or underscores.' };
    }
    data.code = code.toUpperCase();
  }

  if (!partial || has('discountPct')) {
    const pct = toFiniteNumber(body?.discountPct);
    if (!Number.isInteger(pct) || pct < 1 || pct > 90) {
      return { error: 'Discount must be a whole number between 1% and 90%.' };
    }
    data.discountPct = pct;
  }

  if (has('minOrderAmt')) {
    if (body.minOrderAmt === null || body.minOrderAmt === '') {
      data.minOrderAmt = 0;
    } else {
      const min = toFiniteNumber(body.minOrderAmt);
      if (Number.isNaN(min) || min < 0 || min > 10000000) {
        return { error: 'Minimum order amount must be 0 or more.' };
      }
      data.minOrderAmt = min;
    }
  } else if (!partial) {
    data.minOrderAmt = 0;
  }

  if (has('expiresAt')) {
    if (body.expiresAt === null || body.expiresAt === '') {
      data.expiresAt = null;
    } else {
      const expiresAt = new Date(body.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
        return { error: 'Expiry date must be a valid date in the future.' };
      }
      data.expiresAt = expiresAt;
    }
  } else if (!partial) {
    data.expiresAt = null;
  }

  if (has('usageLimit')) {
    if (body.usageLimit === null || body.usageLimit === '') {
      data.usageLimit = null;
    } else {
      const limit = toFiniteNumber(body.usageLimit);
      if (!Number.isInteger(limit) || limit < 1) {
        return { error: 'Usage limit must be a whole number of at least 1, or empty for unlimited.' };
      }
      data.usageLimit = limit;
    }
  } else if (!partial) {
    data.usageLimit = null;
  }

  if (has('isActive')) {
    const v = body.isActive;
    if (typeof v !== 'boolean' && !['true', 'false', '1', '0', 1, 0].includes(v)) {
      return { error: 'isActive must be true or false.' };
    }
    data.isActive = parseBool(v);
  } else if (!partial) {
    data.isActive = true;
  }

  return { data };
}

// POST /api/coupons/validate  — public, checks code against subtotal
export const validateCoupon = async (req: Request, res: Response) => {
  try {
    const { code, subtotal } = req.body ?? {};
    const cleanCode = cleanString(code, 50);
    if (!cleanCode) return res.status(400).json({ success: false, message: 'Coupon code required.' });

    let orderSubtotal = 0;
    if (subtotal !== undefined && subtotal !== null && subtotal !== '') {
      orderSubtotal = toFiniteNumber(subtotal);
      if (Number.isNaN(orderSubtotal) || orderSubtotal < 0) {
        return res.status(400).json({ success: false, message: 'Invalid order amount.' });
      }
    }

    const coupon = await prisma.coupon.findUnique({ where: { code: cleanCode.toUpperCase() } });

    if (!coupon || !coupon.isActive || coupon.discountPct < 1 || coupon.discountPct > 90)
      return res.status(404).json({ success: false, message: 'Invalid or expired coupon.' });

    if (coupon.expiresAt && coupon.expiresAt <= new Date())
      return res.status(400).json({ success: false, message: 'Coupon has expired.' });

    if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit)
      return res.status(400).json({ success: false, message: 'Coupon usage limit reached.' });

    if (orderSubtotal < coupon.minOrderAmt)
      return res.status(400).json({
        success: false,
        message: `Minimum order amount is ৳${coupon.minOrderAmt}.`,
      });

    const discountAmount = Math.min(
      orderSubtotal,
      Math.round((orderSubtotal * coupon.discountPct) / 100),
    );

    return res.status(200).json({
      success: true,
      data: { code: coupon.code, discountPct: coupon.discountPct, discountAmount },
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/coupons  (admin)
export const getCoupons = async (_req: Request, res: Response) => {
  try {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
    return res.status(200).json({ success: true, count: coupons.length, data: coupons });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// POST /api/coupons  (admin) — isActive honoured on create
export const createCoupon = async (req: Request, res: Response) => {
  try {
    const result = validateCouponFields(req.body ?? {}, false);
    if ('error' in result) return res.status(400).json({ success: false, message: result.error });

    const coupon = await prisma.coupon.create({ data: result.data as any });
    return res.status(201).json({ success: true, data: coupon });
  } catch (error: any) {
    if (error?.code === 'P2002')
      return res.status(400).json({ success: false, message: 'Coupon code already exists.' });
    return serverError(res, error);
  }
};

// PATCH /api/coupons/:id  (admin)
export const updateCoupon = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    // Code itself is not editable here (existing orders reference it).
    const { code: _ignored, ...rest } = req.body ?? {};
    const result = validateCouponFields(rest, true);
    if ('error' in result) return res.status(400).json({ success: false, message: result.error });
    if (Object.keys(result.data).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update.' });
    }
    const updated = await prisma.coupon.update({ where: { id }, data: result.data as any });
    return res.status(200).json({ success: true, data: updated });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// DELETE /api/coupons/:id  (admin)
export const deleteCoupon = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    await prisma.coupon.delete({ where: { id } });
    return res.status(200).json({ success: true, message: 'Coupon deleted.' });
  } catch (error: any) {
    return serverError(res, error);
  }
};
