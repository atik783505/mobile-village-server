import prisma from '../config/prisma';

// Full order status history log. Table is created lazily (like
// BlacklistedPhone / OrderCancelLog) so no manual `prisma db push`
// is needed in production. Every status change records from -> to,
// who did it (admin / customer / system), when, and an optional note.
export type HistoryActor = 'admin' | 'customer' | 'system';
export interface OrderStatusHistoryEntry {
  id: string;
  orderId: string;
  fromStatus: string | null;
  toStatus: string;
  actor: string;
  actorId: string | null;
  reason: string | null;
  createdAt: Date | string;
}

let historyReady: Promise<void> | null = null;
export async function ensureOrderHistoryTable(client: any = prisma): Promise<void> {
  if (!historyReady) {
    historyReady = prisma.$executeRawUnsafe(
      'CREATE TABLE IF NOT EXISTS "OrderStatusHistory" (' +
      '"id" TEXT PRIMARY KEY, "orderId" TEXT NOT NULL, "fromStatus" TEXT, ' +
      '"toStatus" TEXT NOT NULL, "actor" TEXT NOT NULL, "actorId" TEXT, ' +
      '"reason" TEXT, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW())',
    ).then(async () => {
      await prisma.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "OrderStatusHistory_orderId_createdAt_idx" ' +
        'ON "OrderStatusHistory" ("orderId", "createdAt")',
      );
    }).then(() => undefined).catch((e) => { historyReady = null; throw e; });
  }
  await historyReady;
}

// Record one transition. Pass the transaction client when inside a
// transaction so history commits/rolls back with the status change.
// Best-effort outside transactions: a history failure must not break
// an order that already succeeded (logged server-side instead).
export async function recordOrderStatus(
  client: any,
  entry: { orderId: string; fromStatus: string | null; toStatus: string;
           actor: HistoryActor; actorId?: string | null; reason?: string | null },
): Promise<void> {
  const run = async () => {
    await ensureOrderHistoryTable();
    const { randomUUID } = await import('crypto');
    await client.$executeRawUnsafe(
      'INSERT INTO "OrderStatusHistory" ("id","orderId","fromStatus","toStatus","actor","actorId","reason") VALUES ($1,$2,$3,$4,$5,$6,$7)',
      randomUUID(), entry.orderId, entry.fromStatus, entry.toStatus,
      entry.actor, entry.actorId ?? null, entry.reason ?? null,
    );
  };
  if (client === prisma) {
    try { await run(); } catch (e) { console.error('[order] status history failed', e); }
  } else {
    await run();
  }
}

// Batch-read history for many orders (admin list / my orders).
// Orders created before history tracking get one honest synthesised
// entry from createdAt so timelines still show a real placed date.
export async function getOrderHistories(
  orders: { id: string; orderStatus: string; createdAt: Date; updatedAt: Date }[],
): Promise<Map<string, OrderStatusHistoryEntry[]>> {
  const map = new Map<string, OrderStatusHistoryEntry[]>();
  if (orders.length === 0) return map;
  try {
    await ensureOrderHistoryTable();
    const ids = orders.map((o) => o.id);
    const rows: OrderStatusHistoryEntry[] = await prisma.$queryRawUnsafe(
      'SELECT "id","orderId","fromStatus","toStatus","actor","actorId","reason","createdAt" ' +
      'FROM "OrderStatusHistory" WHERE "orderId" = ANY($1::text[]) ORDER BY "createdAt" ASC, "id" ASC',
      ids,
    );
    for (const row of rows) {
      const list = map.get(row.orderId) ?? [];
      list.push(row);
      map.set(row.orderId, list);
    }
  } catch (e) {
    console.error('[order] status history read failed', e);
  }
  for (const order of orders) {
    if (!map.has(order.id)) {
      map.set(order.id, [{
        id: `legacy-${order.id}`, orderId: order.id, fromStatus: null,
        toStatus: order.orderStatus === 'PREORDER' ? 'PREORDER' : 'PENDING',
        actor: 'system', actorId: null,
        reason: 'Order placed (history tracking shurur ager order)',
        createdAt: order.createdAt,
      }]);
    }
  }
  return map;
}

export async function getOrderHistory(order: {
  id: string; orderStatus: string; createdAt: Date; updatedAt: Date;
}): Promise<OrderStatusHistoryEntry[]> {
  return (await getOrderHistories([order])).get(order.id) ?? [];
}
