import { exportQueue } from '../queues/exportQueue.js';
import { errorResponse, successResponse } from '../utils/response.js';

class ExportController {

    // ─── Start a message export (the worker does the actual work) ─────────────
    startMessageExport = async (req, res) => {
        try {
            const job = await exportQueue.add('export-messages', { userId: req.user.id }, {
                attempts: 3,
                backoff: { type: 'exponential', delay: 5000 },
                removeOnComplete: { age: 24 * 3600 },
                removeOnFail: { age: 7 * 24 * 3600 },
            });

            return successResponse(res, 'Export started', { jobId: job.id }, 202);
        } catch (error) {
            console.error('Export queue error:', error);
            return errorResponse(res, 'Export service is unavailable, try again later', 503);
        }
    };

    // ─── Export status ────────────────────────────────────────────────────────
    getExportStatus = async (req, res) => {
        try {
            const job = await exportQueue.getJob(req.params.jobId);

            // Same answer for "missing" and "not yours", so job ids can't be probed.
            if (!job || job.data.userId !== req.user.id) {
                return errorResponse(res, 'Export not found', 404);
            }

            const state = await job.getState();
            return successResponse(res, 'Export status', {
                state,
                result: state === 'completed' ? job.returnvalue : null,
                error: state === 'failed' ? job.failedReason : null,
            });
        } catch (error) {
            console.error('Export status error:', error);
            return errorResponse(res, 'Export service is unavailable, try again later', 503);
        }
    };
}

export default new ExportController();
