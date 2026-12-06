/**
 * EduShare Flashcard Feature Tests (static checks)
 * Teachers get the Flashcard creator; students keep the Quiz.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function runFlashcardFeatureTests() {
  console.log('\n--- [TEST SUITE: Teacher Flashcard Creator] ---');
  const read = (f) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
  const html = read('generator.html');
  const server = read('server.js');
  const route = read('backend/routes/flashcards.js');

  assert(html.includes('Create Manually'), 'generator.html must contain "Create Manually"');
  assert(html.includes('Enter Your Topic') && html.includes('id="flashTopic"'), 'topic field required');
  assert(html.includes('id="addMoreBtn"') && html.includes('Add More'), '"Add More" button required');
  assert(html.includes('id="createSetBtn"') && html.includes('>Create Set<'), '"Create Set" button required');
  assert(html.includes('id="flashLinkBox"') && html.includes('id="copyLinkBtn"'), 'link box with copy button required');
  assert(html.indexOf('id="createSetBtn"') < html.indexOf('id="flashLinkBox"'), 'link must appear below Create Set');
  assert(html.includes("data-role', data.user.role === 'teacher'"), 'role must drive teacher/student view');
  console.log('✓ PASS: Flashcard creator markup present and ordered correctly.');

  for (const schema of ['backend/database/schema.sql', 'backend/database/schema.postgres.sql']) {
    const sql = read(schema);
    assert(sql.includes('flashcard_sets') && sql.includes('CREATE TABLE IF NOT EXISTS flashcards'), schema + ' must define flashcard tables');
  }
  console.log('✓ PASS: Flashcard tables defined for SQLite and Postgres.');

  assert(server.includes("app.use('/api/flashcards'"), 'server must mount flashcard routes');
  assert(/router\.post\('\/', authenticate, requireRole\(\['teacher', 'student'\]\)/.test(route), 'creating sets must be limited to teacher/student accounts');
  assert(/router\.get\('\/shared\/:code'/.test(route), 'public share-link read endpoint required');
  assert(/router\.delete\('\/:id', authenticate, requireRole\(\['teacher', 'student'\]\)/.test(route), 'removing sets must be limited to teacher/student accounts');
  assert(read('flashcards-teacher.js').includes('flash-set-remove'), 'My Flashcard Sets must have a Remove button');
  assert(fs.existsSync(path.resolve(__dirname, '../flashcards.html')), 'student study page required');
  console.log('✓ PASS: Role-restricted creation and public share-link reading wired.');
}

module.exports = runFlashcardFeatureTests;
