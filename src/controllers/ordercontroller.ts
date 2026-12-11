import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError } from '../utils/errors';
import {
  normalizeBdPhone, BD_PHONE_MESSAGE, cleanString,
  effectivePrice, parsePagination, dhakaDayKey,
} from '../utils/validate';
import { isBlacklisted, BLACKLIST_MESSAGE, maybeAutoBlacklist } from '../utils/blacklist';
import { recordOrderStatus, getOrderHistories, getOrderHistory } from '../utils/order-history';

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

// Friendly, client-safe failure raised inside a transaction (rolls back).
class FriendlyError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function friendlyOrServerError(res: Response, error: any) {
  if (error instanceof FriendlyError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  return serverError(res, error);
}

type OrderLine = {
  productId: string;
  quantity: number;
  product: {
    name: string; price: number; discountPrice: number | null;
    saleEndsAt: Date | null; isPreorder: boolean; isAvailable: boolean; stock: number;
  };
};

// Validate + normalise the shared checkout fields. Returns an error
// message, or the cleaned values.
function validateCheckoutFields(body: any): { error: string } | { shippingAddress: string; phone: string } {
  const shippingAddress = cleanString(body?.shippingAddress, 500, 5);
  if (!shippingAddress) {
    return { error: 'Please enter your full shipping address (up to 500 characters).' };
  }
  const phone = normalizeBdPhone(body?.phone);
  if (!phone) return { error: BD_PHONE_MESSAGE };
  return { shippingAddress, phone };
}

// A supplied coupon must actually apply — never silently charge full
// price. Invalid / inactive / expired / exhausted / minimum-not-met all
// return a friendly 400 so the customer can fix or remove the code.
async function resolveCoupon(
  couponCode: unknown,
  subtotal: number,
): Promise<{ discountAmount: number; appliedCoupon: string | null }> {
  if (couponCode === undefined || couponCode === null || couponCode === '') {
    return { discountAmount: 0, appliedCoupon: null };
  }
  const code = cleanString(couponCode, 50);
  if (!code) throw new FriendlyError('This coupon code is not valid. Please check it or remove it and try again.');

  const coupon = await prisma.coupon.findUnique({ where: { code: code.toUpperCase() } });
  if (!coupon || !coupon.isActive || coupon.discountPct < 1 || coupon.discountPct > 90) {
    throw new FriendlyError('This coupon code is not valid. Please check it or remove it and try again.');
  }
  if (coupon.expiresAt && coupon.expiresAt <= new Date()) {
    throw new FriendlyError('This coupon has expired. Please remove it and try again.');
  }
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    throw new FriendlyError('This coupon has reached its usage limit. Please remove it and try again.');
  }
  if (subtotal < coupon.minOrderAmt) {
    throw new FriendlyError(
      `This coupon needs a minimum order of ৳${coupon.minOrderAmt}. Please add more items or remove the coupon.`,
    );
  }
  const discountAmount = Math.min(subtotal, Math.round((subtotal * coupon.discountPct) / 100));
  return { discountAmount, appliedCoupon: coupon.code };
}

