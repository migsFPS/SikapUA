/* =====================================================================
   EduShare - Student Flashcard tab (flashcards-student.js)
   Adds the "Flashcard" tab behaviour for STUDENT accounts only.
   It re-uses the existing flashcard creator (#flashcardArea, driven by
   flashcards-teacher.js) and does not duplicate any of its logic.
   ===================================================================== */
(function () {
  'use strict';

  var tabs = document.querySelectorAll('.mode-tabs .tab');
  var area = document.getElementById('flashcardArea');
  if (!tabs.length || !area) return;

  var quizTitle = document.querySelector('.quiz-only .generator-heading h1');
  var quizText = document.querySelector('.quiz-only .generator-heading p');
  var flashTitle = area.querySelector('.generator-heading h1');
  var flashText = area.querySelector('.generator-heading p');
  var original = {
    title: quizTitle ? quizTitle.innerHTML : '',
    text: quizText ? quizText.innerHTML : ''
  };

  function isStudent() {
    return document.body.getAttribute('data-role') === 'student';
  }

  // Show the flashcard heading in the same spot as the quiz heading so the tabs stay put.
  function setHeading(flash) {
    if (!quizTitle || !quizText || !flashTitle || !flashText) return;
    // Student wording: no sharing / shareable link mentioned.
    quizTitle.innerHTML = flash ? 'Build your flashcards and <span>study them anytime.</span>' : original.title;
    quizText.textContent = flash
      ? 'Add your definitions and correct answers, name your topic, then create a set to save it.'
      : '';
    if (!flash) quizText.innerHTML = original.text;
  }

  function showFlashcards(on) {
    document.body.classList.toggle('student-flash-mode', on);
    setHeading(on);
  }

  Array.prototype.forEach.call(tabs, function (tab) {
    tab.addEventListener('click', function () {
      if (!isStudent()) return;
      showFlashcards(tab.getAttribute('data-mode') === 'flashcard');
    });
  });
})();
