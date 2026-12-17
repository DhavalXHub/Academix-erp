const express = require('express');
const { protect, authorize } = require('../middleware/authMiddleware');
const asyncHandler = require('../utils/asyncHandler');
const ApiResponse = require('../utils/ApiResponse');
const insights = require('../services/topicInsightsService');

const router = express.Router();
router.use(protect);

// Student: own topic scores only (identity comes from the JWT, never from the request).
router.get('/me/topics', authorize('student'), asyncHandler(async (req, res) =>
    ApiResponse.success(res, 200, await insights.getMyTopics(req.user.id, req.query.courseId))));

// Faculty: class topic view for a course they own.
router.get('/courses/:courseId/topics', authorize('faculty'), asyncHandler(async (req, res) =>
    ApiResponse.success(res, 200, await insights.getClassTopics(req.user.id, req.params.courseId))));

module.exports = router;
