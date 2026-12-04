import { Request, Response } from 'express';
import prisma from '../config/prisma';

// POST /api/trade-ins  — login optional
export const createTradeIn = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id as string | undefined;
    const { name, phone, oldModel, condition, expectedPrice } = req.body;

    if (!name || !phone || !oldModel || !condition || expectedPrice === undefined)
      return res.status(400).json({ success: false, message: 'name, phone, oldModel, condition, expectedPrice are required.' });

    // Rough estimate range: ±20% of expected price, clearly labelled as estimate
    const exp   = parseFloat(expectedPrice);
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
    return res.status(500).json({ success: false, message: error.message });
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
    return res.status(500).json({ success: false, message: error.message });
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
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/trade-ins/admin/:id  (admin)
export const updateTradeInStatus = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { status, estimateMin, estimateMax } = req.body;
    const valid = ['PENDING', 'REVIEWING', 'OFFER_MADE', 'ACCEPTED', 'REJECTED'];
    if (status && !valid.includes(status))
      return res.status(400).json({ success: false, message: `Valid statuses: ${valid.join(', ')}` });

    const updated = await prisma.tradeInRequest.update({
      where: { id },
      data: {
        ...(status      !== undefined && { status }),
        ...(estimateMin !== undefined && { estimateMin: parseFloat(estimateMin) }),
        ...(estimateMax !== undefined && { estimateMax: parseFloat(estimateMax) }),
      },
    });
    return res.status(200).json({ success: true, data: updated });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
