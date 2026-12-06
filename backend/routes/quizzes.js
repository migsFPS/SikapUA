/**
 * EduShare Teacher-Created Quiz Routes
 *
 * Teacher (role: teacher)
 *   POST   /api/quizzes                 create a quiz (answer key stored server-side) -> share link
 *   GET    /api/quizzes/mine            list the teacher's own quizzes
 *   GET    /api/quizzes/:id             open one of the teacher's own quizzes (includes answer key)
 *   GET    /api/quizzes/:id/results     student scores for one of the teacher's own quizzes
 *   DELETE /api/quizzes/:id             delete one of the teacher's own quizzes
 *
 * Student (role: student) - reached through the shareable link token
 *   GET    /api/quizzes/shared/:token            quiz details (never the answers)
 *   POST   /api/quizzes/shared/:token/start      start or resume an attempt
 *   PUT    /api/quizzes/attempts/:id/answers     autosave answers
 *   POST   /api/quizzes/attempts/:id/violation   record an exam-mode violation (auto-submits at the limit)
 *   POST   /api/quizzes/attempts/:id/submit      submit and receive the score
 *
 * Correct answers never leave the server until an attempt has been submitted.
 */

const express = require('express');
const crypto = require('crypto');
const { getDatabase, withTransaction } = require('../database/db');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

const MAX_TITLE = 120;
const MAX_QUESTION = 1000;
const MAX_CHOICE = 500;
const MAX_QUESTIONS = 100;
const MAX_TIME_LIMIT = 300; // minutes
const MAX_VIOLATIONS_CAP = 20;
const GRACE_MS = 45 * 1000; // network / clock allowance when judging a late submission
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const SUBMIT_REASONS = ['manual', 'timeout'];

/* ------------------------------ helpers ------------------------------ */

function newShareToken() {
  return crypto.randomBytes(24).toString('base64url'); // 32 URL-safe chars
}

function sharePath(token) {
  return '/shared-quiz.html?code=' + encodeURIComponent(token);
}

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
}

