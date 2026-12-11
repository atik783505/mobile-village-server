import prisma from '../config/prisma';

// Featured coupon banner shown on the home page. Table is created
// lazily (like BlacklistedPhone / OrderStatusHistory) so no manual
// `prisma db push` is needed in production.
export interface CouponBannerRow {
  id: string;
  couponCode: string;
  text: string;
  expiresAt: Date | string | null;
  isActive: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

let bannerReady: Promise<void> | null = null;
export async function ensureCouponBannerTable(): Promise<void> {
  if (!bannerReady) {
    bannerReady = prisma.$executeRawUnsafe(
      'CREATE TABLE IF NOT EXISTS "CouponBanner" (' +
      '"id" TEXT PRIMARY KEY, "couponCode" TEXT NOT NULL, "text" TEXT NOT NULL, ' +
      '"expiresAt" TIMESTAMPTZ, "isActive" BOOLEAN NOT NULL DEFAULT TRUE, ' +
      '"createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), ' +
      '"updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW())',
    ).then(() => undefined).catch((e) => { bannerReady = null; throw e; });
  }
  await bannerReady;
}

const COLS = '"id","couponCode","text","expiresAt","isActive","createdAt","updatedAt"';

export async function listCouponBanners(): Promise<CouponBannerRow[]> {
  await ensureCouponBannerTable();
  return prisma.$queryRawUnsafe(
    `SELECT ${COLS} FROM "CouponBanner" ORDER BY "createdAt" DESC`,
  );
}

export async function createCouponBanner(data: {
  couponCode: string; text: string; expiresAt: Date | null; isActive: boolean;
}): Promise<CouponBannerRow> {
  await ensureCouponBannerTable();
  const { randomUUID } = await import('crypto');
  const rows: CouponBannerRow[] = await prisma.$queryRawUnsafe(
    `INSERT INTO "CouponBanner" ("id","couponCode","text","expiresAt","isActive") ` +
    `VALUES ($1,$2,$3,$4,$5) RETURNING ${COLS}`,
    randomUUID(), data.couponCode, data.text, data.expiresAt, data.isActive,
  );
  return rows[0];
}

export async function updateCouponBanner(
  id: string,
  data: Partial<{ couponCode: string; text: string; expiresAt: Date | null; isActive: boolean }>,
): Promise<CouponBannerRow | null> {
  await ensureCouponBannerTable();
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  for (const key of ['couponCode', 'text', 'expiresAt', 'isActive'] as const) {
    if (data[key] !== undefined) {
      sets.push(`"${key}" = $${i++}`);
      values.push(data[key]);
    }
  }
  if (sets.length === 0) return null;
  sets.push('"updatedAt" = NOW()');
  values.push(id);
  const rows: CouponBannerRow[] = await prisma.$queryRawUnsafe(
    `UPDATE "CouponBanner" SET ${sets.join(', ')} WHERE "id" = $${i} RETURNING ${COLS}`,
    ...values,
  );
  return rows[0] ?? null;
}

export async function deleteCouponBanner(id: string): Promise<boolean> {
  await ensureCouponBannerTable();
  const count = await prisma.$executeRawUnsafe(
    'DELETE FROM "CouponBanner" WHERE "id" = $1', id,
  );
  return count > 0;
}
