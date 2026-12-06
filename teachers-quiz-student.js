/* =====================================================================
   EduShare - Student "Teacher's Quiz" tab (teachers-quiz-student.js)
   Student accounts only. The student pastes the shareable link made by a
   teacher; the link is checked against the backend and, if valid, the
   quiz page (shared-quiz.html) opens. Answers/scoring stay on the server.
   ===================================================================== */
(function () {
  'use strict';

  var tabs = document.querySelectorAll('.mode-tabs .tab');
  var area = document.getElementById('studentTqArea');
  var input = document.getElementById('tqLinkInput');
  var openBtn = document.getElementById('tqOpenBtn');
  var statusEl = document.getElementById('tqStatus');
  if (!tabs.length || !area || !input || !openBtn || !document.getElementById('fcOpenBtn')) return;

  var quizTitle = document.querySelector('.quiz-only .generator-heading h1');
  var quizText = document.querySelector('.quiz-only .generator-heading p');
  var busy = false;

  function isStudent() {
    return document.body.getAttribute('data-role') === 'student';
  }

  function setStatus(msg, kind) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (kind ? ' ' + kind : '');
  }

  // Heading swap (the other tabs restore / replace it in flashcards-student.js, which runs first)
  function showTeacherQuiz(on) {
    document.body.classList.toggle('student-tq-mode', on);
    if (on && quizTitle && quizText) {
      quizTitle.textContent = "Teacher's Quiz";
      quizText.textContent = 'Enter the quiz link provided by your teacher to access and take your assigned quiz.';
    }
    if (on) { setStatus(''); if (typeof setFcStatus === 'function') setFcStatus(''); }
  }

  Array.prototype.forEach.call(tabs, function (tab) {
    tab.addEventListener('click', function () {
      if (!isStudent()) return;
      showTeacherQuiz(tab.getAttribute('data-mode') === 'teacherquiz');
    });
  });

  /* Pulls the 32-character quiz code out of a pasted link (or a bare code). */
  function extractCode(raw) {
    var text = String(raw || '').trim();
    if (!text) return null;
    if (/^[A-Za-z0-9_-]{32}$/.test(text)) return text;
    var url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text);
    } catch (e) {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!/\/shared-quiz(\.html)?\/?$/i.test(url.pathname)) return null;
    var code = url.searchParams.get('code');
    return code && /^[A-Za-z0-9_-]{32}$/.test(code) ? code : null;
  }

  function openQuiz() {
    if (busy) return;
    var code = extractCode(input.value);
    if (!code) {
      setStatus('Invalid quiz link. Please check the link provided by your teacher.', 'error');
      input.focus();
      return;
    }

    busy = true;
    openBtn.disabled = true;
    openBtn.textContent = 'Checking…';
    setStatus('Checking your quiz link…', 'info');

    fetch('/api/quizzes/shared/' + encodeURIComponent(code), {
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (res.status === 401) {
          window.location.replace('index.html');
          return;
        }
        if (res.status === 404) {
          setStatus('Quiz not found. Please ask your teacher for the correct link.', 'error');
          return;
        }
        if (res.status === 403) {
          setStatus('Only Student Accounts can take a teacher\'s quiz.', 'error');
          return;
        }
        if (!res.ok || !body.success) {
          setStatus(body.error || 'This quiz is currently unavailable. Please try again later or ask your teacher.', 'error');
          return;
        }
        setStatus('Quiz found: “' + body.quiz.title + '”. Opening…', 'ok');
        window.location.href = 'shared-quiz.html?code=' + encodeURIComponent(code);
      });
    }).catch(function () {
      setStatus('This quiz is currently unavailable. Please check your connection and try again.', 'error');
    }).then(function () {
      busy = false;
      openBtn.disabled = false;
      openBtn.textContent = 'Open Quiz';
    });
  }

  /* ---------------- Paste Flashcard Link -> Open Flashcards ---------------- */

  var fcInput = document.getElementById('fcLinkInput');
  var fcBtn = document.getElementById('fcOpenBtn');
  var fcStatus = document.getElementById('fcStatus');
  var fcBusy = false;

  function setFcStatus(msg, kind) {
    fcStatus.textContent = msg || '';
    fcStatus.className = 'status' + (kind ? ' ' + kind : '');
  }

  // Pulls the set code out of a pasted flashcard link (/flashcards.html?set=CODE) or a bare code.
  function extractSetCode(raw) {
    var text = String(raw || '').trim();
    if (!text) return null;
    if (/^[A-Za-z0-9_-]{8,32}$/.test(text)) return text;
    var url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text);
    } catch (e) {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!/\/flashcards(\.html)?\/?$/i.test(url.pathname)) return null;
    var code = url.searchParams.get('set');
    return code && /^[A-Za-z0-9_-]{8,32}$/.test(code) ? code : null;
  }

  function openFlashcards() {
    if (fcBusy) return;
    var code = extractSetCode(fcInput.value);
    if (!code) {
      setFcStatus('Invalid flashcard link. Please check the link provided by your teacher.', 'error');
      fcInput.focus();
      return;
    }

    fcBusy = true;
    fcBtn.disabled = true;
    fcBtn.textContent = 'Checking…';
    setFcStatus('Checking your flashcard link…', 'info');

    fetch('/api/flashcards/shared/' + encodeURIComponent(code), {
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (res.status === 401) {
          window.location.replace('index.html');
          return;
        }
        if (res.status === 404) {
          setFcStatus('Flashcard set not found. It may have been removed. Please ask your teacher for the correct link.', 'error');
          return;
        }
        if (res.status === 403) {
          setFcStatus('Only EduShare accounts can open shared flashcards.', 'error');
          return;
        }
        if (!res.ok || !body.success) {
          setFcStatus(body.error || 'This flashcard set is currently unavailable. Please try again later or ask your teacher.', 'error');
          return;
        }
        if (!body.set.cards.length) {
          setFcStatus('This flashcard set has no cards yet. Please ask your teacher.', 'error');
          return;
        }
        setFcStatus('Flashcards found: “' + body.set.topic + '”. Opening…', 'ok');
        window.location.href = 'flashcards.html?set=' + encodeURIComponent(code);
      });
    }).catch(function () {
      setFcStatus('This flashcard set is currently unavailable. Please check your connection and try again.', 'error');
    }).then(function () {
      fcBusy = false;
      fcBtn.disabled = false;
      fcBtn.textContent = 'Open Flashcards';
    });
  }

  fcBtn.addEventListener('click', openFlashcards);
  fcInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); openFlashcards(); }
  });

  openBtn.addEventListener('click', openQuiz);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); openQuiz(); }
  });
})();
