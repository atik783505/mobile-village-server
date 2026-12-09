import { Router } from 'express';
import { validateCoupon, getCoupons, createCoupon, updateCoupon, deleteCoupon } from '../controllers/coupon.controllers';
import { authMiddleware, adminMiddleware, optionalAuth, guestOrCustomerMiddleware } from '../middleware/auth.middleware';
import { couponValidateRateLimit } from '../middleware/rate-limit.middleware';

const router = Router();

// Guest/customer checkout helper; blocked for a logged-in admin.
router.post('/validate', couponValidateRateLimit, optionalAuth, guestOrCustomerMiddleware, validateCoupon);
router.get('/',          authMiddleware, adminMiddleware, getCoupons);         // admin
router.post('/',         authMiddleware, adminMiddleware, createCoupon);       // admin
router.patch('/:id',     authMiddleware, adminMiddleware, updateCoupon);       // admin
router.delete('/:id',    authMiddleware, adminMiddleware, deleteCoupon);       // admin

export default router;
