const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const asyncHandler = require('../utils/asyncHandler');
const reminders = require('../services/reminderService');

const ok = (res, data, message = 'Success') => res.status(200).json({ success: true, message, data, error: null });

router.use(protect, authorize('student'));

// Summary of reminders for all of the student's upcoming tasks
router.get('/my', asyncHandler(async (req, res) => ok(res, await reminders.getMySummary(req.user.id))));

// One task: read, set a personal schedule, or go back to the defaults
router.get('/assignments/:assignmentId', asyncHandler(async (req, res) =>
    ok(res, await reminders.getSettings(req.user.id, req.params.assignmentId))));
router.put('/assignments/:assignmentId', asyncHandler(async (req, res) =>
    ok(res, await reminders.setSettings(req.user.id, req.params.assignmentId, req.body), 'Reminders saved.')));
router.delete('/assignments/:assignmentId', asyncHandler(async (req, res) =>
    ok(res, await reminders.resetSettings(req.user.id, req.params.assignmentId), 'Default reminders restored.')));

module.exports = router;
