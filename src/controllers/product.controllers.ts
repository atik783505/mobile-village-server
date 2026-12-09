import { Request, Response } from 'express';
import prisma from '../config/prisma';

const generateUniqueSKU = (category: string) => {
  const prefix = category ? category.slice(0, 3).toUpperCase() : 'PRD';
  const timestamp = Date.now().toString().slice(-4);
  const random = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${timestamp}${random}`;
};

// GET /api/products?search=&brand=&category=&minPrice=&maxPrice=&inStock=&sortBy=
// A review is a verified purchase when the reviewer has a DELIVERED
// order containing the product.
async function verifiedReviewerIds(productId: string, userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const orders = await prisma.order.findMany({
    where: {
      userId: { in: userIds },
      orderStatus: 'DELIVERED',
      items: { some: { productId } },
    },
    select: { userId: true },
  });
  return new Set(orders.map((o) => o.userId).filter(Boolean) as string[]);
}

export const getProducts = async (req: Request, res: Response) => {
  try {
    const {
      search, brand, category,
      minPrice, maxPrice, inStock, sortBy,
    } = req.query as Record<string, string | undefined>;

    const where: any = {};

    if (search) {
      where.OR = [
        { name:  { contains: search, mode: 'insensitive' } },
        { brand: { contains: search, mode: 'insensitive' } },
        { sku:   { contains: search, mode: 'insensitive' } },
      ];
    }
    if (brand)    where.brand    = { contains: brand,    mode: 'insensitive' };
    if (category) where.category = { contains: category, mode: 'insensitive' };
    if (minPrice || maxPrice) {
      where.price = {};
      if (minPrice) where.price.gte = parseFloat(minPrice);
      if (maxPrice) where.price.lte = parseFloat(maxPrice);
    }
    if (inStock === 'true') where.stock = { gt: 0 };

    const orderBy: any =
      sortBy === 'price_asc'  ? { price: 'asc' }  :
      sortBy === 'price_desc' ? { price: 'desc' } :
      { createdAt: 'desc' };

    const products = await prisma.product.findMany({ where, orderBy });

    return res.status(200).json({ success: true, count: products.length, data: products });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/products/categories — dynamic categories derived from real products
export const getCategories = async (_req: Request, res: Response) => {
  try {
    const products = await prisma.product.findMany({
      where: { isAvailable: true },
      select: { category: true, images: true },
      orderBy: { createdAt: 'desc' },
    });
    const map = new Map<string, { name: string; count: number; image: string | null }>();
    for (const prod of products) {
      const name = (prod.category || 'Other').trim();
      if (!name) continue;
      const cur = map.get(name.toLowerCase()) ?? { name, count: 0, image: null };
      cur.count += 1;
      if (!cur.image && prod.images?.[0]) cur.image = prod.images[0];
      map.set(name.toLowerCase(), cur);
    }
    const data = [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/products/flash-sale
export const getFlashSaleProducts = async (_req: Request, res: Response) => {
  try {
    const now = new Date();
    const products = await prisma.product.findMany({
      where: {
        discountPrice: { not: null },
        isAvailable: true,
        OR: [
          { saleEndsAt: null },
          { saleEndsAt: { gt: now } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });
    return res.status(200).json({ success: true, count: products.length, data: products });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/products/:id  — includes reviews + avg rating
export const getProductById = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        reviews: {
          include: { user: { select: { id: true, name: true, image: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });

    const avgRating =
      product.reviews.length > 0
        ? product.reviews.reduce((s, r) => s + r.rating, 0) / product.reviews.length
        : null;

    const verified = await verifiedReviewerIds(id, product.reviews.map((r) => r.userId));
    const reviews = product.reviews.map((r) => ({ ...r, verifiedPurchase: verified.has(r.userId) }));
    return res.status(200).json({ success: true, data: { ...product, reviews, avgRating } });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/products  (admin)
export const createProduct = async (req: Request, res: Response) => {
  try {
    const {
      name, shortDescription, fullDescription, category, price, stock,
      images, brand, sku: userSKU, discountPrice, saleEndsAt,
      isPreorder, specifications,
    } = req.body;

    if (!name || !shortDescription || !fullDescription || !category || price === undefined) {
      return res.status(400).json({ success: false, message: 'Required fields missing.' });
    }

    const sku = userSKU ? String(userSKU).toUpperCase() : generateUniqueSKU(category);

    const product = await prisma.product.create({
      data: {
        name, shortDescription, fullDescription, category,
        price: parseFloat(price),
        stock: stock ? parseInt(stock, 10) : 0,
        images: images ? (Array.isArray(images) ? images : [images]) : [],
        brand: brand || null,
        sku,
        discountPrice: discountPrice ? parseFloat(discountPrice) : null,
        saleEndsAt: saleEndsAt ? new Date(saleEndsAt) : null,
        isPreorder: Boolean(isPreorder),
        specifications: specifications || null,
      },
    });

    return res.status(201).json({ success: true, message: 'Product created!', data: product });
  } catch (error: any) {
    if (error?.code === 'P2002')
      return res.status(400).json({ success: false, message: 'SKU already exists.' });
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/products/:id  (admin)
export const updateProduct = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ success: false, message: 'Product not found.' });

    const wasOutOfStock = existing.stock <= 0;

    const {
      name, shortDescription, fullDescription, category, price, stock,
      images, brand, sku, discountPrice, saleEndsAt, isAvailable,
      isPreorder, specifications,
    } = req.body;

    const updated = await prisma.product.update({
      where: { id },
      data: {
        ...(name             !== undefined && { name }),
        ...(shortDescription !== undefined && { shortDescription }),
        ...(fullDescription  !== undefined && { fullDescription }),
        ...(category         !== undefined && { category }),
        ...(price            !== undefined && { price: parseFloat(price) }),
        ...(stock            !== undefined && { stock: parseInt(stock, 10) }),
        ...(images           !== undefined && { images: Array.isArray(images) ? images : [images] }),
        ...(brand            !== undefined && { brand: brand || null }),
        ...(sku              !== undefined && { sku: String(sku).toUpperCase() }),
        ...(discountPrice    !== undefined && { discountPrice: discountPrice ? parseFloat(discountPrice) : null }),
        ...(saleEndsAt       !== undefined && { saleEndsAt: saleEndsAt ? new Date(saleEndsAt) : null }),
        ...(isAvailable      !== undefined && { isAvailable: Boolean(isAvailable) }),
        ...(isPreorder       !== undefined && { isPreorder: Boolean(isPreorder) }),
        ...(specifications   !== undefined && { specifications }),
        ...((req.body as any).isFeatured !== undefined && { isFeatured: Boolean((req.body as any).isFeatured) }),
      },
    });

    // Stock restock alert — if stock went from 0 to positive
    const newStock = stock !== undefined ? parseInt(stock, 10) : existing.stock;
    if (wasOutOfStock && newStock > 0) {
      // Find all wishlist subscribers who want notification
      const subscribers = await prisma.wishlistItem.findMany({
        where: { productId: id, notifyOnRestock: true },
        include: { user: { select: { id: true, name: true, email: true } } },
      });

      // Log notification (in production: send email/push)
      if (subscribers.length > 0) {
        console.log(`[Restock Alert] "${updated.name}" is back in stock. Notifying ${subscribers.length} user(s):`);
        subscribers.forEach((s) => {
          console.log(`  → ${s.user.name} (${s.user.email})`);
        });
        // TODO: integrate email service (Resend/Nodemailer) to send actual emails
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Product updated!',
      data: updated,
      restockAlerts: wasOutOfStock && newStock > 0 ? (await prisma.wishlistItem.count({ where: { productId: id, notifyOnRestock: true } })) : 0,
    });
  } catch (error: any) {
    if (error?.code === 'P2002')
      return res.status(400).json({ success: false, message: 'SKU already exists.' });
    return res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/products/:id  (admin)
export const deleteProduct = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ success: false, message: 'Product not found.' });

    await prisma.product.delete({ where: { id } });
    return res.status(200).json({ success: true, message: 'Product deleted.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/products/:id/reviews
export const getReviews = async (req: Request, res: Response) => {
  try {
    const productId = req.params['id'] as string;
    const reviews = await prisma.review.findMany({
      where: { productId },
      include: { user: { select: { id: true, name: true, image: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const verified = await verifiedReviewerIds(productId, reviews.map((r) => r.userId));
    const data = reviews.map((r) => ({ ...r, verifiedPurchase: verified.has(r.userId) }));
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/products/:id/reviews  (login) — upsert (one per user per product)
export const upsertReview = async (req: Request, res: Response) => {
  try {
    const userId    = (req as any).user.id as string;
    const productId = req.params['id'] as string;
    const { rating, comment } = req.body;

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, message: 'Rating must be 1–5.' });
    }

    const delivered = await prisma.order.findFirst({
      where: { userId, orderStatus: 'DELIVERED', items: { some: { productId } } },
      select: { id: true },
    });
    if (!delivered) {
      return res.status(403).json({
        success: false,
        message: 'Only customers whose order for this product was delivered can write a review.',
      });
    }

    const review = await prisma.review.upsert({
      where:  { userId_productId: { userId, productId } },
      update: { rating: parseInt(rating, 10), comment: comment || null },
      create: { userId, productId, rating: parseInt(rating, 10), comment: comment || null },
      include: { user: { select: { id: true, name: true, image: true } } },
    });

    return res.status(200).json({ success: true, data: { ...review, verifiedPurchase: true } });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
