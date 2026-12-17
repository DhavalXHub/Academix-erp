const test = require('node:test');
const assert = require('node:assert/strict');
const { _test } = require('../server/services/attemptService');
const bank = require('../server/services/questionBankService');

const { buildShuffle, buildStudentQuiz, POSITIONAL_OPTION } = _test;

const makeQuiz = (over = {}) => ({
    _id: 'quiz1',
    title: 'T',
    questions: [
        { _id: 'q1', questionId: 'a', text: 'Q1', options: ['w', 'x', 'y', 'z'], correctOptionIndex: 2 },
        { _id: 'q2', questionId: 'b', text: 'Q2', options: ['p', 'q', 'r', 'All of the above'], correctOptionIndex: 3 },
        { _id: 'q3', questionId: 'c', text: 'Q3', options: ['m', 'n'], correctOptionIndex: 0 },
    ],
    ...over,
});

test('every question appears exactly once in the shuffled order', () => {
    for (let i = 0; i < 50; i += 1) {
        const { questionOrder } = buildShuffle(makeQuiz());
        assert.deepEqual([...questionOrder].sort(), ['q1', 'q2', 'q3']);
    }
});

test('positional options ("All of the above") are never shuffled', () => {
    assert.ok(POSITIONAL_OPTION.test('All of the above'));
    assert.ok(POSITIONAL_OPTION.test('Both A and B'));
    assert.ok(POSITIONAL_OPTION.test('None of these'));
    assert.ok(!POSITIONAL_OPTION.test('A binary search tree'));
    for (let i = 0; i < 20; i += 1) {
        assert.equal(buildShuffle(makeQuiz()).optionOrders.q2, undefined);
    }
});

test('student view hides the key and the shown option maps back to the right original', () => {
    const quiz = makeQuiz();
    for (let i = 0; i < 50; i += 1) {
        const attempt = buildShuffle(quiz);
        const view = buildStudentQuiz(quiz, attempt);
        assert.equal(view.questions.length, 3);
        for (const shown of view.questions) {
            assert.equal(shown.correctOptionIndex, undefined);
            const orig = quiz.questions.find((q) => q._id === shown._id);
            // The student clicks the option whose TEXT is the correct one...
            const clicked = shown.options.indexOf(orig.options[orig.correctOptionIndex]);
            const p = attempt.optionOrders[shown._id];
            // ...and the server's mapping turns that click back into the original correct index.
            assert.equal(p ? p[clicked] : clicked, orig.correctOptionIndex);
        }
    }
});

test('shuffle can be turned off per quiz', () => {
    const quiz = makeQuiz({ shuffleQuestions: false, shuffleOptions: false });
    const s = buildShuffle(quiz);
    assert.deepEqual(s.questionOrder, ['q1', 'q2', 'q3']);
    assert.deepEqual(s.optionOrders, {});
});

test('older attempts without a stored order see the quiz unchanged', () => {
    const quiz = makeQuiz();
    const view = buildStudentQuiz(quiz, {});
    assert.deepEqual(view.questions.map((q) => q._id), ['q1', 'q2', 'q3']);
    assert.deepEqual(view.questions[0].options, ['w', 'x', 'y', 'z']);
});

test('bank de-duplicates by normalised text', () => {
    const { textKey } = bank._test;
    assert.equal(textKey('What is Phishing?'), textKey('  what is phishing '));
    assert.notEqual(textKey('What is phishing?'), textKey('What is vishing?'));
});

test('topicStats: per-topic % from submitted answers, untagged left out', () => {
    const { topicStats } = require('../server/services/topicInsightsService')._test;
    const qs = [
        { _id: 'a', topic: 'Phishing', correctOptionIndex: 0 },
        { _id: 'b', topic: 'phishing ', correctOptionIndex: 1 },
        { _id: 'c', topic: 'Law', correctOptionIndex: 2 },
        { _id: 'd', topic: '', correctOptionIndex: 0 },
    ];
    const r = topicStats([{ quiz: { questions: qs }, answers: { a: 0, b: 0, c: 1 } }]);
    assert.equal(r.untagged, 1);
    assert.deepEqual(r.topics.map((t) => [t.topic, t.correct, t.total, t.percent, t.weak]),
        [['Law', 0, 1, 0, true], ['Phishing', 1, 2, 50, false]]);
});
