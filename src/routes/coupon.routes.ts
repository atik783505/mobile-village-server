import { Router } from 'express';
import { validateCoupon, getCoupons, createCoupon, updateCoupon, deleteCoupon, getPublicCouponBanner, getCouponBanners, createBanner, updateBanner, deleteBanner } from '../controllers/coupon.controllers';
import { authMiddleware, adminMiddleware, optionalAuth, guestOrCustomerMiddleware } from '../middleware/auth.middleware';
import { couponValidateRateLimit } from '../middleware/rate-limit.middleware';

const router = Router();

// Guest/customer checkout helper; blocked for a logged-in admin.
router.post('/validate', couponValidateRateLimit, optionalAuth, guestOrCustomerMiddleware, validateCoupon);
router.get('/banner',       getPublicCouponBanner);                                  // public home banner
router.get('/banner/admin', authMiddleware, adminMiddleware, getCouponBanners);      // admin
router.post('/banner',      authMiddleware, adminMiddleware, createBanner);          // admin
router.patch('/banner/:id', authMiddleware, adminMiddleware, updateBanner);          // admin
router.delete('/banner/:id',authMiddleware, adminMiddleware, deleteBanner);          // admin
router.get('/',          authMiddleware, adminMiddleware, getCoupons);         // admin
router.post('/',         authMiddleware, adminMiddleware, createCoupon);       // admin
router.patch('/:id',     authMiddleware, adminMiddleware, updateCoupon);       // admin
router.delete('/:id',    authMiddleware, adminMiddleware, deleteCoupon);       // admin

export default router;
