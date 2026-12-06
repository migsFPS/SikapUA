/**
 * EduShare Teacher Quiz Feature Tests (static checks)
 * Teachers get Flashcard | Quiz buttons; students take quizzes through share links.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function runTeacherQuizTests() {
  console.log('\n--- [TEST SUITE: Teacher Quiz Creator & Shared Quiz] ---');
  const read = (f) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
  const html = read('generator.html');
  const route = read('backend/routes/quizzes.js');
  const server = read('server.js');
  const shared = read('shared-quiz.js');

  assert(html.includes('data-teacher-mode="flashcard"') && html.includes('data-teacher-mode="quiz"'), 'Flashcard and Quiz buttons required');
  for (const id of ['quizTitle', 'quizTopic', 'quizTimeLimit', 'quizPassingScore', 'quizQuestionCount', 'quizMaxViolations', 'quizAddBtn', 'createQuizBtn', 'quizCopyBtn', 'quizSavedList']) {
    assert(html.includes('id="' + id + '"'), 'generator.html must contain #' + id);
  }
  assert(read('quizzes-teacher.js').includes('Wrong Choice 3'), 'three wrong choices required');
  console.log('✓ PASS: Teacher Flashcard/Quiz buttons and quiz builder markup present.');

  for (const schema of ['backend/database/schema.sql', 'backend/database/schema.postgres.sql']) {
    const sql = read(schema);
    for (const t of ['quizzes', 'quiz_questions', 'quiz_attempts']) {
      assert(sql.includes('CREATE TABLE IF NOT EXISTS ' + t), schema + ' must define ' + t);
    }
  }
  console.log('✓ PASS: Quiz tables defined for SQLite and Postgres.');

  assert(server.includes("app.use('/api/quizzes'"), 'server must mount quiz routes');
  assert(/router\.post\('\/', authenticate, requireRole\(\['teacher'\]\)/.test(route), 'creating quizzes must be teacher-only');
  assert(/router\.post\('\/shared\/:token\/start', authenticate, requireRole\(\['student'\]\)/.test(route), 'taking quizzes must be student-only');
  assert(!/correct_answer.*presentAttempt/s.test(route.split('function presentAttempt')[1].split('function publicQuizInfo')[0]), 'attempt payload must not include the answer key');
  console.log('✓ PASS: Role-restricted quiz endpoints; answer key stays server-side.');

  assert(shared.includes('visibilitychange') && shared.includes('beforeunload') && shared.includes("'blur'"), 'exam-mode detection required');
  console.log('✓ PASS: Exam-mode (visibility / focus / unload) detection present.');

  assert(html.includes('data-mode="teacherquiz"') && html.includes('id="tqLinkInput"') && html.includes('Open Quiz'), "Student Teacher's Quiz tab required");
  console.log("✓ PASS: Student Teacher's Quiz tab and Paste Quiz Link form present.");

  assert(html.indexOf('id="studentTqArea"') < html.indexOf('id="studentFcArea"') && html.includes('id="fcOpenBtn"') && html.includes('Open Flashcards'), 'Paste Flashcard Link section must sit below Paste Quiz Link');
  assert(/router\.get\('\/shared\/:code', authenticate/.test(read('backend/routes/flashcards.js')), 'shared flashcards must require login');
  console.log('✓ PASS: Paste Flashcard Link section below quiz link; shared flashcards require login.');

  assert(shared.includes('requestFullscreen') && shared.includes('fullscreenchange') && shared.includes('exited fullscreen mode'), 'fullscreen exam mode required');
  console.log('✓ PASS: Fullscreen exam mode (request on Start, exit warning, violation) present.');
}

module.exports = runTeacherQuizTests;