// Race-safe reservation inside the order transaction:
// - stock: conditional decrement (only while stock >= quantity and the
//   product is still available), so two simultaneous orders cannot
//   oversell the last unit;
// - coupon: conditional increment (only while active, unexpired and
//   usedCount < usageLimit), so the last coupon use cannot be spent twice.
// Any failure aborts the whole transaction with a friendly message.
async function reserveStockAndCoupon(tx: any, lines: OrderLine[], appliedCoupon: string | null) {
  for (const line of lines) {
    if (line.product.isPreorder) continue;
    const claimed = await tx.product.updateMany({
      where: { id: line.productId, isAvailable: true, stock: { gte: line.quantity } },
      data: { stock: { decrement: line.quantity } },
    });
    if (claimed.count === 0) {
      const current = await tx.product.findUnique({
        where: { id: line.productId },
        select: { stock: true, isAvailable: true },
      });
      if (!current || !current.isAvailable) {
        throw new FriendlyError(`"${line.product.name}" is no longer available. Please remove it and try again.`);
      }
      throw new FriendlyError(
        current.stock > 0
          ? `Sorry, "${line.product.name}" has only ${current.stock} unit(s) left now. Please reduce the quantity and try again.`
          : `Sorry, "${line.product.name}" just sold out. Please remove it and try again.`,
      );
    }
  }

  if (appliedCoupon) {
    // Field-to-field comparison (usedCount < usageLimit) needs raw SQL;
    // table/column names are Prisma's defaults for the Coupon model.
    const claimed: number = await tx.$executeRaw`
      UPDATE "Coupon"
      SET "usedCount" = "usedCount" + 1, "updatedAt" = NOW()
      WHERE "code" = ${appliedCoupon}
        AND "isActive" = true
        AND ("expiresAt" IS NULL OR "expiresAt" > NOW())
        AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`;
    if (claimed === 0) {
      throw new FriendlyError(
        'This coupon was just used up or expired. Please remove it and place the order again.',
      );
    }
  }
}

function checkLinesAvailable(lines: OrderLine[]): string | null {
  for (const line of lines) {
    if (!line.product.isAvailable) {
      return `"${line.product.name}" is no longer available. Please remove it from your cart.`;
    }
    if (!line.product.isPreorder && line.product.stock < line.quantity) {
      return `"${line.product.name}" has only ${line.product.stock} units left.`;
    }
  }
  return null;
}

// ১. Logged-in user — DB cart থেকে order (coupon + preorder support)
export const createOrder = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const { paymentMethod = 'COD', couponCode, deliveryArea } = req.body ?? {};
    if (paymentMethod !== 'COD')
      return res.status(400).json({ success: false, message: 'Only Cash on Delivery (COD) is available right now.' });

    const fields = validateCheckoutFields(req.body);
    if ('error' in fields) return res.status(400).json({ success: false, message: fields.error });
    const { shippingAddress, phone } = fields;
    if (await isBlacklisted(phone)) return res.status(403).json({ success: false, message: BLACKLIST_MESSAGE });

    const dbUser = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const cart = await prisma.cart.findUnique({
      where: { userId },
      include: { items: { include: { product: true } } },
    });

    if (!cart || cart.items.length === 0)
      return res.status(400).json({ success: false, message: 'Your cart is empty.' });

    const lines: OrderLine[] = cart.items.map((item) => ({
      productId: item.productId, quantity: item.quantity, product: item.product,
    }));
    const unavailable = checkLinesAvailable(lines);
    if (unavailable) return res.status(400).json({ success: false, message: unavailable });

    const now = new Date();
    const subtotal = lines.reduce((sum, l) => sum + effectivePrice(l.product, now) * l.quantity, 0);
    const { discountAmount, appliedCoupon } = await resolveCoupon(couponCode, subtotal);

    const deliveryCharge = deliveryChargeFor(deliveryArea);
    const totalPrice = Math.max(0, subtotal - discountAmount) + deliveryCharge;
    const orderStatus = lines.some((l) => l.product.isPreorder) ? 'PREORDER' : 'PENDING';

    const order = await prisma.$transaction(async (tx) => {
      await reserveStockAndCoupon(tx, lines, appliedCoupon);
      const newOrder = await tx.order.create({
        data: {
          userId,
          customerName: (dbUser?.name ?? 'Customer').slice(0, 100),
          totalPrice,
          discountAmount,
          couponCode: appliedCoupon,
          shippingAddress, phone, paymentMethod, orderStatus,
          items: {
            create: lines.map((l) => ({
              productId: l.productId,
              quantity: l.quantity,
              price: effectivePrice(l.product, now),
            })),
          },
        },
        include: { items: { include: { product: true } } },
      });
      await recordOrderStatus(tx, {
        orderId: newOrder.id, fromStatus: null, toStatus: orderStatus,
        actor: 'customer', actorId: userId, reason: 'Order placed',
      });
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      return newOrder;
    });

    return res.status(201).json({ success: true, message: 'Order placed!', data: { ...order, deliveryCharge } });
  } catch (error: any) {
    return friendlyOrServerError(res, error);
  }
};

