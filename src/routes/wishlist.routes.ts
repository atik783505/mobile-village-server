import { Router } from 'express';
import { getWishlist, addToWishlist, removeFromWishlist, toggleRestockNotify } from '../controllers/wishlist.controllers';
import { authMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.use(authMiddleware);
router.get('/',                          getWishlist);
router.post('/',                         addToWishlist);
router.patch('/:productId/notify',       toggleRestockNotify);
router.delete('/:productId',             removeFromWishlist);

export default router;
