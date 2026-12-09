import { Router } from 'express';
import {
  getProducts, getFlashSaleProducts, getProductById, getCategories,
  createProduct, updateProduct, deleteProduct,
  getReviews, upsertReview,
} from '../controllers/product.controllers';
import { authMiddleware, adminMiddleware, customerMiddleware, optionalAuth } from '../middleware/auth.middleware';

const router = Router();

// Public
router.get('/flash-sale',   getFlashSaleProducts);
router.get('/categories',   getCategories);
// optionalAuth: admin + ?includeArchived=true sees archived products.
router.get('/',             optionalAuth, getProducts);
// optionalAuth: archived product is 404 for public/customer, visible to admin.
router.get('/:id',          optionalAuth, getProductById);
router.get('/:id/reviews',  getReviews);

// Login required
router.post('/:id/reviews', authMiddleware, customerMiddleware, upsertReview);

// Admin only
router.post('/',    authMiddleware, adminMiddleware, createProduct);
router.patch('/:id', authMiddleware, adminMiddleware, updateProduct);
router.delete('/:id', authMiddleware, adminMiddleware, deleteProduct);

export default router;
