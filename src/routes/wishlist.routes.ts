import { Router } from 'express';
import { getWishlist, addToWishlist, removeFromWishlist, toggleRestockNotify } from '../controllers/wishlist.controllers';
import { authMiddleware, customerMiddleware } from '../middleware/auth.middleware';

const router = Router();

// Customer-only: admin accounts cannot use a wishlist.
router.use(authMiddleware, customerMiddleware);
router.get('/',                          getWishlist);
router.post('/',                         addToWishlist);
router.patch('/:productId/notify',       toggleRestockNotify);
router.delete('/:productId',             removeFromWishlist);

export default router;
