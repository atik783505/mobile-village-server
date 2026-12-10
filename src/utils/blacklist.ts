import { randomUUID } from 'crypto';
import prisma from '../config/prisma';

// Fake-number blacklist. Table is created lazily (CREATE TABLE IF NOT
// EXISTS) so deploying this code needs no manual prisma db push; the
// same model is declared in prisma/schema.prisma for future migrations.
let tableReady: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await prisma.$executeRawUnsafe(
        'CREATE TABLE IF NOT EXISTS "BlacklistedPhone" (' +
        '"id" TEXT PRIMARY KEY, "phone" TEXT UNIQUE NOT NULL, ' +
        '"reason" TEXT, "createdBy" TEXT, ' +
        '"createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW())',
      );
    })().catch((e) => { tableReady = null; throw e; });
  }
  return tableReady;
}

export const BLACKLIST_MESSAGE =
  'Dukkhitto, ei number theke order kora jacche na. Dokan-e call kore kotha bolun. ' +
  '(This number cannot place orders. Please call the shop.)';

export async function isBlacklisted(normalizedPhone: string): Promise<boolean> {
  try {
    await ensureTable();
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      'SELECT "id" FROM "BlacklistedPhone" WHERE "phone" = $1 LIMIT 1', normalizedPhone);
    return rows.length > 0;
  } catch (e) {
    // Fail open on infra error so real customers are never blocked by a
    // blacklist-table problem; log for the admin.
    console.error('[blacklist] check failed', e);
    return false;
  }
}

export async function addToBlacklist(phone: string, reason: string | null, createdBy: string | null) {
  await ensureTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    'INSERT INTO "BlacklistedPhone" ("id","phone","reason","createdBy") VALUES ($1,$2,$3,$4) ' +
    'ON CONFLICT ("phone") DO UPDATE SET "reason" = EXCLUDED."reason" RETURNING *',
    randomUUID(), phone, reason, createdBy);
  return rows[0];
}

export async function listBlacklist() {
  await ensureTable();
  return prisma.$queryRawUnsafe<any[]>(
    'SELECT "id","phone","reason","createdBy","createdAt" FROM "BlacklistedPhone" ORDER BY "createdAt" DESC');
}

export async function removeFromBlacklist(id: string): Promise<boolean> {
  await ensureTable();
  const n = await prisma.$executeRawUnsafe('DELETE FROM "BlacklistedPhone" WHERE "id" = $1', id);
  return n > 0;
}

// Auto-blacklist: 3+ cancelled orders from the same number.
export async function maybeAutoBlacklist(normalizedPhone: string): Promise<void> {
  try {
    const cancelled = await prisma.order.count({
      where: { phone: normalizedPhone, orderStatus: 'CANCELLED' },
    });
    if (cancelled >= 3) {
      await addToBlacklist(normalizedPhone, `Auto: ${cancelled} cancelled orders`, 'system');
    }
  } catch (e) { console.error('[blacklist] auto failed', e); }
}
