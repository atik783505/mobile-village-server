import { Request, Response } from 'express';
import prisma from '../config/prisma';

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

    return res.status(200).json({ success: true, data: cart });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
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

    if (!product.isAvailable || product.stock <= 0) {
      return res.status(400).json({ success: false, message: 'Product is not available.' });
    }

    let cart = await prisma.cart.findUnique({ where: { userId } });
    if (!cart) {
      cart = await prisma.cart.create({ data: { userId } });
    }

    const existingItem = await prisma.cartItem.findFirst({
      where: { cartId: cart.id, productId },
    });

    const qty = parseInt(quantity, 10);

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
      data: updatedCart,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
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
      data: updatedCart,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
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

    // Existing items একবারে fetch করো — N+1 এড়াতে
    const productIds = items.map((i: any) => i.productId as string);
    const existingItems = await prisma.cartItem.findMany({
      where: { cartId, productId: { in: productIds } },
    });
    const existingMap = new Map<string, typeof existingItems[0]>(existingItems.map((i) => [i.productId, i]));

    await prisma.$transaction(async (tx) => {
      for (const item of items) {
        const { productId, quantity } = item as { productId: string; quantity: string | number };
        if (!productId || !quantity) continue;

        const qty = parseInt(String(quantity), 10);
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

    return res.status(200).json({ success: true, message: 'Cart synced successfully!', data: finalCart });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
