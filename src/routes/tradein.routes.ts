import { Router } from 'express';
import { createTradeIn, getMyTradeIns, getAllTradeIns, updateTradeInStatus } from '../controllers/tradein.controllers';
import { authMiddleware, adminMiddleware, customerMiddleware, optionalAuth, guestOrCustomerMiddleware } from '../middleware/auth.middleware';
import { tradeInRateLimit } from '../middleware/rate-limit.middleware';

const router = Router();

router.post('/', tradeInRateLimit, optionalAuth, guestOrCustomerMiddleware, createTradeIn); // guest/customer, not admin
router.get('/my',           authMiddleware, customerMiddleware, getMyTradeIns);
router.get('/admin/all',    authMiddleware, adminMiddleware, getAllTradeIns);
router.patch('/admin/:id',  authMiddleware, adminMiddleware, updateTradeInStatus);

export default router;
