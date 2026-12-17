const attemptService = require('../services/attemptService');

const ok = (res, code, data, msg = 'Success') => res.status(code).json({ success: true, message: msg, data, error: null });
const err = (res, e) => res.status(e.statusCode || e.status || 500).json({ success: false, data: null, error: { code: e.code || 'SERVER_ERROR', message: e.message } });

const startQuiz = async (req, res) => {
    try {
        const { attempt, quiz } = await attemptService.startQuiz(req.user.id, req.params.id);
        return ok(res, 201, { attempt, quiz }, 'Quiz started.');
    } catch (e) { return err(res, e); }
};

const saveAnswers = async (req, res) => {
    try {
        const { answers } = req.body;
        if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
            return res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Answers payload missing or invalid.' } });
        }
        const saved = await attemptService.saveAnswers(req.user.id, req.params.id, answers);
        return ok(res, 200, saved, 'Answers saved.');
    } catch (e) { return err(res, e); }
};

const submitQuiz = async (req, res) => {
    try {
        const { answers, autoSubmit } = req.body;
        if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
            return res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Answers payload missing or invalid.' } });
        }
        const result = await attemptService.submitQuiz(req.user.id, req.params.id, answers, { autoSubmit: Boolean(autoSubmit) });
        return ok(res, 200, result, result.expired ? 'Time expired. Your saved answers were scored.' : 'Quiz submitted successfully.');
    } catch (e) { return err(res, e); }
};

const getMyAttempts = async (req, res) => {
    try {
        const attempts = await attemptService.getMyAttempts(req.user.id);
        return ok(res, 200, { attempts });
    } catch (e) { return err(res, e); }
};

const getQuizAttemptsForFaculty = async (req, res) => {
    try {
        // Backward compatible: `attempts` as before, plus quiz info, roster and statistics.
        const report = await attemptService.getQuizReportForFaculty(req.user.id, req.params.quizId, req.user.role);
        return ok(res, 200, report);
    } catch (e) { return err(res, e); }
};

module.exports = {
    startQuiz, saveAnswers, submitQuiz, getMyAttempts, getQuizAttemptsForFaculty
};
