import { Router } from 'express';
import {
  createOrder, createGuestOrder, getUserOrders,
  getAllOrdersForAdmin, updateOrderStatus, getSalesReport,
} from '../controllers/ordercontroller';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.post('/create',              authMiddleware,                       createOrder);
router.post('/guest',                                                     createGuestOrder);
router.get('/my-orders',            authMiddleware,                       getUserOrders);
router.get('/admin/all',            authMiddleware, adminMiddleware,      getAllOrdersForAdmin);
router.patch('/admin/:orderId/status', authMiddleware, adminMiddleware,   updateOrderStatus);
router.get('/admin/reports',        authMiddleware, adminMiddleware,      getSalesReport);

export default router;
