import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError } from '../utils/errors';
import { normalizeBdPhone, BD_PHONE_MESSAGE, cleanString, toFiniteNumber } from '../utils/validate';
import { isBlacklisted, BLACKLIST_MESSAGE } from '../utils/blacklist';

// POST /api/trade-ins  — login optional
export const createTradeIn = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id as string | undefined;
    const { name: rawName, phone: rawPhone, oldModel: rawModel, condition: rawCondition, expectedPrice } = req.body ?? {};

    const name = cleanString(rawName, 100, 2);
    if (!name) return res.status(400).json({ success: false, message: 'Please enter your name (2–100 characters).' });
    const phone = normalizeBdPhone(rawPhone);
    if (!phone) return res.status(400).json({ success: false, message: BD_PHONE_MESSAGE });
    if (await isBlacklisted(phone)) return res.status(403).json({ success: false, message: BLACKLIST_MESSAGE });
    const oldModel = cleanString(rawModel, 100);
    if (!oldModel) return res.status(400).json({ success: false, message: 'Please enter your current phone model (up to 100 characters).' });
    const condition = cleanString(rawCondition, 200);
    if (!condition) return res.status(400).json({ success: false, message: 'Please describe the phone condition (up to 200 characters).' });

    const exp = toFiniteNumber(expectedPrice);
    if (Number.isNaN(exp) || exp <= 0 || exp > 10000000) {
      return res.status(400).json({ success: false, message: 'Expected price must be more than ৳0.' });
    }
    // Rough estimate range, clearly labelled as estimate only.
    const estMin = Math.round(exp * 0.75);
    const estMax = Math.round(exp * 0.90);

    const request = await prisma.tradeInRequest.create({
      data: {
        userId: userId ?? null,
        name, phone, oldModel, condition,
        expectedPrice: exp,
        estimateMin: estMin,
        estimateMax: estMax,
      },
    });
    return res.status(201).json({
      success: true,
      message: 'Trade-in request received. Estimate is indicative only — not a guaranteed price.',
      data: request,
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/trade-ins/my  (login)
export const getMyTradeIns = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const requests = await prisma.tradeInRequest.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return res.status(200).json({ success: true, count: requests.length, data: requests });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/trade-ins/admin/all  (admin)
export const getAllTradeIns = async (_req: Request, res: Response) => {
  try {
    const requests = await prisma.tradeInRequest.findMany({
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return res.status(200).json({ success: true, count: requests.length, data: requests });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// PATCH /api/trade-ins/admin/:id  (admin)
export const updateTradeInStatus = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { status, estimateMin, estimateMax } = req.body ?? {};
    const valid = ['PENDING', 'REVIEWING', 'OFFER_MADE', 'ACCEPTED', 'REJECTED'];
    if (status !== undefined && !valid.includes(status))
      return res.status(400).json({ success: false, message: `Valid statuses: ${valid.join(', ')}` });

    const existing = await prisma.tradeInRequest.findUnique({
      where: { id }, select: { estimateMin: true, estimateMax: true },
    });
    if (!existing) return res.status(404).json({ success: false, message: 'Trade-in request not found.' });

    const data: Record<string, unknown> = {};
    if (status !== undefined) data.status = status;
    for (const [key, value] of [['estimateMin', estimateMin], ['estimateMax', estimateMax]] as const) {
      if (value === undefined) continue;
      if (value === null || value === '') { data[key] = null; continue; }
      const n = toFiniteNumber(value);
      if (Number.isNaN(n) || n < 0 || n > 10000000) {
        return res.status(400).json({ success: false, message: 'Estimate amounts must be ৳0 or more.' });
      }
      data[key] = n;
    }
    const finalMin = (data.estimateMin !== undefined ? data.estimateMin : existing.estimateMin) as number | null;
    const finalMax = (data.estimateMax !== undefined ? data.estimateMax : existing.estimateMax) as number | null;
    if (finalMin !== null && finalMax !== null && finalMin > finalMax) {
      return res.status(400).json({ success: false, message: 'Minimum estimate cannot be more than the maximum estimate.' });
    }
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update.' });
    }

    const updated = await prisma.tradeInRequest.update({ where: { id }, data: data as any });
    return res.status(200).json({ success: true, data: updated });
  } catch (error: any) {
    return serverError(res, error);
  }
};
