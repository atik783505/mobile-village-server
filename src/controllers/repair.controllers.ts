import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError } from '../utils/errors';
import { normalizeBdPhone, BD_PHONE_MESSAGE, cleanString, startOfTodayDhaka } from '../utils/validate';
import { isBlacklisted, BLACKLIST_MESSAGE } from '../utils/blacklist';

// POST /api/repairs  — login optional
export const createRepairBooking = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id as string | undefined;
    const { name: rawName, phone: rawPhone, phoneModel: rawModel, problemType: rawProblem, description: rawDesc, preferredDate: rawDate } = req.body ?? {};

    const name = cleanString(rawName, 100, 2);
    if (!name) return res.status(400).json({ success: false, message: 'Please enter your name (2–100 characters).' });
    const phone = normalizeBdPhone(rawPhone);
    if (!phone) return res.status(400).json({ success: false, message: BD_PHONE_MESSAGE });
    if (await isBlacklisted(phone)) return res.status(403).json({ success: false, message: BLACKLIST_MESSAGE });
    const phoneModel = cleanString(rawModel, 100);
    if (!phoneModel) return res.status(400).json({ success: false, message: 'Please enter your phone model (up to 100 characters).' });
    const problemType = cleanString(rawProblem, 100);
    if (!problemType) return res.status(400).json({ success: false, message: 'Please select the problem type.' });

    let description: string | null = null;
    if (rawDesc !== undefined && rawDesc !== null && rawDesc !== '') {
      description = cleanString(rawDesc, 1000);
      if (!description) return res.status(400).json({ success: false, message: 'Description must be up to 1000 characters.' });
    }

    const preferredDate = new Date(rawDate);
    if (!rawDate || Number.isNaN(preferredDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Please choose a valid preferred date.' });
    }
    if (preferredDate < startOfTodayDhaka()) {
      return res.status(400).json({ success: false, message: 'Preferred date cannot be in the past. Please choose today or a future date.' });
    }
    if (preferredDate.getTime() > Date.now() + 365 * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ success: false, message: 'Preferred date must be within the next year.' });
    }

    const booking = await prisma.repairBooking.create({
      data: {
        userId: userId ?? null,
        name, phone, phoneModel, problemType, description, preferredDate,
      },
    });
    return res.status(201).json({ success: true, message: 'Repair booking received!', data: booking });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/repairs/my  (login)
export const getMyRepairs = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const bookings = await prisma.repairBooking.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return res.status(200).json({ success: true, count: bookings.length, data: bookings });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/repairs/admin/all  (admin)
export const getAllRepairs = async (_req: Request, res: Response) => {
  try {
    const bookings = await prisma.repairBooking.findMany({
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return res.status(200).json({ success: true, count: bookings.length, data: bookings });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// PATCH /api/repairs/admin/:id  (admin)
export const updateRepairStatus = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { status } = req.body ?? {};
    const valid = ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
    if (!status || !valid.includes(status))
      return res.status(400).json({ success: false, message: `Valid statuses: ${valid.join(', ')}` });

    const updated = await prisma.repairBooking.update({ where: { id }, data: { status } });
    return res.status(200).json({ success: true, data: updated });
  } catch (error: any) {
    return serverError(res, error);
  }
};
