import { Request, Response } from 'express';
import prisma from '../config/prisma';

const VALID_STATUSES = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'PREORDER'];

// Allowed order status transitions. DELIVERED and CANCELLED are final.
const TRANSITIONS: Record<string, string[]> = {
  PREORDER: ['PENDING', 'CANCELLED'],
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PACKED', 'CANCELLED'],
  PACKED: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

// Delivery charge by area (BDT). Included in totalPrice.
export function deliveryChargeFor(area: unknown): number {
  return area === 'OUTSIDE_DHAKA' ? 120 : 60;
}

// ১. Logged-in user — DB cart থেকে order (coupon + preorder support)
export const createOrder = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const { shippingAddress, phone, paymentMethod = 'COD', couponCode, deliveryArea } = req.body;
    if (paymentMethod !== 'COD')
      return res.status(400).json({ success: false, message: 'Only Cash on Delivery (COD) is available right now.' });

    if (!shippingAddress || !phone)
      return res.status(400).json({ success: false, message: 'Shipping address and phone are required.' });

    const dbUser = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const cart = await prisma.cart.findUnique({
      where: { userId },
      include: { items: { include: { product: true } } },
    });

    if (!cart || cart.items.length === 0)
      return res.status(400).json({ success: false, message: 'Your cart is empty.' });

    // Stock check — skip for preorder items
    for (const item of cart.items) {
      if (!item.product.isPreorder && item.product.stock < item.quantity) {
        return res.status(400).json({
          success: false,
          message: `"${item.product.name}" has only ${item.product.stock} units left.`,
        });
      }
    }

    const subtotal = cart.items.reduce((sum, item) => {
      return sum + (item.product.discountPrice ?? item.product.price) * item.quantity;
    }, 0);

    // Coupon validation
    let discountAmount = 0;
    let appliedCoupon: string | null = null;
    if (couponCode) {
      const coupon = await prisma.coupon.findUnique({ where: { code: String(couponCode).toUpperCase() } });
      if (coupon && coupon.isActive &&
          (!coupon.expiresAt || coupon.expiresAt > new Date()) &&
          (coupon.usageLimit === null || coupon.usedCount < coupon.usageLimit) &&
          subtotal >= coupon.minOrderAmt) {
        discountAmount = Math.round((subtotal * coupon.discountPct) / 100);
        appliedCoupon  = coupon.code;
      }
    }

    const deliveryCharge = deliveryChargeFor(deliveryArea);
    const totalPrice = Math.max(0, subtotal - discountAmount) + deliveryCharge;

    // Determine status — if any preorder item, whole order is PREORDER
    const hasPreorder = cart.items.some((i) => i.product.isPreorder);
    const orderStatus = hasPreorder ? 'PREORDER' : 'PENDING';

    const order = await prisma.$transaction(async (tx) => {
      const newOrder = await tx.order.create({
        data: {
          userId,
          customerName: dbUser?.name ?? 'Customer',
          totalPrice,
          discountAmount,
          couponCode: appliedCoupon,
          shippingAddress, phone, paymentMethod, orderStatus,
          items: {
            create: cart.items.map((item) => ({
              productId: item.productId,
              quantity:  item.quantity,
              price:     item.product.discountPrice ?? item.product.price,
            })),
          },
        },
        include: { items: { include: { product: true } } },
      });

      // Decrement stock only for non-preorder items
      for (const item of cart.items) {
        if (!item.product.isPreorder) {
          await tx.product.update({
            where: { id: item.productId },
            data:  { stock: { decrement: item.quantity } },
          });
        }
      }

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

      // Increment coupon usage
      if (appliedCoupon) {
        await tx.coupon.update({
          where: { code: appliedCoupon },
          data:  { usedCount: { increment: 1 } },
        });
      }

      return newOrder;
    });

    return res.status(201).json({ success: true, message: 'Order placed!', data: { ...order, deliveryCharge } });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ২. Guest order
export const createGuestOrder = async (req: Request, res: Response) => {
  try {
    const {
      shippingAddress, phone, customerName = 'Guest Customer',
      paymentMethod = 'COD', couponCode, deliveryArea, items,
    } = req.body;
    if (paymentMethod !== 'COD')
      return res.status(400).json({ success: false, message: 'Only Cash on Delivery (COD) is available right now.' });

    if (!shippingAddress || !phone)
      return res.status(400).json({ success: false, message: 'Shipping address and phone are required.' });

    if (!items || !Array.isArray(items) || items.length === 0)
      return res.status(400).json({ success: false, message: 'Order items are required.' });

    const productIds: string[] = items.map((i: any) => String(i.productId));
    const products = await prisma.product.findMany({ where: { id: { in: productIds } } });
    const pMap = new Map<string, typeof products[0]>(products.map((p) => [p.id, p]));

    for (const item of items) {
      const product = pMap.get(item.productId);
      if (!product) return res.status(404).json({ success: false, message: `Product not found: ${item.productId}` });
      if (!product.isPreorder && product.stock < item.quantity)
        return res.status(400).json({ success: false, message: `"${product.name}" has only ${product.stock} units left.` });
    }

    const subtotal = items.reduce((sum: number, item: any) => {
      const p = pMap.get(item.productId)!;
      return sum + (p.discountPrice ?? p.price) * item.quantity;
    }, 0);

    let discountAmount = 0;
    let appliedCoupon: string | null = null;
    if (couponCode) {
      const coupon = await prisma.coupon.findUnique({ where: { code: String(couponCode).toUpperCase() } });
      if (coupon && coupon.isActive &&
          (!coupon.expiresAt || coupon.expiresAt > new Date()) &&
          (coupon.usageLimit === null || coupon.usedCount < coupon.usageLimit) &&
          subtotal >= coupon.minOrderAmt) {
        discountAmount = Math.round((subtotal * coupon.discountPct) / 100);
        appliedCoupon  = coupon.code;
      }
    }

    const deliveryCharge = deliveryChargeFor(deliveryArea);
    const totalPrice = Math.max(0, subtotal - discountAmount) + deliveryCharge;
    const hasPreorder = items.some((i: any) => pMap.get(i.productId)?.isPreorder);
    const orderStatus = hasPreorder ? 'PREORDER' : 'PENDING';

    const order = await prisma.$transaction(async (tx) => {
      const newOrder = await tx.order.create({
        data: {
          userId: null, customerName, totalPrice, discountAmount,
          couponCode: appliedCoupon, shippingAddress, phone, paymentMethod, orderStatus,
          items: {
            create: items.map((item: any) => {
              const p = pMap.get(item.productId)!;
              return { productId: item.productId, quantity: item.quantity, price: p.discountPrice ?? p.price };
            }),
          },
        },
        include: { items: { include: { product: true } } },
      });

      for (const item of items) {
        const p = pMap.get(item.productId)!;
        if (!p.isPreorder) {
          await tx.product.update({ where: { id: item.productId }, data: { stock: { decrement: item.quantity } } });
        }
      }

      if (appliedCoupon) {
        await tx.coupon.update({ where: { code: appliedCoupon }, data: { usedCount: { increment: 1 } } });
      }

      return newOrder;
    });

    return res.status(201).json({ success: true, message: 'Order placed!', data: { ...order, deliveryCharge } });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ৩. User নিজের orders
export const getUserOrders = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const orders = await prisma.order.findMany({
      where: { userId },
      include: { items: { include: { product: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return res.status(200).json({ success: true, count: orders.length, data: orders });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ৪. Admin সব orders
export const getAllOrdersForAdmin = async (_req: Request, res: Response) => {
  try {
    const orders = await prisma.order.findMany({
      include: {
        user:  { select: { name: true, email: true } },
        items: { include: { product: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return res.status(200).json({ success: true, count: orders.length, data: orders });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ৫. Admin order status update — transitions enforced, stock restored on cancel
export const updateOrderStatus = async (req: Request, res: Response) => {
  try {
    const orderId = req.params['orderId'] as string;
    const { orderStatus } = req.body;

    if (!orderStatus || !VALID_STATUSES.includes(orderStatus))
      return res.status(400).json({ success: false, message: `Valid statuses: ${VALID_STATUSES.join(', ')}` });

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: { include: { product: true } } },
    });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });

    if (order.orderStatus === orderStatus) {
      // Idempotent: same status again is a no-op (no double stock restore).
      return res.status(200).json({ success: true, message: `Order is already ${orderStatus}.`, data: order });
    }

    const allowed = TRANSITIONS[order.orderStatus] ?? [];
    if (!allowed.includes(orderStatus)) {
      return res.status(409).json({
        success: false,
        message: `Cannot move order from ${order.orderStatus} to ${orderStatus}. Allowed: ${allowed.length ? allowed.join(', ') : 'none (final status)'}.`,
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      // Claim the transition atomically so a concurrent cancel cannot
      // restore stock twice.
      const claimed = await tx.order.updateMany({
        where: { id: orderId, orderStatus: order.orderStatus },
        data: { orderStatus },
      });
      if (claimed.count === 0) throw new Error('Order status changed by another request. Please refresh.');

      if (orderStatus === 'CANCELLED' && order.orderStatus !== 'PREORDER') {
        // Stock was decremented for non-preorder items at order time.
        for (const item of order.items) {
          if (!item.product.isPreorder) {
            await tx.product.update({
              where: { id: item.productId },
              data: { stock: { increment: item.quantity } },
            });
          }
        }
      }
      return tx.order.findUnique({
        where: { id: orderId },
        include: { items: { include: { product: true } }, user: { select: { name: true, email: true } } },
      });
    });

    return res.status(200).json({ success: true, message: `Status updated to ${orderStatus}.`, data: updated });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ৬. Admin sales report — last 14 days revenue, best sellers, low/out of stock
export const getSalesReport = async (_req: Request, res: Response) => {
  try {
    const since = new Date();
    since.setDate(since.getDate() - 14);

    const recentOrders = await prisma.order.findMany({
      where: { createdAt: { gte: since }, orderStatus: { notIn: ['CANCELLED'] } },
      include: { items: true },
      orderBy: { createdAt: 'asc' },
    });

    // Revenue by day
    const revenueByDay: Record<string, number> = {};
    for (const order of recentOrders) {
      const day = order.createdAt.toISOString().slice(0, 10);
      revenueByDay[day] = (revenueByDay[day] ?? 0) + order.totalPrice;
    }

    // Best sellers by quantity
    const qtySold: Record<string, number> = {};
    for (const order of recentOrders) {
      for (const item of order.items) {
        qtySold[item.productId] = (qtySold[item.productId] ?? 0) + item.quantity;
      }
    }
    const topProductIds = Object.entries(qtySold)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([id]) => id);
    const topProducts = await prisma.product.findMany({
      where: { id: { in: topProductIds } },
      select: { id: true, name: true, images: true, price: true, discountPrice: true },
    });
    const bestSellers = topProducts.map((p) => ({ ...p, qtySold: qtySold[p.id] ?? 0 }))
      .sort((a, b) => b.qtySold - a.qtySold);

    // Stock alerts
    const lowStock  = await prisma.product.findMany({ where: { stock: { gt: 0, lte: 5 } }, select: { id: true, name: true, stock: true } });
    const outOfStock = await prisma.product.findMany({ where: { stock: { lte: 0 } }, select: { id: true, name: true, stock: true } });

    const totalRevenue = recentOrders.reduce((s, o) => s + o.totalPrice, 0);

    return res.status(200).json({
      success: true,
      data: { revenueByDay, bestSellers, lowStock, outOfStock, totalRevenue, orderCount: recentOrders.length },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
