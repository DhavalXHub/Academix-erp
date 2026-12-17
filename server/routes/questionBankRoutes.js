const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const c = require('../controllers/questionBankController');

// Course question bank — faculty only; course ownership is checked in the service.
router.use(protect, authorize('faculty'));
router.get('/courses/:courseId', c.list);
router.post('/courses/:courseId/items', c.create);
router.post('/courses/:courseId/quizzes', c.createQuiz);
router.put('/items/:id', c.update);
router.patch('/items/:id/retire', c.retire);

module.exports = router;
