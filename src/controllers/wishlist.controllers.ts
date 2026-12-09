import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError, parseBool } from '../utils/errors';
import { hasActiveDiscount } from '../utils/validate';

// GET /api/wishlist
export const getWishlist = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const items = await prisma.wishlistItem.findMany({
      where: { userId },
      include: { product: true },
      orderBy: { createdAt: 'desc' },
    });

    const enriched = items.map((item) => ({
      ...item,
      hasPriceDrop: hasActiveDiscount(item.product),
      isOutOfStock: item.product.stock <= 0 && !item.product.isPreorder,
    }));

    return res.status(200).json({ success: true, count: enriched.length, data: enriched });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// POST /api/wishlist  { productId, notifyOnRestock? }
export const addToWishlist = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const { productId, notifyOnRestock = false } = req.body;
    if (!productId) return res.status(400).json({ success: false, message: 'productId required.' });

    const product = await prisma.product.findUnique({
      where: { id: String(productId) },
      select: { isAvailable: true },
    });
    if (!product || !product.isAvailable) {
      return res.status(404).json({ success: false, message: 'Product not found or no longer available.' });
    }

    const item = await prisma.wishlistItem.upsert({
      where: { userId_productId: { userId, productId } },
      update: { notifyOnRestock: parseBool(notifyOnRestock) },
      create: { userId, productId, notifyOnRestock: parseBool(notifyOnRestock) },
      include: { product: true },
    });
    return res.status(200).json({ success: true, data: item });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// PATCH /api/wishlist/:productId/notify  — toggle restock notification
export const toggleRestockNotify = async (req: Request, res: Response) => {
  try {
    const userId    = (req as any).user.id as string;
    const productId = req.params['productId'] as string;
    const existing  = await prisma.wishlistItem.findUnique({
      where: { userId_productId: { userId, productId } },
    });
    if (!existing) return res.status(404).json({ success: false, message: 'Not in wishlist.' });

    const updated = await prisma.wishlistItem.update({
      where: { userId_productId: { userId, productId } },
      data: { notifyOnRestock: !existing.notifyOnRestock },
    });
    return res.status(200).json({ success: true, data: updated });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// DELETE /api/wishlist/:productId
export const removeFromWishlist = async (req: Request, res: Response) => {
  try {
    const userId    = (req as any).user.id as string;
    const productId = req.params['productId'] as string;
    await prisma.wishlistItem.deleteMany({ where: { userId, productId } });
    return res.status(200).json({ success: true, message: 'Removed from wishlist.' });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// Called internally when a product's stock goes from 0 → positive
// Returns list of users who want notification
export const getRestockSubscribers = async (productId: string) => {
  return prisma.wishlistItem.findMany({
    where: { productId, notifyOnRestock: true },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
};
