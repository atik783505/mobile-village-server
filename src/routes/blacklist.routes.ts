import { Router } from 'express';
import { getBlacklist, createBlacklistEntry, deleteBlacklistEntry } from '../controllers/blacklist.controllers';
import { authMiddleware, adminMiddleware } from '../middleware/auth.middleware';

const router = Router();
router.get('/', authMiddleware, adminMiddleware, getBlacklist);
router.post('/', authMiddleware, adminMiddleware, createBlacklistEntry);
router.delete('/:id', authMiddleware, adminMiddleware, deleteBlacklistEntry);
export default router;
