import dotenv from 'dotenv';
dotenv.config();

import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';
import prisma from './config/prisma';
import userRoutes    from './routes/user.routes';
import productRoutes from './routes/product.routes';
import cartRoutes    from './routes/cart.routes';
import orderRoutes   from './routes/order.routes';
import couponRoutes  from './routes/coupon.routes';
import wishlistRoutes from './routes/wishlist.routes';
import repairRoutes  from './routes/repair.routes';
import tradeinRoutes from './routes/tradein.routes';
import aiRoutes      from './routes/ai.routes';
import blacklistRoutes from './routes/blacklist.routes';
import { getCategories } from './controllers/product.controllers';

const app: Application = express();
const PORT = process.env.PORT || 5000;

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  process.env.CLIENT_URL,
].filter(Boolean) as string[];

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  allowedHeaders: ['Content-Type', 'x-user-id', 'x-session-token'],
}));

app.use(express.json({ limit: '100kb' }));

app.get('/', (_req: Request, res: Response) => {
  res.json({ message: 'Mobile Village Server v1.7 running!' });
});

app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.status(200).json({ ok: true, db: 'connected' });
  } catch {
    return res.status(503).json({ ok: false, db: 'disconnected' });
  }
});

app.use('/api/users',     userRoutes);
app.use('/api/products',  productRoutes);
app.get('/api/categories', getCategories);
app.use('/api/cart',      cartRoutes);
app.use('/api/orders',    orderRoutes);
app.use('/api/coupons',   couponRoutes);
app.use('/api/wishlist',  wishlistRoutes);
app.use('/api/repairs',   repairRoutes);
app.use('/api/trade-ins', tradeinRoutes);
app.use('/api/ai',        aiRoutes);
app.use('/api/blacklist', blacklistRoutes);

// Friendly JSON for unknown routes and body-parse errors — never raw
// Express/Prisma error text or HTML.
app.use((_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: 'Route not found.' });
});
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[api error]', err?.message ?? err);
  const status =
    err?.type === 'entity.too.large' || err?.status === 413 ? 413 :
    err?.type === 'entity.parse.failed' || err?.status === 400 ? 400 : 500;
  res.status(status).json({
    success: false,
    message:
      status === 413 ? 'Request is too large. Please reduce the size and try again.' :
      status === 400 ? 'Invalid request data. Please check and try again.' :
      'Something went wrong. Please try again.',
  });
});

app.listen(PORT, async () => {
  try {
    await prisma.$connect();
    console.log('Database connected via Prisma!');
    console.log(`Server running on port ${PORT}`);
  } catch (error) {
    console.error('Database connection failed:', error);
    process.exit(1);
  }
});
