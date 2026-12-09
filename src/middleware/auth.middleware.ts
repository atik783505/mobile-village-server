import { Request, Response, NextFunction } from 'express';
import prisma from '../config/prisma';

// Auth: x-user-id + x-session-token (better-auth session token) — BOTH required.
// The token must match a Session row for this user that has not expired.
// There is no user-id-only fallback.
export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.headers['x-user-id'] as string | undefined;
  const sessionToken = req.headers['x-session-token'] as string | undefined;

  if (!userId || !sessionToken) {
    return res.status(401).json({ success: false, message: 'Unauthorized. Please login.' });
  }

  const session = await prisma.session.findUnique({
    where: { token: sessionToken },
    select: { userId: true, expiresAt: true },
  });
  if (!session || session.userId !== userId || session.expiresAt <= new Date()) {
    return res.status(401).json({ success: false, message: 'Unauthorized. Session expired or invalid. Please login again.' });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true },
  });
  if (!user) {
    return res.status(401).json({ success: false, message: 'Unauthorized. User not found.' });
  }

  (req as any).user = { id: user.id, role: user.role };
  next();
};

// Optional auth for guest forms (repair / trade-in): only sets req.user when
// a valid session token is presented; otherwise the request stays a guest.
export const optionalAuth = async (req: Request, _res: Response, next: NextFunction) => {
  const userId = req.headers['x-user-id'] as string | undefined;
  const sessionToken = req.headers['x-session-token'] as string | undefined;
  if (userId && sessionToken) {
    const session = await prisma.session.findUnique({
      where: { token: sessionToken },
      select: { userId: true, expiresAt: true },
    });
    if (session && session.userId === userId && session.expiresAt > new Date()) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true },
      });
      if (user) (req as any).user = { id: user.id, role: user.role };
    }
  }
  next();
};

export const adminMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const role = (req as any).user?.role;
  if (role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden. Admin access only.' });
  }
  next();
};
