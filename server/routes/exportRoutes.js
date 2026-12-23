import express from 'express';
const router = express.Router();
import { authenticate } from '../middlewares/authMiddleware.js';
import exportController from '../controllers/exportController.js';

// ─── Export Routes ────────────────────────────────────────────────────────────
router.use(authenticate);
router.post('/messages', exportController.startMessageExport);
router.get('/:jobId', exportController.getExportStatus);

export default router;