// ২. Guest order
export const createGuestOrder = async (req: Request, res: Response) => {
  try {
    const {
      customerName: rawName, paymentMethod = 'COD', couponCode, deliveryArea, items,
    } = req.body ?? {};
    if (paymentMethod !== 'COD')
      return res.status(400).json({ success: false, message: 'Only Cash on Delivery (COD) is available right now.' });

    const fields = validateCheckoutFields(req.body);
    if ('error' in fields) return res.status(400).json({ success: false, message: fields.error });
    const { shippingAddress, phone } = fields;
    if (await isBlacklisted(phone)) return res.status(403).json({ success: false, message: BLACKLIST_MESSAGE });

    const customerName =
      rawName === undefined || rawName === null || rawName === ''
        ? 'Guest Customer'
        : cleanString(rawName, 100, 2);
    if (!customerName)
      return res.status(400).json({ success: false, message: 'Please enter your name (2–100 characters).' });

    if (!items || !Array.isArray(items) || items.length === 0 || items.length > 50)
      return res.status(400).json({ success: false, message: 'Order items are required (up to 50 items).' });

    // Merge duplicate product lines so stock checks/decrements see totals.
    const qtyByProduct = new Map<string, number>();
    for (const item of items) {
      const qty = Number(item?.quantity);
      if (!item?.productId || typeof item.productId !== 'string' ||
          !Number.isInteger(qty) || qty < 1 || qty > 999)
        return res.status(400).json({ success: false, message: 'Each order item needs a product and a whole-number quantity of at least 1.' });
      qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + qty);
    }

    const products = await prisma.product.findMany({ where: { id: { in: [...qtyByProduct.keys()] } } });
    const pMap = new Map<string, typeof products[0]>(products.map((p) => [p.id, p]));

    const lines: OrderLine[] = [];
    for (const [productId, quantity] of qtyByProduct) {
      const product = pMap.get(productId);
      if (!product) return res.status(404).json({ success: false, message: 'One of the products in your order was not found. Please refresh and try again.' });
      lines.push({ productId, quantity, product });
    }
    const unavailable = checkLinesAvailable(lines);
    if (unavailable) return res.status(400).json({ success: false, message: unavailable });

    const now = new Date();
    const subtotal = lines.reduce((sum, l) => sum + effectivePrice(l.product, now) * l.quantity, 0);
    const { discountAmount, appliedCoupon } = await resolveCoupon(couponCode, subtotal);

    const deliveryCharge = deliveryChargeFor(deliveryArea);
    const totalPrice = Math.max(0, subtotal - discountAmount) + deliveryCharge;
    const orderStatus = lines.some((l) => l.product.isPreorder) ? 'PREORDER' : 'PENDING';

    const order = await prisma.$transaction(async (tx) => {
      await reserveStockAndCoupon(tx, lines, appliedCoupon);
      const newOrder = await tx.order.create({
        data: {
          userId: null, customerName, totalPrice, discountAmount,
          couponCode: appliedCoupon, shippingAddress, phone, paymentMethod, orderStatus,
          items: {
            create: lines.map((l) => ({
              productId: l.productId, quantity: l.quantity, price: effectivePrice(l.product, now),
            })),
          },
        },
        include: { items: { include: { product: true } } },
      });
      await recordOrderStatus(tx, {
        orderId: newOrder.id, fromStatus: null, toStatus: orderStatus,
        actor: 'customer', actorId: null, reason: 'Guest order placed',
      });
      return newOrder;
    });

    return res.status(201).json({ success: true, message: 'Order placed!', data: { ...order, deliveryCharge } });
  } catch (error: any) {
    return friendlyOrServerError(res, error);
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
    const histories = await getOrderHistories(orders);
    const data = orders.map((o) => ({ ...o, statusHistory: histories.get(o.id) ?? [] }));
    return res.status(200).json({ success: true, count: orders.length, data });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// ৩খ. Customer — nijer ekta order-er status history (ownership check)
export const getMyOrderHistory = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const order = await prisma.order.findFirst({
      where: { id: req.params['orderId'] as string, userId },
      select: { id: true, orderStatus: true, createdAt: true, updatedAt: true },
    });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    return res.status(200).json({ success: true, data: await getOrderHistory(order) });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// ৪খ. Admin — jekono order-er status history
export const getAdminOrderHistory = async (req: Request, res: Response) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params['orderId'] as string },
      select: { id: true, orderStatus: true, createdAt: true, updatedAt: true },
    });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    return res.status(200).json({ success: true, data: await getOrderHistory(order) });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// ৪. Admin সব orders — ?page=&limit= (default limit 500, cap 500;
