import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError } from '../utils/errors';
import { parsePagination } from '../utils/validate';

// Admin — সব user দেখা (sensitive fields বাদ দিয়ে)
export const getUsers = async (req: Request, res: Response) => {
  try {
    // ?page=&limit= (default limit 500, cap 500; total/page/limit/
    // totalPages additive, `data` array shape unchanged)
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          emailVerified: true,
          image: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        skip, take: limit,
      }),
      prisma.user.count(),
    ]);

    res.status(200).json({
      success: true, count: users.length, total, page, limit,
      totalPages: Math.max(1, Math.ceil(total / limit)), data: users,
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/users/me — own profile (token auth via authMiddleware)
export const getMe = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id as string;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, emailVerified: true, image: true, createdAt: true },
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    const lastOrder = await prisma.order.findFirst({
      where: { userId }, orderBy: { createdAt: 'desc' },
      select: { phone: true, shippingAddress: true, customerName: true },
    });
    return res.status(200).json({ success: true, data: { ...user, phone: lastOrder?.phone ?? null, address: lastOrder?.shippingAddress ?? null } });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// PATCH /api/users/me — update own name / avatar image URL.
// Phone/address have no User columns yet; client keeps those as local
// profile extras and checkout still collects them per order.
export const updateMe = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user?.id as string;
    const { name, image } = req.body ?? {};
    const data: { name?: string; image?: string | null } = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
        return res.status(400).json({ success: false, message: 'Name must be 2–80 characters.' });
      }
      data.name = name.trim();
    }
    if (image !== undefined) {
      if (image === null || image === '') data.image = null;
      else if (typeof image === 'string' && /^https?:\/\/.+/i.test(image.trim()) && image.trim().length <= 1000) data.image = image.trim();
      else return res.status(400).json({ success: false, message: 'Image must be a valid http(s) URL.' });
    }
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update.' });
    }
    const user = await prisma.user.update({
      where: { id: userId }, data,
      select: { id: true, name: true, email: true, role: true, emailVerified: true, image: true, createdAt: true },
    });
    return res.status(200).json({ success: true, message: 'Profile updated.', data: user });
  } catch (error: any) {
    return serverError(res, error);
  }
};
