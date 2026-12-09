import { Router } from 'express';
import { aiChat, aiAdminDescription, aiAdminReviewSummary, aiStatus } from '../controllers/ai.controllers';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';
import { rateLimit } from '../middleware/rate-limit.middleware';

const router = Router();

// Public shop assistant — 30 messages per 10 minutes per IP (daily cap in
// the controller). Admin AI is admin-only.
const aiChatRateLimit = rateLimit({
  max: 30,
  windowMs: 10 * 60 * 1000,
  message: 'Too many AI messages. Please wait a few minutes and try again.',
});

router.post('/chat', aiChatRateLimit, aiChat);
router.get('/status', aiStatus);
router.post('/admin/description', authMiddleware, adminMiddleware, aiAdminDescription);
router.post('/admin/review-summary', authMiddleware, adminMiddleware, aiAdminReviewSummary);

export default router;
