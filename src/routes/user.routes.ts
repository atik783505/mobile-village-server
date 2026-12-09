import { Router } from 'express';
import { getUsers, getMe, updateMe } from '../controllers/user.controllers';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

const router = Router();

// Own profile (login required)
router.get('/me', authMiddleware, getMe);
router.patch('/me', authMiddleware, updateMe);

// Admin only — সব user দেখা
router.get('/', authMiddleware, adminMiddleware, getUsers);

export default router;
