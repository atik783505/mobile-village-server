import { Router } from 'express';
import {
  getProducts, getFlashSaleProducts, getProductById, getCategories,
  createProduct, updateProduct, deleteProduct,
  getReviews, upsertReview,
} from '../controllers/product.controllers';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

const router = Router();

// Public
router.get('/flash-sale',   getFlashSaleProducts);
router.get('/categories',   getCategories);
router.get('/',             getProducts);
router.get('/:id',          getProductById);
router.get('/:id/reviews',  getReviews);

// Login required
router.post('/:id/reviews', authMiddleware, upsertReview);

// Admin only
router.post('/',    authMiddleware, adminMiddleware, createProduct);
router.patch('/:id', authMiddleware, adminMiddleware, updateProduct);
router.delete('/:id', authMiddleware, adminMiddleware, deleteProduct);

export default router;
