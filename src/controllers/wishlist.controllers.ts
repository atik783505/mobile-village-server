import { Request, Response } from 'express';
import prisma from '../config/prisma';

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
      hasPriceDrop: item.product.discountPrice !== null &&
                    item.product.discountPrice < item.product.price,
      isOutOfStock: item.product.stock <= 0 && !item.product.isPreorder,
    }));

    return res.status(200).json({ success: true, count: enriched.length, data: enriched });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/wishlist  { productId, notifyOnRestock? }
export const addToWishlist = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const { productId, notifyOnRestock = false } = req.body;
    if (!productId) return res.status(400).json({ success: false, message: 'productId required.' });

    const item = await prisma.wishlistItem.upsert({
      where: { userId_productId: { userId, productId } },
      update: { notifyOnRestock: Boolean(notifyOnRestock) },
      create: { userId, productId, notifyOnRestock: Boolean(notifyOnRestock) },
      include: { product: true },
    });
    return res.status(200).json({ success: true, data: item });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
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
    return res.status(500).json({ success: false, message: error.message });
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
    return res.status(500).json({ success: false, message: error.message });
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
