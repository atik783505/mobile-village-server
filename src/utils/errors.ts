import { Response } from 'express';

// Never leak raw Prisma/DB error text to clients: log the real error
// server-side and return a friendly message. Known Prisma codes map to
// sensible statuses; everything else is a generic 500.
export function serverError(res: Response, error: any, friendly = 'Something went wrong. Please try again.') {
  console.error('[api error]', error?.code ?? '', error?.message ?? error);
  if (error?.code === 'P2025') {
    return res.status(404).json({ success: false, message: 'The requested item was not found.' });
  }
  if (error?.code === 'P2003') {
    return res.status(409).json({
      success: false,
      message: 'This item is linked to existing orders or records, so it cannot be changed that way right now.',
    });
  }
  if (error?.code === 'P2002') {
    return res.status(409).json({ success: false, message: 'This already exists. Please use a different value.' });
  }
  return res.status(500).json({ success: false, message: friendly });
}

// Public GET responses may be edge-cached only when the request carries no
// auth headers — an admin (includeArchived) response must never be served
// from a shared cache to the public.
export function setPublicCache(req: { headers: Record<string, any> }, res: Response) {
  if (req.headers['x-session-token'] || req.headers['x-user-id']) {
    res.setHeader('Cache-Control', 'private, no-store');
  } else {
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  }
}

// FormData / query strings send "false" as a string; Boolean('false') is true.
export function parseBool(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}