// total/page/limit/totalPages are additive, `data` array shape unchanged)
export const getAllOrdersForAdmin = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        include: {
          user:  { select: { name: true, email: true } },
          items: { include: { product: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip, take: limit,
      }),
      prisma.order.count(),
    ]);
    const histories = await getOrderHistories(orders);
    const data = orders.map((o) => ({ ...o, statusHistory: histories.get(o.id) ?? [] }));
    return res.status(200).json({
      success: true, count: orders.length, total, page, limit,
      totalPages: Math.max(1, Math.ceil(total / limit)), data,
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};


// Restore stock + coupon use exactly once on cancel (called only after the
// atomic status claim succeeds). Preorder items were never decremented.
async function restoreStockAndCoupon(tx: any, order: any) {
  for (const item of order.items) {
    if (!item.product.isPreorder) {
      await tx.product.update({
        where: { id: item.productId },
        data: { stock: { increment: item.quantity } },
      });
    }
  }
  if (order.couponCode) {
    await tx.coupon.updateMany({
      where: { code: order.couponCode, usedCount: { gt: 0 } },
      data: { usedCount: { decrement: 1 } },
    });
  }
}

// Cancel audit log (who/when/reason), table created lazily like blacklist.
let cancelLogReady: Promise<void> | null = null;
async function logCancellation(orderId: string, actor: string, reason: string | null) {
  try {
    if (!cancelLogReady) {
      cancelLogReady = prisma.$executeRawUnsafe(
        'CREATE TABLE IF NOT EXISTS "OrderCancelLog" (' +
        '"id" TEXT PRIMARY KEY, "orderId" TEXT NOT NULL, "actor" TEXT NOT NULL, ' +
        '"reason" TEXT, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW())',
      ).then(() => undefined).catch((e) => { cancelLogReady = null; throw e; });
    }
    await cancelLogReady;
    const { randomUUID } = await import('crypto');
    await prisma.$executeRawUnsafe(
      'INSERT INTO "OrderCancelLog" ("id","orderId","actor","reason") VALUES ($1,$2,$3,$4)',
      randomUUID(), orderId, actor, reason);
  } catch (e) { console.error('[order] cancel log failed', e); }
}

// ৫. Admin order status update — transitions enforced, stock restored on cancel
export const updateOrderStatus = async (req: Request, res: Response) => {
  try {
    const orderId = req.params['orderId'] as string;
    const { orderStatus } = req.body;
    const rawNote = req.body?.note ?? req.body?.reason;
    const note = rawNote === undefined || rawNote === null || rawNote === ''
      ? null : cleanString(rawNote, 300);
    if (rawNote && !note)
      return res.status(400).json({ success: false, message: 'Note is too long (max 300 characters).' });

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
      if (claimed.count === 0) throw new Error('ORDER_STATUS_CONFLICT');

      if (orderStatus === 'CANCELLED') await restoreStockAndCoupon(tx, order);
      await recordOrderStatus(tx, {
        orderId, fromStatus: order.orderStatus, toStatus: orderStatus,
        actor: 'admin', actorId: (req as any).user?.id ?? null, reason: note,
      });
      return tx.order.findUnique({
        where: { id: orderId },
        include: { items: { include: { product: true } }, user: { select: { name: true, email: true } } },
      });
    });

    if (orderStatus === 'CANCELLED') {
      await logCancellation(orderId, 'admin', note);
      if (updated?.phone) await maybeAutoBlacklist(updated.phone);
    }
    return res.status(200).json({ success: true, message: `Status updated to ${orderStatus}.`, data: updated });
  } catch (error: any) {
    if (error?.message === 'ORDER_STATUS_CONFLICT') {
      return res.status(409).json({
        success: false,
        message: 'This order was just updated by someone else. Please refresh and try again.',
      });
    }
    return serverError(res, error, 'Could not update this order. Please try again.');
  }
};


