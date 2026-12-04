import { Router } from 'express';
import { createRepairBooking, getMyRepairs, getAllRepairs, updateRepairStatus } from '../controllers/repair.controllers';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.post('/',                                    createRepairBooking);                       // public (optional login)
router.get('/my',           authMiddleware,         getMyRepairs);                             // login
router.get('/admin/all',    authMiddleware, adminMiddleware, getAllRepairs);                   // admin
router.patch('/admin/:id',  authMiddleware, adminMiddleware, updateRepairStatus);             // admin

export default router;