function norm(value) {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function intInRange(value, min, max) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function parseId(value) {
  return /^\d{1,12}$/.test(String(value)) ? Number(value) : null;
}

function safeJson(text, fallback) {
  try { return JSON.parse(text); } catch (e) { return fallback; }
}

/**
 * Validates a create-quiz request body. Returns { error } or the cleaned quiz.
 */
function validateQuiz(body) {
  body = body || {};
  const title = cleanText(body.title);
  if (!title) return { error: 'Please enter a quiz title.' };
  if (title.length > MAX_TITLE) return { error: `Quiz title must be ${MAX_TITLE} characters or fewer.` };

  const topic = cleanText(body.topic);
  if (!topic) return { error: 'Please enter a subject or topic.' };
  if (topic.length > MAX_TITLE) return { error: `Subject or topic must be ${MAX_TITLE} characters or fewer.` };

  const timeLimit = intInRange(body.timeLimit, 1, MAX_TIME_LIMIT);
  if (timeLimit === null) return { error: `Time limit must be a whole number of minutes from 1 to ${MAX_TIME_LIMIT}.` };

  const passingScore = intInRange(body.passingScore, 1, 100);
  if (passingScore === null) return { error: 'Passing score must be a whole number from 1 to 100.' };

  const maxViolations = intInRange(body.maxViolations, 1, MAX_VIOLATIONS_CAP);
  if (maxViolations === null) return { error: `Maximum violations must be a whole number from 1 to ${MAX_VIOLATIONS_CAP}.` };

  if (!Array.isArray(body.questions) || body.questions.length === 0) {
    return { error: 'Add at least one question.' };
  }
  if (body.questions.length > MAX_QUESTIONS) {
    return { error: `A quiz can have at most ${MAX_QUESTIONS} questions.` };
  }

  const questions = [];
  for (let i = 0; i < body.questions.length; i++) {
    const raw = body.questions[i] || {};
    const label = `Question ${i + 1}`;
    const question = cleanText(raw.question);
    const correct = cleanText(raw.correctAnswer);
    const wrong = [cleanText(raw.wrong1), cleanText(raw.wrong2), cleanText(raw.wrong3)];

    if (!question || !correct || wrong.some((w) => !w)) {
      return { error: `${label}: the question, the correct answer and all three wrong choices are required.` };
    }
    if (question.length > MAX_QUESTION) {
      return { error: `${label}: the question must be ${MAX_QUESTION} characters or fewer.` };
    }
    if ([correct, ...wrong].some((c) => c.length > MAX_CHOICE)) {
      return { error: `${label}: each answer choice must be ${MAX_CHOICE} characters or fewer.` };
    }
    const seen = new Set([norm(correct)]);
    for (const w of wrong) {
      if (seen.has(norm(w))) {
        return { error: `${label}: all four choices must be different, and wrong choices cannot match the correct answer.` };
      }
      seen.add(norm(w));
    }
    questions.push({ question, correct, wrong });
  }

  let perAttempt = null;
  if (body.questionCount !== undefined && body.questionCount !== null && body.questionCount !== '') {
    perAttempt = intInRange(body.questionCount, 1, questions.length);
    if (perAttempt === null) {
      return { error: `Number of questions must be between 1 and ${questions.length} (the questions you wrote).` };
    }
    if (perAttempt === questions.length) perAttempt = null; // every student gets all of them
  }

  return {
    title,
    topic,
    timeLimit,
    passingScore,
    maxViolations,
    allowRetake: body.allowRetake === true,
    perAttempt,
    questions
  };
}

function quizSummary(row) {
  return {
    id: Number(row.id),
    title: row.title,
    topic: row.topic,
    questionCount: Number(row.question_count),
    questionsPerAttempt: row.questions_per_attempt === null || row.questions_per_attempt === undefined
      ? null : Number(row.questions_per_attempt),
    timeLimit: Number(row.time_limit_minutes),
    passingScore: Number(row.passing_score),
    maxViolations: Number(row.max_violations),
    allowRetake: Number(row.allow_retake) === 1,
    completedCount: Number(row.completed_count || 0),
    shareToken: row.share_token,
    sharePath: sharePath(row.share_token),
    createdAt: Number(row.created_at)
  };
}

const SUMMARY_SQL = `
  SELECT q.id, q.share_token, q.title, q.topic, q.time_limit_minutes, q.passing_score,
         q.max_violations, q.allow_retake, q.questions_per_attempt, q.created_at,
         (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
         (SELECT COUNT(DISTINCT a.student_id) FROM quiz_attempts a
            WHERE a.quiz_id = q.id AND a.submitted_at IS NOT NULL) AS completed_count
  FROM quizzes q
`;

/* ---------------------- grading / attempt helpers ---------------------- */

function deadlineOf(quiz, attempt) {
  return Number(attempt.started_at) + Number(quiz.time_limit_minutes) * 60 * 1000;
}

/** Keeps only answers that are one of the choices actually shown for that question. */
function sanitizeAnswers(presentation, answers) {
  const clean = {};
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return clean;
  for (const item of presentation) {
    const picked = answers[item.id];
    if (typeof picked === 'string' && item.choices.includes(picked)) clean[item.id] = picked;
  }
  return clean;
}

async function loadQuestions(db, quizId) {
  const rows = await db.prepare(
    'SELECT id, position, question, correct_answer, wrong_1, wrong_2, wrong_3 FROM quiz_questions WHERE quiz_id = ? ORDER BY position ASC'
  ).all(quizId);
  const byId = new Map();
  rows.forEach((r) => byId.set(Number(r.id), r));
  return { rows, byId };
}

/** Builds the score + review for a submitted attempt. Safe to send to the student who owns it. */
function buildResult(quiz, attempt, questionsById) {
  const presentation = safeJson(attempt.presentation_json, []);
  const answers = safeJson(attempt.answers_json, {});
  const review = presentation.map((item, i) => {
    const q = questionsById.get(Number(item.id));
    const correctAnswer = q ? q.correct_answer : '';
    const yourAnswer = typeof answers[item.id] === 'string' ? answers[item.id] : null;
    return {
      number: i + 1,
      question: q ? q.question : '(question removed)',
      choices: item.choices,
      yourAnswer,
      correctAnswer,
      correct: yourAnswer !== null && yourAnswer === correctAnswer
    };
  });
  return {
    title: quiz.title,
    topic: quiz.topic,
    score: Number(attempt.score),
    total: Number(attempt.total),
    percent: Number(attempt.percent),
    passed: Number(attempt.passed) === 1,
    passingScore: Number(quiz.passing_score),
    violations: Number(attempt.violations),
    maxViolations: Number(quiz.max_violations),
    submitReason: attempt.submit_reason,
    late: Number(attempt.late) === 1,
    submittedAt: Number(attempt.submitted_at),
    review
  };
}

/**
 * Grades and locks an attempt exactly once. If another request already submitted it,
 * the stored (first) submission wins, which prevents duplicate submissions.
 */
async function finalizeAttempt(tx, quiz, attempt, rawAnswers, reason) {
  const presentation = safeJson(attempt.presentation_json, []);
  const incoming = sanitizeAnswers(presentation, rawAnswers);
  const saved = safeJson(attempt.answers_json, {});
  const answers = Object.assign({}, sanitizeAnswers(presentation, saved), incoming);

  const { byId } = await loadQuestions(tx, Number(quiz.id));
  let score = 0;
  for (const item of presentation) {
    const q = byId.get(Number(item.id));
    if (q && answers[item.id] === q.correct_answer) score++;
  }
  const total = presentation.length;
  const percent = total ? Math.round((score / total) * 100) : 0;
  const passed = percent >= Number(quiz.passing_score) ? 1 : 0;
  const now = Date.now();
  const late = now > deadlineOf(quiz, attempt) + GRACE_MS ? 1 : 0;

  const updated = await tx.prepare(`
    UPDATE quiz_attempts
       SET submitted_at = ?, answers_json = ?, score = ?, total = ?, percent = ?,
           passed = ?, submit_reason = ?, late = ?
     WHERE id = ? AND submitted_at IS NULL
  `).run(now, JSON.stringify(answers), score, total, percent, passed, reason, late, attempt.id);

  const row = await tx.prepare('SELECT * FROM quiz_attempts WHERE id = ?').get(attempt.id);
  return { row, firstSubmission: updated.changes > 0, questionsById: byId };
}

async function getQuizByToken(db, token) {
  if (!TOKEN_PATTERN.test(String(token))) return null;
  return db.prepare(`
    SELECT q.*, u.full_name AS owner_name
      FROM quizzes q JOIN users u ON u.id = q.owner_id
     WHERE q.share_token = ?
  `).get(token);
}

function presentAttempt(quiz, attempt, questionsById, serverNow) {
  const presentation = safeJson(attempt.presentation_json, []);
  return {
    id: Number(attempt.id),
    startedAt: Number(attempt.started_at),
    deadline: deadlineOf(quiz, attempt),
    serverNow,
    violations: Number(attempt.violations),
    maxViolations: Number(quiz.max_violations),
    answers: sanitizeAnswers(presentation, safeJson(attempt.answers_json, {})),
    questions: presentation.map((item) => {
      const q = questionsById.get(Number(item.id));
      return { id: Number(item.id), question: q ? q.question : '', choices: item.choices };
    })
  };
}

function publicQuizInfo(quiz, questionTotal) {
  return {
    title: quiz.title,
    topic: quiz.topic,
    teacher: quiz.owner_name,
    questionCount: quiz.questions_per_attempt ? Math.min(Number(quiz.questions_per_attempt), questionTotal) : questionTotal,
    timeLimit: Number(quiz.time_limit_minutes),
    passingScore: Number(quiz.passing_score),
    maxViolations: Number(quiz.max_violations),
    allowRetake: Number(quiz.allow_retake) === 1
  };
}

async function loadOwnedAttempt(db, req) {
  const id = parseId(req.params.id);
  if (id === null) return null;
  const attempt = await db.prepare('SELECT * FROM quiz_attempts WHERE id = ? AND student_id = ?').get(id, req.user.id);
  if (!attempt) return null;
  const quiz = await db.prepare('SELECT * FROM quizzes WHERE id = ?').get(attempt.quiz_id);
  if (!quiz) return null;
  return { attempt, quiz };
}

/* ============================== TEACHER ============================== */

router.post('/', authenticate, requireRole(['teacher']), async (req, res) => {
  try {
    const result = validateQuiz(req.body);
    if (result.error) return res.status(400).json({ success: false, error: result.error });

    const now = Date.now();
    const shareToken = newShareToken();

    const quizId = await withTransaction(async (tx) => {
      const inserted = await tx.prepare(`
        INSERT INTO quizzes (share_token, owner_id, title, topic, time_limit_minutes, passing_score,
                             max_violations, allow_retake, questions_per_attempt, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
      `).run(shareToken, req.user.id, result.title, result.topic, result.timeLimit, result.passingScore,
        result.maxViolations, result.allowRetake ? 1 : 0, result.perAttempt, now);
      const id = Number(inserted.lastInsertRowid);

      for (let i = 0; i < result.questions.length; i++) {
        const q = result.questions[i];
        await tx.prepare(`
          INSERT INTO quiz_questions (quiz_id, position, question, correct_answer, wrong_1, wrong_2, wrong_3)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(id, i, q.question, q.correct, q.wrong[0], q.wrong[1], q.wrong[2]);
      }
      return id;
    });

    const row = await getDatabase().prepare(SUMMARY_SQL + ' WHERE q.id = ?').get(quizId);
    return res.status(201).json({ success: true, quiz: quizSummary(row) });
  } catch (err) {
    console.error('[EduShare Quizzes] create failed:', err);
    return res.status(500).json({ success: false, error: 'Could not create the quiz. Please try again.' });
  }
});

router.get('/mine', authenticate, requireRole(['teacher']), async (req, res) => {
  try {
    const rows = await getDatabase().prepare(
      SUMMARY_SQL + ' WHERE q.owner_id = ? ORDER BY q.created_at DESC'
    ).all(req.user.id);
    return res.status(200).json({ success: true, quizzes: rows.map(quizSummary) });
  } catch (err) {
    console.error('[EduShare Quizzes] list failed:', err);
    return res.status(500).json({ success: false, error: 'Could not load your quizzes.' });
  }
});

/* Student routes are declared before "/:id" so "shared" and "attempts" are never read as ids. */

/* ============================== STUDENT ============================== */

router.get('/shared/:token', authenticate, requireRole(['student']), async (req, res) => {
  try {
    const db = getDatabase();
    const quiz = await getQuizByToken(db, req.params.token);
    if (!quiz) return res.status(404).json({ success: false, error: 'This quiz link is not valid or the quiz was removed.' });

    const total = Number((await db.prepare('SELECT COUNT(*) AS n FROM quiz_questions WHERE quiz_id = ?').get(quiz.id)).n);
    const submitted = await db.prepare(
      'SELECT id FROM quiz_attempts WHERE quiz_id = ? AND student_id = ? AND submitted_at IS NOT NULL LIMIT 1'
    ).get(quiz.id, req.user.id);
    const inProgress = await db.prepare(
      'SELECT id FROM quiz_attempts WHERE quiz_id = ? AND student_id = ? AND submitted_at IS NULL'
    ).get(quiz.id, req.user.id);

    return res.status(200).json({
      success: true,
      quiz: publicQuizInfo(quiz, total),
      status: {
        completed: Boolean(submitted),
        inProgress: Boolean(inProgress),
        canStart: !submitted || Number(quiz.allow_retake) === 1 || Boolean(inProgress)
      }
    });
  } catch (err) {
    console.error('[EduShare Quizzes] shared read failed:', err);
    return res.status(500).json({ success: false, error: 'Could not load this quiz.' });
  }
});

router.post('/shared/:token/start', authenticate, requireRole(['student']), async (req, res) => {
  try {
    const db = getDatabase();
    const quiz = await getQuizByToken(db, req.params.token);
    if (!quiz) return res.status(404).json({ success: false, error: 'This quiz link is not valid or the quiz was removed.' });

    const outcome = await withTransaction(async (tx) => {
      const { rows: qRows, byId } = await loadQuestions(tx, quiz.id);
      if (!qRows.length) return { error: 'This quiz has no questions.', status: 409 };
      const now = Date.now();

      // 1) An unfinished attempt: resume it (counts as a violation: the page was reloaded or reopened)
      let open = await tx.prepare(
        'SELECT * FROM quiz_attempts WHERE quiz_id = ? AND student_id = ? AND submitted_at IS NULL'
      ).get(quiz.id, req.user.id);

      if (open) {
        if (now > deadlineOf(quiz, open) + GRACE_MS) {
          const fin = await finalizeAttempt(tx, quiz, open, null, 'timeout');
          return { state: 'completed', result: buildResult(quiz, fin.row, byId) };
        }
        const violations = Number(open.violations) + 1;
        await tx.prepare('UPDATE quiz_attempts SET violations = ? WHERE id = ?').run(violations, open.id);
        open = Object.assign({}, open, { violations });
        if (violations >= Number(quiz.max_violations)) {
          const fin = await finalizeAttempt(tx, quiz, open, null, 'violations');
          return { state: 'completed', result: buildResult(quiz, fin.row, byId) };
        }
        return {
          state: 'in_progress',
          resumed: true,
          attempt: presentAttempt(quiz, open, byId, now)
        };
      }

      // 2) Already submitted and retakes are off: show the saved result, never a second attempt
      const done = await tx.prepare(
        'SELECT * FROM quiz_attempts WHERE quiz_id = ? AND student_id = ? AND submitted_at IS NOT NULL ORDER BY submitted_at DESC LIMIT 1'
      ).get(quiz.id, req.user.id);
      if (done && Number(quiz.allow_retake) !== 1) {
        return { state: 'completed', result: buildResult(quiz, done, byId), alreadySubmitted: true };
      }

      // 3) A fresh attempt: random questions (if the teacher limited the count) in random order,
      //    with the four choices shuffled so the correct answer is not always in the same slot.
      let picked = shuffle(qRows);
      if (quiz.questions_per_attempt) picked = picked.slice(0, Number(quiz.questions_per_attempt));
      const presentation = picked.map((q) => ({
        id: Number(q.id),
        choices: shuffle([q.correct_answer, q.wrong_1, q.wrong_2, q.wrong_3])
      }));

      const inserted = await tx.prepare(`
        INSERT INTO quiz_attempts (quiz_id, student_id, started_at, presentation_json, answers_json, violations)
        VALUES (?, ?, ?, ?, '{}', 0) RETURNING id
      `).run(quiz.id, req.user.id, now, JSON.stringify(presentation));
      const fresh = await tx.prepare('SELECT * FROM quiz_attempts WHERE id = ?').get(inserted.lastInsertRowid);
      return { state: 'in_progress', attempt: presentAttempt(quiz, fresh, byId, now) };
    });

    if (outcome.error) return res.status(outcome.status || 400).json({ success: false, error: outcome.error });

    const total = Number((await db.prepare('SELECT COUNT(*) AS n FROM quiz_questions WHERE quiz_id = ?').get(quiz.id)).n);
    return res.status(200).json(Object.assign({ success: true, quiz: publicQuizInfo(quiz, total) }, outcome));
  } catch (err) {
    console.error('[EduShare Quizzes] start failed:', err);
    return res.status(500).json({ success: false, error: 'Could not start the quiz. Please try again.' });
  }
});

router.put('/attempts/:id/answers', authenticate, requireRole(['student']), async (req, res) => {
  try {
    const db = getDatabase();
    const owned = await loadOwnedAttempt(db, req);
    if (!owned) return res.status(404).json({ success: false, error: 'Attempt not found.' });
    const { attempt, quiz } = owned;
    if (attempt.submitted_at !== null && attempt.submitted_at !== undefined) {
      return res.status(409).json({ success: false, error: 'This quiz was already submitted.' });
    }

    const outcome = await withTransaction(async (tx) => {
      const current = await tx.prepare('SELECT * FROM quiz_attempts WHERE id = ?').get(attempt.id);
      if (current.submitted_at !== null && current.submitted_at !== undefined) return { locked: true };
      if (Date.now() > deadlineOf(quiz, current) + GRACE_MS) {
        const fin = await finalizeAttempt(tx, quiz, current, null, 'timeout');
        return { result: buildResult(quiz, fin.row, fin.questionsById) };
      }
      const presentation = safeJson(current.presentation_json, []);
      const merged = Object.assign({}, sanitizeAnswers(presentation, safeJson(current.answers_json, {})),
        sanitizeAnswers(presentation, req.body && req.body.answers));
      await tx.prepare('UPDATE quiz_attempts SET answers_json = ? WHERE id = ? AND submitted_at IS NULL')
        .run(JSON.stringify(merged), current.id);
      return { saved: true };
    });

    if (outcome.locked) return res.status(409).json({ success: false, error: 'This quiz was already submitted.' });
    if (outcome.result) return res.status(200).json({ success: true, state: 'completed', result: outcome.result });
    return res.status(200).json({ success: true, state: 'in_progress' });
  } catch (err) {
    console.error('[EduShare Quizzes] autosave failed:', err);
    return res.status(500).json({ success: false, error: 'Could not save your answers.' });
  }
});

router.post('/attempts/:id/violation', authenticate, requireRole(['student']), async (req, res) => {
  try {
    const db = getDatabase();
    const owned = await loadOwnedAttempt(db, req);
    if (!owned) return res.status(404).json({ success: false, error: 'Attempt not found.' });
    const { attempt, quiz } = owned;

    const outcome = await withTransaction(async (tx) => {
      const current = await tx.prepare('SELECT * FROM quiz_attempts WHERE id = ?').get(attempt.id);
      const { byId } = await loadQuestions(tx, quiz.id);
      if (current.submitted_at !== null && current.submitted_at !== undefined) {
        return { state: 'completed', result: buildResult(quiz, current, byId) };
      }
      const presentation = safeJson(current.presentation_json, []);
      const merged = Object.assign({}, sanitizeAnswers(presentation, safeJson(current.answers_json, {})),
        sanitizeAnswers(presentation, req.body && req.body.answers));
      const violations = Number(current.violations) + 1;
      await tx.prepare('UPDATE quiz_attempts SET violations = ?, answers_json = ? WHERE id = ? AND submitted_at IS NULL')
        .run(violations, JSON.stringify(merged), current.id);
      const updated = Object.assign({}, current, { violations, answers_json: JSON.stringify(merged) });

      if (Date.now() > deadlineOf(quiz, updated) + GRACE_MS) {
        const fin = await finalizeAttempt(tx, quiz, updated, null, 'timeout');
        return { state: 'completed', result: buildResult(quiz, fin.row, byId) };
      }
      if (violations >= Number(quiz.max_violations)) {
        const fin = await finalizeAttempt(tx, quiz, updated, null, 'violations');
        return { state: 'completed', result: buildResult(quiz, fin.row, byId) };
      }
      return { state: 'in_progress', violations, maxViolations: Number(quiz.max_violations) };
    });

    return res.status(200).json(Object.assign({ success: true }, outcome));
  } catch (err) {
    console.error('[EduShare Quizzes] violation failed:', err);
    return res.status(500).json({ success: false, error: 'Could not record the activity.' });
  }
});

router.post('/attempts/:id/submit', authenticate, requireRole(['student']), async (req, res) => {
  try {
    const db = getDatabase();
    const owned = await loadOwnedAttempt(db, req);
    if (!owned) return res.status(404).json({ success: false, error: 'Attempt not found.' });
    const { attempt, quiz } = owned;
    const reason = SUBMIT_REASONS.includes(req.body && req.body.reason) ? req.body.reason : 'manual';

    const outcome = await withTransaction(async (tx) => {
      const current = await tx.prepare('SELECT * FROM quiz_attempts WHERE id = ?').get(attempt.id);
      const { byId } = await loadQuestions(tx, quiz.id);
      if (current.submitted_at !== null && current.submitted_at !== undefined) {
        return { result: buildResult(quiz, current, byId), alreadySubmitted: true };
      }
      const fin = await finalizeAttempt(tx, quiz, current, req.body && req.body.answers, reason);
      return { result: buildResult(quiz, fin.row, fin.questionsById) };
    });

    return res.status(200).json(Object.assign({ success: true, state: 'completed' }, outcome));
  } catch (err) {
    console.error('[EduShare Quizzes] submit failed:', err);
    return res.status(500).json({ success: false, error: 'Could not submit the quiz. Please try again.' });
  }
});

/* ======================= TEACHER (by id, owner only) ======================= */

router.get('/:id', authenticate, requireRole(['teacher']), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) return res.status(404).json({ success: false, error: 'Quiz not found.' });
    const db = getDatabase();
    const row = await db.prepare(SUMMARY_SQL + ' WHERE q.id = ? AND q.owner_id = ?').get(id, req.user.id);
    if (!row) return res.status(404).json({ success: false, error: 'Quiz not found.' });
    const { rows } = await loadQuestions(db, id);
    return res.status(200).json({
      success: true,
      quiz: Object.assign(quizSummary(row), {
        questions: rows.map((q) => ({
          question: q.question,
          correctAnswer: q.correct_answer,
          wrongChoices: [q.wrong_1, q.wrong_2, q.wrong_3]
        }))
      })
    });
  } catch (err) {
    console.error('[EduShare Quizzes] open failed:', err);
    return res.status(500).json({ success: false, error: 'Could not open this quiz.' });
  }
});

router.get('/:id/results', authenticate, requireRole(['teacher']), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) return res.status(404).json({ success: false, error: 'Quiz not found.' });
    const db = getDatabase();
    const row = await db.prepare(SUMMARY_SQL + ' WHERE q.id = ? AND q.owner_id = ?').get(id, req.user.id);
    if (!row) return res.status(404).json({ success: false, error: 'Quiz not found.' });

    const attempts = await db.prepare(`
      SELECT a.id, a.student_id, a.started_at, a.submitted_at, a.score, a.total, a.percent, a.passed,
             a.violations, a.submit_reason, a.late, u.full_name, u.email
        FROM quiz_attempts a JOIN users u ON u.id = a.student_id
       WHERE a.quiz_id = ? AND a.submitted_at IS NOT NULL
       ORDER BY a.submitted_at DESC
    `).all(id);
    const inProgress = await db.prepare(
      'SELECT COUNT(*) AS n FROM quiz_attempts WHERE quiz_id = ? AND submitted_at IS NULL'
    ).get(id);

    const list = attempts.map((a) => ({
      id: Number(a.id),
      studentName: a.full_name,
      studentEmail: a.email,
      score: Number(a.score),
      total: Number(a.total),
      percent: Number(a.percent),
      passed: Number(a.passed) === 1,
      violations: Number(a.violations),
      submitReason: a.submit_reason,
      late: Number(a.late) === 1,
      submittedAt: Number(a.submitted_at),
      durationSeconds: Math.max(0, Math.round((Number(a.submitted_at) - Number(a.started_at)) / 1000))
    }));
    const average = list.length ? Math.round(list.reduce((s, a) => s + a.percent, 0) / list.length) : null;
    const passRate = list.length ? Math.round((list.filter((a) => a.passed).length / list.length) * 100) : null;

    return res.status(200).json({
      success: true,
      quiz: quizSummary(row),
      summary: { submissions: list.length, inProgress: Number(inProgress.n), averagePercent: average, passRatePercent: passRate },
      attempts: list
    });
  } catch (err) {
    console.error('[EduShare Quizzes] results failed:', err);
    return res.status(500).json({ success: false, error: 'Could not load the results.' });
  }
});

router.delete('/:id', authenticate, requireRole(['teacher']), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) return res.status(404).json({ success: false, error: 'Quiz not found.' });

    const removed = await withTransaction(async (tx) => {
      const owned = await tx.prepare('SELECT id FROM quizzes WHERE id = ? AND owner_id = ?').get(id, req.user.id);
      if (!owned) return false;
      await tx.prepare('DELETE FROM quiz_attempts WHERE quiz_id = ?').run(id);
      await tx.prepare('DELETE FROM quiz_questions WHERE quiz_id = ?').run(id);
      await tx.prepare('DELETE FROM quizzes WHERE id = ? AND owner_id = ?').run(id, req.user.id);
      return true;
    });

    if (!removed) return res.status(404).json({ success: false, error: 'Quiz not found.' });
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[EduShare Quizzes] delete failed:', err);
    return res.status(500).json({ success: false, error: 'Could not delete the quiz.' });
  }
});

module.exports = router;