// ৫খ. Customer cancels own order — only while PENDING/PREORDER (before the
// shop confirms). After CONFIRMED they must call the shop. Stock + coupon
// restored exactly once via the atomic claim. Customer cancels count toward
// the same 3-cancel auto-blacklist as admin cancels (abuse protection;
// admin can remove from blacklist).
export const cancelMyOrder = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id as string;
    const orderId = req.params['orderId'] as string;
    const reason = req.body?.reason === undefined || req.body?.reason === null || req.body?.reason === ''
      ? null : cleanString(req.body.reason, 300);
    if (req.body?.reason && !reason)
      return res.status(400).json({ success: false, message: 'Reason is too long (max 300 characters).' });

    const order = await prisma.order.findFirst({
      where: { id: orderId, userId },
      include: { items: { include: { product: true } } },
    });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    if (order.orderStatus === 'CANCELLED')
      return res.status(200).json({ success: true, message: 'Order is already cancelled.', data: order });
    if (!['PENDING', 'PREORDER'].includes(order.orderStatus)) {
      return res.status(409).json({
        success: false,
        message: 'Order-ti confirm hoye geche, ekhon online-e cancel kora jabe na. Dokan-e call kore cancel korun. (This order is already confirmed — please call the shop to cancel.)',
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id: orderId, userId, orderStatus: order.orderStatus },
        data: { orderStatus: 'CANCELLED' },
      });
      if (claimed.count === 0) throw new Error('ORDER_STATUS_CONFLICT');
      await restoreStockAndCoupon(tx, order);
      await recordOrderStatus(tx, {
        orderId, fromStatus: order.orderStatus, toStatus: 'CANCELLED',
        actor: 'customer', actorId: userId, reason,
      });
      return tx.order.findUnique({
        where: { id: orderId },
        include: { items: { include: { product: true } } },
      });
    });

    await logCancellation(orderId, `customer:${userId}`, reason);
    if (updated?.phone) await maybeAutoBlacklist(updated.phone);
    return res.status(200).json({ success: true, message: 'Order cancelled.', data: updated });
  } catch (error: any) {
    if (error?.message === 'ORDER_STATUS_CONFLICT') {
      return res.status(409).json({
        success: false,
        message: 'This order was just updated. Please refresh and try again.',
      });
    }
    return serverError(res, error, 'Could not cancel this order. Please try again.');
  }
};

