const express = require('express');
const multer = require('multer');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/opsMiddleware');
const ApiError = require('../utils/ApiError');
const c = require('../controllers/aiController');

// Optional direct PDF upload for the studio (memory only, PDF only).
const pdfUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Number(process.env.AI_MAX_PDF_MB || 20) * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        if (file.mimetype !== 'application/pdf') return cb(ApiError.badRequest('Only PDF files are accepted.'));
        cb(null, true);
    },
});

// AI calls are expensive: tighter per-client limit on top of the global limiter.
const aiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: Number(process.env.AI_RATE_LIMIT_PER_MINUTE || 20) });

router.use(protect);

router.get('/status', authorize('faculty', 'student', 'admin'), c.getStatus);
router.get('/courses/:courseId/materials', authorize('faculty', 'student'), c.listMaterials);
router.get('/courses/:courseId/materials/:materialId/topics', authorize('faculty'), aiLimiter, c.getMaterialTopics);

// AI Assessment Studio (faculty only; ownership enforced in the service layer)
router.get('/drafts', authorize('faculty'), c.listDrafts);
const singlePdf = (req, res, next) => pdfUpload.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError) return next(ApiError.badRequest(`Upload rejected: ${err.message}.`, 'UPLOAD_REJECTED'));
    return next(err);
});
router.post('/drafts', authorize('faculty'), aiLimiter, singlePdf, c.createDraft);
router.get('/drafts/:id', authorize('faculty'), c.getDraft);
router.get('/drafts/:id/export', authorize('faculty'), c.exportDraft);
router.put('/drafts/:id/questions', authorize('faculty'), c.updateQuestions);
router.post('/drafts/:id/questions/:questionId/regenerate', authorize('faculty'), aiLimiter, c.regenerateQuestion);
router.post('/drafts/:id/approve', authorize('faculty'), c.approveDraft);
router.delete('/drafts/:id', authorize('faculty'), c.discardDraft);
router.post('/drafts/:id/cancel', authorize('faculty'), c.cancelDraft);

// AI Academic Tutor (behind AI_TUTOR_ENABLED)
router.post('/tutor/ask', authorize('student', 'faculty'), aiLimiter, c.askTutor);
router.post('/tutor/explain', authorize('student'), aiLimiter, c.explainQuestion);

module.exports = router;
