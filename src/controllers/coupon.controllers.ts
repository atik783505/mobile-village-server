import { Request, Response } from 'express';
import prisma from '../config/prisma';

// POST /api/coupons/validate  — public, checks code against subtotal
export const validateCoupon = async (req: Request, res: Response) => {
  try {
    const { code, subtotal } = req.body;
    if (!code) return res.status(400).json({ success: false, message: 'Coupon code required.' });

    const coupon = await prisma.coupon.findUnique({ where: { code: String(code).toUpperCase() } });

    if (!coupon || !coupon.isActive)
      return res.status(404).json({ success: false, message: 'Invalid or expired coupon.' });

    if (coupon.expiresAt && coupon.expiresAt < new Date())
      return res.status(400).json({ success: false, message: 'Coupon has expired.' });

    if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit)
      return res.status(400).json({ success: false, message: 'Coupon usage limit reached.' });

    const orderSubtotal = parseFloat(subtotal) || 0;
    if (orderSubtotal < coupon.minOrderAmt)
      return res.status(400).json({
        success: false,
        message: `Minimum order amount is ৳${coupon.minOrderAmt}.`,
      });

    const discountAmount = Math.round((orderSubtotal * coupon.discountPct) / 100);

    return res.status(200).json({
      success: true,
      data: { code: coupon.code, discountPct: coupon.discountPct, discountAmount },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/coupons  (admin)
export const getCoupons = async (_req: Request, res: Response) => {
  try {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
    return res.status(200).json({ success: true, count: coupons.length, data: coupons });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/coupons  (admin)
export const createCoupon = async (req: Request, res: Response) => {
  try {
    const { code, discountPct, minOrderAmt, expiresAt, usageLimit } = req.body;
    if (!code || !discountPct)
      return res.status(400).json({ success: false, message: 'code and discountPct are required.' });

    const coupon = await prisma.coupon.create({
      data: {
        code: String(code).toUpperCase(),
        discountPct: parseInt(discountPct, 10),
        minOrderAmt: minOrderAmt ? parseFloat(minOrderAmt) : 0,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        usageLimit: usageLimit ? parseInt(usageLimit, 10) : null,
      },
    });
    return res.status(201).json({ success: true, data: coupon });
  } catch (error: any) {
    if (error?.code === 'P2002')
      return res.status(400).json({ success: false, message: 'Coupon code already exists.' });
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/coupons/:id  (admin)
export const updateCoupon = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { discountPct, minOrderAmt, expiresAt, isActive, usageLimit } = req.body;
    const updated = await prisma.coupon.update({
      where: { id },
      data: {
        ...(discountPct  !== undefined && { discountPct: parseInt(discountPct, 10) }),
        ...(minOrderAmt  !== undefined && { minOrderAmt: parseFloat(minOrderAmt) }),
        ...(expiresAt    !== undefined && { expiresAt: expiresAt ? new Date(expiresAt) : null }),
        ...(isActive     !== undefined && { isActive: Boolean(isActive) }),
        ...(usageLimit   !== undefined && { usageLimit: usageLimit ? parseInt(usageLimit, 10) : null }),
      },
    });
    return res.status(200).json({ success: true, data: updated });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/coupons/:id  (admin)
export const deleteCoupon = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    await prisma.coupon.delete({ where: { id } });
    return res.status(200).json({ success: true, message: 'Coupon deleted.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
