import { Router } from 'express';
import { createTradeIn, getMyTradeIns, getAllTradeIns, updateTradeInStatus } from '../controllers/tradein.controllers';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.post('/',                                    createTradeIn);
router.get('/my',           authMiddleware,         getMyTradeIns);
router.get('/admin/all',    authMiddleware, adminMiddleware, getAllTradeIns);
router.patch('/admin/:id',  authMiddleware, adminMiddleware, updateTradeInStatus);

export default router;
