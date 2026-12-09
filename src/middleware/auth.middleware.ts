import { Request, Response, NextFunction } from 'express';
import prisma from '../config/prisma';
import { serverError } from '../utils/errors';

// Auth: x-user-id + x-session-token (better-auth session token) — BOTH required.
// The token must match a Session row for this user that has not expired.
// There is no user-id-only fallback. One query: session joined with user role.
async function loadSessionUser(userId?: string, sessionToken?: string) {
  if (!userId || !sessionToken) return null;
  const session = await prisma.session.findUnique({
    where: { token: sessionToken },
    select: {
      userId: true,
      expiresAt: true,
      user: { select: { id: true, role: true } },
    },
  });
  if (!session || session.userId !== userId || session.expiresAt <= new Date() || !session.user) {
    return null;
  }
  return { id: session.user.id, role: session.user.role };
}

export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.headers['x-user-id'] as string | undefined;
    const sessionToken = req.headers['x-session-token'] as string | undefined;
    if (!userId || !sessionToken) {
      return res.status(401).json({ success: false, message: 'Unauthorized. Please login.' });
    }
    const user = await loadSessionUser(userId, sessionToken);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Unauthorized. Session expired or invalid. Please login again.' });
    }
    (req as any).user = user;
    next();
  } catch (error: any) {
    return serverError(res, error, 'Could not verify your session. Please try again.');
  }
};

// Optional auth for guest forms (repair / trade-in / coupon validate /
// public product list): only sets req.user when a valid session token is
// presented; otherwise the request stays a guest.
export const optionalAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.headers['x-user-id'] as string | undefined;
    const sessionToken = req.headers['x-session-token'] as string | undefined;
    const user = await loadSessionUser(userId, sessionToken);
    if (user) (req as any).user = user;
    next();
  } catch (error: any) {
    return serverError(res, error, 'Something went wrong. Please try again.');
  }
};

export const adminMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const role = (req as any).user?.role;
  if (role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden. Admin access only.' });
  }
  next();
};

// Role separation: shopping/customer features are for customers only.
// An admin account manages the shop; it does not buy from it.
const ADMIN_AS_CUSTOMER_MSG =
  'Admin accounts cannot use customer features like cart, wishlist or checkout. Please use a customer account, or manage the shop from the admin dashboard.';

export const customerMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const role = (req as any).user?.role;
  if (role !== 'user') {
    return res.status(403).json({ success: false, message: ADMIN_AS_CUSTOMER_MSG });
  }
  next();
};

// For guest-allowed endpoints (repair / trade-in / coupon validate / guest
// order): guests and customers pass, a logged-in admin is blocked.
// Must run after optionalAuth.
export const guestOrCustomerMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const role = (req as any).user?.role;
  if (role && role !== 'user') {
    return res.status(403).json({ success: false, message: ADMIN_AS_CUSTOMER_MSG });
  }
  next();
};
