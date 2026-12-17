const ai = require('../services/ai/aiAssessmentService');
const asyncHandler = require('../utils/asyncHandler');
const ApiResponse = require('../utils/ApiResponse');

const getStatus = asyncHandler(async (req, res) => ApiResponse.success(res, 200, await ai.getStatus()));

const listMaterials = asyncHandler(async (req, res) => {
    const materials = await ai.listPdfMaterials(req.user, req.params.courseId);
    return ApiResponse.success(res, 200, { materials });
});

const getMaterialTopics = asyncHandler(async (req, res) => {
    const data = await ai.getMaterialTopics(req.user.id, req.params.courseId, req.params.materialId);
    return ApiResponse.success(res, 200, data);
});

const createDraft = asyncHandler(async (req, res) => {
    const draft = await ai.createDraft(req.user.id, req.body, req.file);
    return ApiResponse.success(res, 202, { draft }, 'Generation started.');
});

const listDrafts = asyncHandler(async (req, res) => {
    const drafts = await ai.listDrafts(req.user.id, req.query.courseId);
    return ApiResponse.success(res, 200, { drafts });
});

const getDraft = asyncHandler(async (req, res) => {
    const draft = await ai.getDraft(req.user.id, req.params.id);
    return ApiResponse.success(res, 200, { draft });
});

const updateQuestions = asyncHandler(async (req, res) => {
    const draft = await ai.updateQuestions(req.user.id, req.params.id, req.body.questions);
    return ApiResponse.success(res, 200, { draft }, 'Draft saved.');
});

const regenerateQuestion = asyncHandler(async (req, res) => {
    const draft = await ai.regenerateQuestion(req.user.id, req.params.id, req.params.questionId);
    return ApiResponse.success(res, 200, { draft }, 'Question regenerated.');
});

const approveDraft = asyncHandler(async (req, res) => {
    const result = await ai.approveDraft(req.user.id, req.params.id, req.body);
    const message = result.quiz?.isActive
        ? 'Approved and published to enrolled students.'
        : 'Approved and saved as an unpublished quiz.';
    return ApiResponse.success(res, 201, result, message);
});

const cancelDraft = asyncHandler(async (req, res) => {
    const draft = await ai.cancelDraft(req.user.id, req.params.id);
    return ApiResponse.success(res, 200, { draft }, 'Generation stopped.');
});

const discardDraft = asyncHandler(async (req, res) => {
    await ai.discardDraft(req.user.id, req.params.id);
    return ApiResponse.success(res, 200, null, 'Draft discarded.');
});

const askTutor = asyncHandler(async (req, res) => {
    const answer = await ai.askTutor(req.user, req.body);
    return ApiResponse.success(res, 200, answer);
});

const explainQuestion = asyncHandler(async (req, res) => {
    const answer = await ai.explainQuestion(req.user, req.body);
    return ApiResponse.success(res, 200, answer);
});

const exportDraft = asyncHandler(async (req, res) => {
    const format = String(req.query.format || '').toLowerCase();
    const includeAnswers = !['0', 'false', 'no'].includes(String(req.query.answers ?? '1').toLowerCase());
    const file = await ai.exportDraft(req.user.id, req.params.id, format, includeAnswers);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Content-Length', file.buffer.length);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(file.buffer);
});

module.exports = {
    explainQuestion, exportDraft,
    getStatus, listMaterials, getMaterialTopics, createDraft, listDrafts, getDraft,
    updateQuestions, regenerateQuestion, approveDraft, discardDraft, cancelDraft, askTutor,
};
