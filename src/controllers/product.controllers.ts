import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { serverError, setPublicCache, parseBool } from '../utils/errors';
import { cleanString, toFiniteNumber, isHttpUrl } from '../utils/validate';

const generateUniqueSKU = (category: string) => {
  const prefix = category ? category.slice(0, 3).toUpperCase() : 'PRD';
  const timestamp = Date.now().toString().slice(-4);
  const random = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${timestamp}${random}`;
};


// Validate product fields. `partial` (PATCH) only checks supplied fields;
// price/discountPrice are cross-checked against the merged final values
// whenever either one is being changed. Returns an error message or the
// cleaned data to persist.
function validateProductFields(
  body: any,
  partial: boolean,
  existing?: { price: number; discountPrice: number | null },
): { error: string } | { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const has = (key: string) => body?.[key] !== undefined;

  const textFields: Array<[string, number, string]> = [
    ['name', 200, 'Product name'],
    ['shortDescription', 1000, 'Short description'],
    ['fullDescription', 10000, 'Full description'],
    ['category', 100, 'Category'],
  ];
  for (const [key, max, label] of textFields) {
    if (!partial || has(key)) {
      const value = cleanString(body?.[key], max);
      if (!value) return { error: `${label} is required (up to ${max} characters).` };
      data[key] = value;
    }
  }

  if (!partial || has('price')) {
    const price = toFiniteNumber(body?.price);
    if (Number.isNaN(price) || price <= 0 || price > 100000000) {
      return { error: 'Price must be more than ৳0.' };
    }
    data.price = price;
  }

  if (has('stock')) {
    const stock = toFiniteNumber(body.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) {
      return { error: 'Stock must be a whole number of 0 or more.' };
    }
    data.stock = stock;
  } else if (!partial) {
    data.stock = 0;
  }

  if (!partial || has('images')) {
    const images = body?.images;
    if (!Array.isArray(images) || images.length === 0 || images.length > 20 ||
        !images.every((img) => isHttpUrl(img))) {
      return { error: 'Please add at least one product image with a valid http(s) URL (up to 20 images).' };
    }
    data.images = images.map((img: string) => img.trim());
  }

  if (has('brand')) {
    if (body.brand === null || body.brand === '') data.brand = null;
    else {
      const brand = cleanString(body.brand, 100);
      if (!brand) return { error: 'Brand must be up to 100 characters.' };
      data.brand = brand;
    }
  } else if (!partial) {
    data.brand = null;
  }

  if (has('sku') && body.sku !== null && body.sku !== '') {
    const sku = cleanString(body.sku, 64);
    if (!sku || !/^[A-Za-z0-9_-]+$/.test(sku)) {
      return { error: 'SKU must be up to 64 letters, numbers, dashes or underscores.' };
    }
    data.sku = sku.toUpperCase();
  }

  if (has('discountPrice')) {
    if (body.discountPrice === null || body.discountPrice === '') {
      data.discountPrice = null;
    } else {
      const discount = toFiniteNumber(body.discountPrice);
      if (Number.isNaN(discount) || discount <= 0) {
        return { error: 'Discount price must be more than ৳0, or empty for no discount.' };
      }
      data.discountPrice = discount;
    }
  } else if (!partial) {
    data.discountPrice = null;
  }

  // Cross-check: a discount must be genuinely below the (final) price.
  if (!partial || has('price') || has('discountPrice')) {
    const finalPrice = (data.price as number | undefined) ?? existing?.price;
    const finalDiscount = (has('discountPrice') || !partial)
      ? (data.discountPrice as number | null)
      : (existing?.discountPrice ?? null);
    if (finalPrice !== undefined && finalDiscount !== null && finalDiscount >= finalPrice) {
      return { error: 'Discount price must be less than the regular price.' };
    }
  }

  if (has('saleEndsAt')) {
    if (body.saleEndsAt === null || body.saleEndsAt === '') {
      data.saleEndsAt = null;
    } else {
      const saleEndsAt = new Date(body.saleEndsAt);
      if (Number.isNaN(saleEndsAt.getTime())) {
        return { error: 'Sale end date is not a valid date.' };
      }
      data.saleEndsAt = saleEndsAt;
    }
  } else if (!partial) {
    data.saleEndsAt = null;
  }

  for (const key of ['isPreorder', 'isAvailable', 'isFeatured'] as const) {
    if (has(key)) {
      const v = body[key];
      if (typeof v !== 'boolean' && !['true', 'false', '1', '0', 1, 0].includes(v)) {
        return { error: `${key} must be true or false.` };
      }
      data[key] = parseBool(v);
    }
  }
  if (!partial) {
    if (data.isPreorder === undefined) data.isPreorder = false;
    if (data.isFeatured === undefined) data.isFeatured = false;
  }

  if (has('specifications')) {
    if (body.specifications === null) {
      data.specifications = null;
    } else if (typeof body.specifications === 'object' &&
               JSON.stringify(body.specifications).length <= 20000) {
      data.specifications = body.specifications;
    } else {
      return { error: 'Specifications are too large or not valid.' };
    }
  } else if (!partial) {
    data.specifications = null;
  }

  return { data };
}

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
      minPrice, maxPrice, inStock, sortBy, includeArchived,
    } = req.query as Record<string, string | undefined>;

    // Archived (isAvailable=false) products are hidden from everyone except
    // an admin explicitly asking with ?includeArchived=true (admin list /
    // restore flow). A customer/guest passing the flag gets the public list.
    const isAdmin = (req as any).user?.role === 'admin';
    const showArchived = isAdmin && includeArchived === 'true';

    const where: any = showArchived ? {} : { isAvailable: true };

    if (search) {
      where.OR = [
        { name:  { contains: search, mode: 'insensitive' } },
        { brand: { contains: search, mode: 'insensitive' } },
        { sku:   { contains: search, mode: 'insensitive' } },
      ];
    }
    if (brand)    where.brand    = { contains: brand,    mode: 'insensitive' };
    if (category) where.category = { contains: category, mode: 'insensitive' };
    const min = minPrice ? parseFloat(minPrice) : NaN;
    const max = maxPrice ? parseFloat(maxPrice) : NaN;
    if (!Number.isNaN(min) || !Number.isNaN(max)) {
      where.price = {};
      if (!Number.isNaN(min)) where.price.gte = min;
      if (!Number.isNaN(max)) where.price.lte = max;
    }
    if (inStock === 'true') where.stock = { gt: 0 };

    const orderBy: any =
      sortBy === 'price_asc'  ? { price: 'asc' }  :
      sortBy === 'price_desc' ? { price: 'desc' } :
      { createdAt: 'desc' };

    // Pagination: page/limit, limit capped at 100. Default limit is 100 so
    // existing clients that pass no params still receive the full current
    // catalogue in `data` (array shape unchanged); total/page/limit are
    // additive fields for clients that paginate.
    const pageRaw = parseInt(String(req.query.page ?? ''), 10);
    const limitRaw = parseInt(String(req.query.limit ?? ''), 10);
    const page = Number.isNaN(pageRaw) || pageRaw < 1 ? 1 : pageRaw;
    const limit = Number.isNaN(limitRaw) || limitRaw < 1 ? 100 : Math.min(limitRaw, 100);

    const [products, total] = await Promise.all([
      prisma.product.findMany({ where, orderBy, skip: (page - 1) * limit, take: limit }),
      prisma.product.count({ where }),
    ]);

    if (!showArchived) setPublicCache(req, res);
    else res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({
      success: true,
      count: products.length,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      data: products,
    });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/products/categories — dynamic categories derived from real
// products. Counts come from a DB groupBy (not loading every product);
// one representative image per category via distinct.
export const getCategories = async (req: Request, res: Response) => {
  try {
    const [grouped, representatives] = await Promise.all([
      prisma.product.groupBy({
        by: ['category'],
        where: { isAvailable: true },
        _count: { _all: true },
      }),
      prisma.product.findMany({
        where: { isAvailable: true },
        distinct: ['category'],
        orderBy: [{ category: 'asc' }, { createdAt: 'desc' }],
        select: { category: true, images: true },
      }),
    ]);
    const imageByCategory = new Map<string, string | null>();
    for (const prod of representatives) {
      const key = (prod.category || 'Other').trim().toLowerCase();
      if (!imageByCategory.get(key) && prod.images?.[0]) imageByCategory.set(key, prod.images[0]);
    }
    // Merge legacy case/whitespace variants of the same category.
    const map = new Map<string, { name: string; count: number; image: string | null }>();
    for (const row of grouped) {
      const name = (row.category || 'Other').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const cur = map.get(key) ?? { name, count: 0, image: imageByCategory.get(key) ?? null };
      cur.count += row._count._all;
      map.set(key, cur);
    }
    const data = [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    setPublicCache(req, res);
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// GET /api/products/flash-sale — only genuine, live discounts:
// 0 < discountPrice < price, sale not ended, and buyable
// (stock > 0 or preorder).
export const getFlashSaleProducts = async (req: Request, res: Response) => {
  try {
    const now = new Date();
    const products = await prisma.product.findMany({
      where: {
        isAvailable: true,
        discountPrice: { gt: 0, lt: prisma.product.fields.price },
        AND: [
          { OR: [{ stock: { gt: 0 } }, { isPreorder: true }] },
          { OR: [{ saleEndsAt: null }, { saleEndsAt: { gt: now } }] },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });
    setPublicCache(req, res);
    return res.status(200).json({ success: true, count: products.length, data: products });
  } catch (error: any) {
    return serverError(res, error);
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
    const isAdmin = (req as any).user?.role === 'admin';
    if (!product || (!product.isAvailable && !isAdmin)) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const avgRating =
      product.reviews.length > 0
        ? product.reviews.reduce((s, r) => s + r.rating, 0) / product.reviews.length
        : null;

    const verified = await verifiedReviewerIds(id, product.reviews.map((r) => r.userId));
    const reviews = product.reviews.map((r) => ({ ...r, verifiedPurchase: verified.has(r.userId) }));
    if (!isAdmin) setPublicCache(req, res);
    else res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ success: true, data: { ...product, reviews, avgRating } });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// POST /api/products  (admin)
export const createProduct = async (req: Request, res: Response) => {
  try {
    const result = validateProductFields(req.body ?? {}, false);
    if ('error' in result) return res.status(400).json({ success: false, message: result.error });
    const data = result.data;
    if (!data.sku) data.sku = generateUniqueSKU(data.category as string);

    const product = await prisma.product.create({ data: data as any });
    return res.status(201).json({ success: true, message: 'Product created!', data: product });
  } catch (error: any) {
    if (error?.code === 'P2002')
      return res.status(400).json({ success: false, message: 'SKU already exists.' });
    return serverError(res, error);
  }
};

// PATCH /api/products/:id  (admin)
export const updateProduct = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ success: false, message: 'Product not found.' });

    const wasOutOfStock = existing.stock <= 0;
    const result = validateProductFields(req.body ?? {}, true, existing);
    if ('error' in result) return res.status(400).json({ success: false, message: result.error });
    if (Object.keys(result.data).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update.' });
    }

    const updated = await prisma.product.update({ where: { id }, data: result.data as any });

    // Stock restock alert — if stock went from 0 to positive
    let restockAlerts = 0;
    if (wasOutOfStock && updated.stock > 0) {
      const subscribers = await prisma.wishlistItem.findMany({
        where: { productId: id, notifyOnRestock: true },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
      restockAlerts = subscribers.length;
      if (subscribers.length > 0) {
        console.log(`[Restock Alert] "${updated.name}" is back in stock. ${subscribers.length} wishlist subscriber(s) to notify.`);
        // TODO: integrate email service (Resend/Nodemailer) to send actual emails
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Product updated!',
      data: updated,
      restockAlerts,
    });
  } catch (error: any) {
    if (error?.code === 'P2002')
      return res.status(400).json({ success: false, message: 'SKU already exists.' });
    return serverError(res, error);
  }
};

// DELETE /api/products/:id  (admin)
// Soft-delete: a product referenced by past orders cannot be hard-deleted
// (OrderItem FK is Restrict, and order history must keep resolving), so it
// is archived instead — isAvailable=false hides it from the shop, and it is
// removed from every cart/wishlist. Restore anytime with
// PATCH /api/products/:id { isAvailable: true }.
// A product with no orders is hard-deleted.
export const deleteProduct = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const existing = await prisma.product.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!existing) return res.status(404).json({ success: false, message: 'Product not found.' });

    const archive = async () => {
      await prisma.$transaction([
        prisma.cartItem.deleteMany({ where: { productId: id } }),
        prisma.wishlistItem.deleteMany({ where: { productId: id } }),
        prisma.product.update({ where: { id }, data: { isAvailable: false } }),
      ]);
      return res.status(200).json({
        success: true,
        archived: true,
        message: `"${existing.name}" has past orders, so it was archived instead of deleted. It is now hidden from the shop and removed from carts/wishlists. You can restore it anytime by setting it available again.`,
      });
    };

    const orderItemCount = await prisma.orderItem.count({ where: { productId: id } });
    if (orderItemCount > 0) return archive();

    try {
      await prisma.$transaction([
        prisma.cartItem.deleteMany({ where: { productId: id } }),
        prisma.wishlistItem.deleteMany({ where: { productId: id } }),
        prisma.review.deleteMany({ where: { productId: id } }),
        prisma.product.delete({ where: { id } }),
      ]);
    } catch (error: any) {
      // An order landed between the count and the delete: archive instead
      // of surfacing a raw foreign-key error.
      if (error?.code === 'P2003') return archive();
      throw error;
    }
    return res.status(200).json({ success: true, archived: false, message: 'Product deleted.' });
  } catch (error: any) {
    return serverError(res, error, 'Could not delete this product. Please try again.');
  }
};

// GET /api/products/:id/reviews
export const getReviews = async (req: Request, res: Response) => {
  try {
    const productId = req.params['id'] as string;
    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { isAvailable: true },
    });
    if (!product || !product.isAvailable) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    const reviews = await prisma.review.findMany({
      where: { productId },
      include: { user: { select: { id: true, name: true, image: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const verified = await verifiedReviewerIds(productId, reviews.map((r) => r.userId));
    const data = reviews.map((r) => ({ ...r, verifiedPurchase: verified.has(r.userId) }));
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error: any) {
    return serverError(res, error);
  }
};

// POST /api/products/:id/reviews  (login) — upsert (one per user per product)
export const upsertReview = async (req: Request, res: Response) => {
  try {
    const userId    = (req as any).user.id as string;
    const productId = req.params['id'] as string;
    const { rating: rawRating, comment: rawComment } = req.body ?? {};

    const rating = toFiniteNumber(rawRating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, message: 'Rating must be a whole number from 1 to 5.' });
    }
    let comment: string | null = null;
    if (rawComment !== undefined && rawComment !== null && rawComment !== '') {
      comment = cleanString(rawComment, 1000);
      if (!comment) {
        return res.status(400).json({ success: false, message: 'Comment must be up to 1000 characters.' });
      }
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
      update: { rating, comment },
      create: { userId, productId, rating, comment },
      include: { user: { select: { id: true, name: true, image: true } } },
    });

    return res.status(200).json({ success: true, data: { ...review, verifiedPurchase: true } });
  } catch (error: any) {
    return serverError(res, error);
  }
};
