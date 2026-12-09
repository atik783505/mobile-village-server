import { Router } from 'express';
import { createTradeIn, getMyTradeIns, getAllTradeIns, updateTradeInStatus } from '../controllers/tradein.controllers';
import { authMiddleware, adminMiddleware, optionalAuth } from '../middleware/auth.middleware';

const router = Router();

router.post('/', optionalAuth, createTradeIn);
router.get('/my',           authMiddleware,         getMyTradeIns);
router.get('/admin/all',    authMiddleware, adminMiddleware, optionalAuth, getAllTradeIns);
router.patch('/admin/:id',  authMiddleware, adminMiddleware, optionalAuth, updateTradeInStatus);

export default router;
