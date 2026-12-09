import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError } from '../utils/errors';
import { effectivePrice, hasActiveDiscount } from '../utils/validate';

// Cart view of a product: an expired/invalid sale no longer shows as a
// discount (discountPrice null), and `effectivePrice` is what checkout
// will charge — so cart and order totals always agree.
function presentCart<T extends { items: Array<{ product: any }> }>(cart: T | null): T | null {
  if (!cart) return cart;
  const now = new Date();
  return {
    ...cart,
    items: cart.items.map((item) => ({
      ...item,
      product: {
        ...item.product,
        discountPrice: hasActiveDiscount(item.product, now) ? item.product.discountPrice : null,
        effectivePrice: effectivePrice(item.product, now),
      },
    })),
  };
}

// ১. User এর cart fetch করা
export const getCart = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;

    let cart = await prisma.cart.findUnique({
      where: { userId },
      include: {
        items: {
          include: { product: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // Cart না থাকলে তৈরি করো
    if (!cart) {
      cart = await prisma.cart.create({
        data: { userId },
        include: { items: { include: { product: true } } },
      });
    }

    return res.status(200).json({ success: true, data: presentCart(cart) });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// ২. Cart এ product যোগ করা
export const addToCart = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const { productId, quantity = 1 } = req.body;

    if (!productId) {
      return res.status(400).json({ success: false, message: 'Product ID is required.' });
    }

    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) {
      return res.status(400).json({ success: false, message: 'Quantity must be at least 1.' });
    }
    if (!product.isAvailable) {
      return res.status(400).json({ success: false, message: 'Product is not available.' });
    }
    // Preorder products can be added with zero stock.
    if (!product.isPreorder && product.stock <= 0) {
      return res.status(400).json({ success: false, message: 'Product is out of stock.' });
    }

    let cart = await prisma.cart.findUnique({ where: { userId } });
    if (!cart) {
      cart = await prisma.cart.create({ data: { userId } });
    }

    const existingItem = await prisma.cartItem.findFirst({
      where: { cartId: cart.id, productId },
    });

    if (!product.isPreorder && (existingItem?.quantity ?? 0) + qty > product.stock) {
      return res.status(400).json({
        success: false,
        message: `"${product.name}" has only ${product.stock} units left.`,
      });
    }

    if (existingItem) {
      await prisma.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: existingItem.quantity + qty },
      });
    } else {
      await prisma.cartItem.create({
        data: { cartId: cart.id, productId, quantity: qty },
      });
    }

    const updatedCart = await prisma.cart.findUnique({
      where: { id: cart.id },
      include: { items: { include: { product: true } } },
    });

    return res.status(200).json({
      success: true,
      message: 'Product added to cart successfully!',
      data: presentCart(updatedCart),
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// ৩. Cart থেকে item সরানো
export const removeFromCart = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const itemId = req.params['itemId'] as string;

    if (!itemId) {
      return res.status(400).json({ success: false, message: 'Cart item ID is required.' });
    }

    const cartItem = await prisma.cartItem.findUnique({
      where: { id: itemId },
      include: { cart: true },
    });

    if (!cartItem || cartItem.cart.userId !== userId) {
      return res.status(404).json({ success: false, message: 'Cart item not found or unauthorized.' });
    }

    await prisma.cartItem.delete({ where: { id: itemId } });

    const updatedCart = await prisma.cart.findUnique({
      where: { userId },
      include: { items: { include: { product: true } } },
    });

    return res.status(200).json({
      success: true,
      message: 'Item removed from cart successfully!',
      data: presentCart(updatedCart),
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// ৪. Guest login এর পর localStorage cart sync করা
export const syncCart = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const { items } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid cart items.' });
    }

    let cart = await prisma.cart.findUnique({ where: { userId } });
    if (!cart) {
      cart = await prisma.cart.create({ data: { userId } });
    }

    const cartId = cart.id;

    // Merge duplicates, drop invalid quantities.
    const qtyByProduct = new Map<string, number>();
    for (const i of items) {
      const qty = Number(i?.quantity);
      if (!i?.productId || !Number.isInteger(qty) || qty < 1 || qty > 999) continue;
      qtyByProduct.set(String(i.productId), (qtyByProduct.get(String(i.productId)) ?? 0) + qty);
    }
    if (qtyByProduct.size === 0) {
      return res.status(400).json({ success: false, message: 'Invalid cart items.' });
    }
    const syncItems = [...qtyByProduct.entries()].map(([productId, quantity]) => ({ productId, quantity }));

    // Skip products that no longer exist or were archived, instead of
    // failing the whole sync on a foreign-key error.
    const validProducts = await prisma.product.findMany({
      where: { id: { in: syncItems.map((i) => i.productId) }, isAvailable: true },
      select: { id: true },
    });
    const validIds = new Set(validProducts.map((v) => v.id));
    const toSync = syncItems.filter((i) => validIds.has(i.productId));

    // Existing items একবারে fetch করো — N+1 এড়াতে
    const productIds = toSync.map((i) => i.productId);
    const existingItems = await prisma.cartItem.findMany({
      where: { cartId, productId: { in: productIds } },
    });
    const existingMap = new Map<string, typeof existingItems[0]>(existingItems.map((i) => [i.productId, i]));

    await prisma.$transaction(async (tx) => {
      for (const item of toSync) {
        const { productId, quantity: qty } = item;
        const existing = existingMap.get(productId);

        if (existing) {
          await tx.cartItem.update({
            where: { id: existing.id },
            data: { quantity: existing.quantity + qty },
          });
        } else {
          await tx.cartItem.create({
            data: { cartId, productId, quantity: qty },
          });
        }
      }
    });

    const finalCart = await prisma.cart.findUnique({
      where: { userId },
      include: { items: { include: { product: true } } },
    });

    return res.status(200).json({ success: true, message: 'Cart synced successfully!', data: presentCart(finalCart) });
  } catch (error: any) {
    return serverError(res, error);
  }
};
