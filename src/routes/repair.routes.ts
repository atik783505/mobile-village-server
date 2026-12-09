import { Router } from 'express';
import { createRepairBooking, getMyRepairs, getAllRepairs, updateRepairStatus } from '../controllers/repair.controllers';
import { authMiddleware, adminMiddleware, customerMiddleware, optionalAuth, guestOrCustomerMiddleware } from '../middleware/auth.middleware';
import { repairRateLimit } from '../middleware/rate-limit.middleware';

const router = Router();

router.post('/', repairRateLimit, optionalAuth, guestOrCustomerMiddleware, createRepairBooking); // guest/customer, not admin
router.get('/my',           authMiddleware, customerMiddleware, getMyRepairs);                             // login
router.get('/admin/all',    authMiddleware, adminMiddleware, getAllRepairs);                   // admin
router.patch('/admin/:id',  authMiddleware, adminMiddleware, updateRepairStatus);             // admin

export default router;
