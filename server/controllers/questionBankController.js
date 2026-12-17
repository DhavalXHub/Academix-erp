const bank = require('../services/questionBankService');
const asyncHandler = require('../utils/asyncHandler');
const ApiResponse = require('../utils/ApiResponse');

const list = asyncHandler(async (req, res) =>
    ApiResponse.success(res, 200, await bank.listItems(req.user.id, req.params.courseId, req.query)));

const create = asyncHandler(async (req, res) =>
    ApiResponse.success(res, 201, { item: await bank.createItem(req.user.id, req.params.courseId, req.body) }, 'Question added to the bank.'));

const update = asyncHandler(async (req, res) =>
    ApiResponse.success(res, 200, { item: await bank.updateItem(req.user.id, req.params.id, req.body) }, 'Question saved.'));

const retire = asyncHandler(async (req, res) =>
    ApiResponse.success(res, 200, { item: await bank.setRetired(req.user.id, req.params.id, req.body?.retired !== false) }));

const createQuiz = asyncHandler(async (req, res) =>
    ApiResponse.success(res, 201, { quiz: await bank.createQuizFromBank(req.user.id, req.params.courseId, req.body) }, 'Quiz created.'));

module.exports = { list, create, update, retire, createQuiz };
