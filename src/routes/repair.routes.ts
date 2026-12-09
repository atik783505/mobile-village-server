import { Router } from 'express';
import { createRepairBooking, getMyRepairs, getAllRepairs, updateRepairStatus } from '../controllers/repair.controllers';
import { authMiddleware, adminMiddleware, optionalAuth } from '../middleware/auth.middleware';

const router = Router();

router.post('/', optionalAuth, createRepairBooking);                       // public (optional login)
router.get('/my',           authMiddleware,         getMyRepairs);                             // login
router.get('/admin/all',    authMiddleware, adminMiddleware, optionalAuth, getAllRepairs);                   // admin
router.patch('/admin/:id',  authMiddleware, adminMiddleware, optionalAuth, updateRepairStatus);             // admin

export default router;
