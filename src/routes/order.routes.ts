import { Router } from 'express';
import {
  createOrder, createGuestOrder, getUserOrders,
  getAllOrdersForAdmin, updateOrderStatus, getSalesReport, cancelMyOrder, trackGuestOrder,
  getMyOrderHistory, getAdminOrderHistory,
} from '../controllers/ordercontroller';
import { authMiddleware, adminMiddleware, customerMiddleware, optionalAuth, guestOrCustomerMiddleware } from '../middleware/auth.middleware';
import { guestOrderRateLimit, guestTrackRateLimit } from '../middleware/rate-limit.middleware';

const router = Router();

router.post('/create',              authMiddleware, customerMiddleware,   createOrder);
// Guest checkout; a logged-in admin presenting a token is still blocked.
router.post('/guest',               guestOrderRateLimit, optionalAuth, guestOrCustomerMiddleware, createGuestOrder);
router.post('/track',               guestTrackRateLimit, trackGuestOrder);
router.get('/my-orders',            authMiddleware, customerMiddleware,   getUserOrders);
router.patch('/:orderId/cancel',    authMiddleware, customerMiddleware,   cancelMyOrder);
router.get('/:orderId/history',     authMiddleware, customerMiddleware,   getMyOrderHistory);
router.get('/admin/all',            authMiddleware, adminMiddleware,      getAllOrdersForAdmin);
router.patch('/admin/:orderId/status', authMiddleware, adminMiddleware,   updateOrderStatus);
router.get('/admin/reports',        authMiddleware, adminMiddleware,      getSalesReport);
router.get('/admin/:orderId/history', authMiddleware, adminMiddleware,    getAdminOrderHistory);

export default router;