// ৬. Admin sales report — daily (last 30 days) + monthly (last 12
// months) chart series, best sellers, low/out of stock. Buckets are
// Asia/Dhaka (UTC+6) by order placed date. Revenue is DELIVERED only
// (COD money actually collected — honest); orders counts non-cancelled
// orders placed. Legacy 14-day fields keep their old meaning.
export const getSalesReport = async (_req: Request, res: Response) => {
  try {
    const now = new Date();
    const dhakaNow = new Date(now.getTime() + 6 * 60 * 60 * 1000);
    // Dhaka calendar anchors (as UTC dates of the Dhaka wall clock).
    const todayKey = dhakaNow.toISOString().slice(0, 10);
    const [ty, tm, td] = todayKey.split('-').map(Number);
    const dayKeys: string[] = [];
    for (let i = 29; i >= 0; i--) {
      dayKeys.push(new Date(Date.UTC(ty, tm - 1, td - i)).toISOString().slice(0, 10));
    }
    const monthKeys: string[] = [];
    for (let i = 11; i >= 0; i--) {
      monthKeys.push(new Date(Date.UTC(ty, tm - 1 - i, 1)).toISOString().slice(0, 7));
    }
    // Fetch from the start of the oldest month bucket (Dhaka) minus a
    // day of slack; bucketing below decides what counts.
    const [oy, om] = monthKeys[0].split('-').map(Number);
    const since = new Date(Date.UTC(oy, om - 1, 1) - 24 * 60 * 60 * 1000);

    const orders = await prisma.order.findMany({
      where: { createdAt: { gte: since }, orderStatus: { notIn: ['CANCELLED'] } },
      select: { createdAt: true, totalPrice: true, orderStatus: true },
      orderBy: { createdAt: 'asc' },
    });

    type Bucket = { revenue: number; orders: number; deliveredOrders: number };
    const dailyMap = new Map<string, Bucket>(dayKeys.map((k) => [k, { revenue: 0, orders: 0, deliveredOrders: 0 }]));
    const monthlyMap = new Map<string, Bucket>(monthKeys.map((k) => [k, { revenue: 0, orders: 0, deliveredOrders: 0 }]));
    for (const order of orders) {
      const day = dhakaDayKey(order.createdAt);
      for (const bucket of [dailyMap.get(day), monthlyMap.get(day.slice(0, 7))]) {
        if (!bucket) continue;
        bucket.orders += 1;
        if (order.orderStatus === 'DELIVERED') {
          bucket.revenue += order.totalPrice;
          bucket.deliveredOrders += 1;
        }
      }
    }
    const daily = dayKeys.map((date) => ({ date, ...dailyMap.get(date)! }));
    const monthly = monthKeys.map((month) => ({ month, ...monthlyMap.get(month)! }));

    // Legacy last-14-days fields (unchanged meaning for older clients).
    const since14 = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const recentOrders = await prisma.order.findMany({
      where: { createdAt: { gte: since14 }, orderStatus: { notIn: ['CANCELLED'] } },
      include: { items: true },
      orderBy: { createdAt: 'asc' },
    });
    const revenueByDay: Record<string, number> = {};
    const deliveredRevenueByDay: Record<string, number> = {};
    let deliveredRevenue = 0;
    let deliveredOrderCount = 0;
    for (const order of recentOrders) {
      const day = dhakaDayKey(order.createdAt);
      revenueByDay[day] = (revenueByDay[day] ?? 0) + order.totalPrice;
      if (order.orderStatus === 'DELIVERED') {
        deliveredRevenue += order.totalPrice;
        deliveredOrderCount += 1;
        deliveredRevenueByDay[day] = (deliveredRevenueByDay[day] ?? 0) + order.totalPrice;
      }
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

    // Stock alerts (archived products excluded)
    const [lowStock, outOfStock] = await Promise.all([
      prisma.product.findMany({ where: { isAvailable: true, stock: { gt: 0, lte: 5 } }, select: { id: true, name: true, stock: true } }),
      prisma.product.findMany({ where: { isAvailable: true, stock: { lte: 0 } }, select: { id: true, name: true, stock: true } }),
    ]);

    const totalRevenue = recentOrders.reduce((s, o) => s + o.totalPrice, 0);

    return res.status(200).json({
      success: true,
      data: {
        daily, monthly,
        revenueByDay, deliveredRevenueByDay, bestSellers, lowStock, outOfStock,
        totalRevenue, deliveredRevenue, deliveredOrderCount,
        orderCount: recentOrders.length,
      },
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};


// Guest order tracking: phone + order ID/short code BOTH must match.
// Phone alone never lists orders. Address/name are masked in response.
export const trackGuestOrder = async (req: Request, res: Response) => {
  try {
    const phone = normalizeBdPhone(req.body?.phone);
    if (!phone) return res.status(400).json({ success: false, message: BD_PHONE_MESSAGE });
    const rawCode = cleanString(req.body?.orderId ?? req.body?.code, 64, 6);
    if (!rawCode) return res.status(400).json({ success: false, message: 'Order ID / code din — order korar por je code dekhiyechilo seta.' });
    const code = rawCode.replace(/^#/, '').trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(code)) return res.status(400).json({ success: false, message: 'Order ID / code thik moto din.' });

    const candidates = await prisma.order.findMany({
      where: { phone },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { items: { include: { product: { select: { name: true, images: true } } } } },
    });
    const order = candidates.find(o => o.id.toLowerCase() === code || o.id.slice(-10).toLowerCase() === code);
    // Same generic 404 whether phone or code is wrong (no probing).
    if (!order) return res.status(404).json({ success: false, message: 'Ei phone number + order code diye kono order pawa jay ni. Dui tai check kore abar try korun.' });

    const steps = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'];
    const status = order.orderStatus;
    const currentIdx = status === 'PREORDER' ? 0 : steps.indexOf(status);
    const history = await getOrderHistory(order);
    const dateByStatus = new Map<string, string>();
    for (const h of history) dateByStatus.set(h.toStatus, new Date(h.createdAt).toISOString());
    if (!dateByStatus.has('PENDING') && !dateByStatus.has('PREORDER'))
      dateByStatus.set(status === 'PREORDER' ? 'PREORDER' : 'PENDING', order.createdAt.toISOString());
    const timeline = steps.map((s, i) => ({
      status: s,
      done: status !== 'CANCELLED' && currentIdx >= i,
      current: status !== 'CANCELLED' && currentIdx === i,
      at: dateByStatus.get(s) ?? null,
    }));
    // Guest-safe history: no actorId, admin shown as shop.
    const publicHistory = history.map((h) => ({
      fromStatus: h.fromStatus, toStatus: h.toStatus,
      actor: h.actor === 'admin' ? 'shop' : h.actor,
      reason: h.reason, createdAt: h.createdAt,
    }));
    const estimate =
      status === 'DELIVERED' ? 'Order delivered hoye geche.'
      : status === 'CANCELLED' ? 'Order cancelled.'
      : status === 'SHIPPED' ? 'Delivery 1–2 diner moddhe asha kora jay.'
      : 'Sadharonoto 2–4 diner moddhe delivery hoy. Dokan theke call kore confirm kora hobe.';
    const addr = order.shippingAddress || '';
    const maskedAddress = addr.length > 18 ? `${addr.slice(0, 10)}•••${addr.slice(-8)}` : '•••';
    return res.json({
      success: true,
      data: {
        code: order.id.slice(-10).toUpperCase(),
        status, timeline, history: publicHistory, estimate,
        customerName: (order.customerName || '').split(' ')[0],
        maskedAddress,
        phone: `${phone.slice(0, 5)}•••${phone.slice(-3)}`,
        totalPrice: order.totalPrice,
        discountAmount: order.discountAmount,
        paymentMethod: order.paymentMethod,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        items: order.items.map(i => ({
          name: i.product?.name ?? 'Product', quantity: i.quantity, price: i.price,
          image: i.product?.images?.[0] ?? null,
        })),
      },
    });
  } catch (error) {
    return serverError(res, error);
  }
};
