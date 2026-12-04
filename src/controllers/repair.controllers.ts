import { Request, Response } from 'express';
import prisma from '../config/prisma';

// POST /api/repairs  — login optional
export const createRepairBooking = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id as string | undefined;
    const { name, phone, phoneModel, problemType, description, preferredDate } = req.body;

    if (!name || !phone || !phoneModel || !problemType || !preferredDate)
      return res.status(400).json({ success: false, message: 'name, phone, phoneModel, problemType, preferredDate are required.' });

    const booking = await prisma.repairBooking.create({
      data: {
        userId: userId ?? null,
        name, phone, phoneModel, problemType,
        description: description || null,
        preferredDate: new Date(preferredDate),
      },
    });
    return res.status(201).json({ success: true, message: 'Repair booking received!', data: booking });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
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
    return res.status(500).json({ success: false, message: error.message });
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
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/repairs/admin/:id  (admin)
export const updateRepairStatus = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { status } = req.body;
    const valid = ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
    if (!status || !valid.includes(status))
      return res.status(400).json({ success: false, message: `Valid statuses: ${valid.join(', ')}` });

    const updated = await prisma.repairBooking.update({ where: { id }, data: { status } });
    return res.status(200).json({ success: true, data: updated });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
