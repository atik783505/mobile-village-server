import { Router } from 'express';
import { validateCoupon, getCoupons, createCoupon, updateCoupon, deleteCoupon } from '../controllers/coupon.controllers';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.post('/validate', validateCoupon);                                      // public
router.get('/',          authMiddleware, adminMiddleware, getCoupons);         // admin
router.post('/',         authMiddleware, adminMiddleware, createCoupon);       // admin
router.patch('/:id',     authMiddleware, adminMiddleware, updateCoupon);       // admin
router.delete('/:id',    authMiddleware, adminMiddleware, deleteCoupon);       // admin

export default router;
