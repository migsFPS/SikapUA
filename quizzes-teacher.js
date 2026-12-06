/* =====================================================================
   EduShare - Teacher Quiz Creator (quizzes-teacher.js)
   Teacher accounts only. Handles the Flashcard | Quiz main buttons,
   manual quiz creation (1 correct answer + 3 wrong choices), the
   shareable link, "My Created Quizzes", the answer key view, and the
   student results view. Everything is saved through /api/quizzes.
   ===================================================================== */
(function () {
  'use strict';

  var area = document.getElementById('quizCreatorArea');
  var tabsBar = document.getElementById('teacherTabs');
  if (!area || !tabsBar) return;

  var MAX_QUESTIONS = 100;
  var $ = function (id) { return document.getElementById(id); };

  var rowsEl = $('quizRows');
  var titleEl = $('quizTitle');
  var topicEl = $('quizTopic');
  var timeEl = $('quizTimeLimit');
  var passEl = $('quizPassingScore');
  var countEl = $('quizQuestionCount');
  var countHint = $('quizQuestionHint');
  var violEl = $('quizMaxViolations');
  var retakeEl = $('quizAllowRetake');
  var addBtn = $('quizAddBtn');
  var createBtn = $('createQuizBtn');
  var statusEl = $('quizStatus');
  var linkBox = $('quizLinkBox');
  var linkInput = $('quizLinkInput');
  var copyBtn = $('quizCopyBtn');
  var savedBox = $('quizSavedBox');
  var savedList = $('quizSavedList');
  var detailBox = $('quizDetailBox');
  var detailTitle = $('quizDetailTitle');
  var detailBody = $('quizDetailBody');
  var detailClose = $('quizDetailClose');

  var rowCounter = 0;
  var busy = false;

  function isTeacher() {
    return document.body.getAttribute('data-role') === 'teacher';
  }

  function setStatus(msg, kind) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (kind ? ' ' + kind : '');
  }

  function absoluteLink(path) {
    return window.location.origin + path;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /* ------------------------ Flashcard | Quiz buttons ------------------------ */

  function showMode(mode) {
    var quiz = mode === 'quiz';
    document.body.classList.toggle('teacher-quiz-mode', quiz);
    if (quiz && typeof loadSaved === 'function') loadSaved(); // refresh completed-student counts
    Array.prototype.forEach.call(tabsBar.querySelectorAll('.tab'), function (t) {
      var on = t.getAttribute('data-teacher-mode') === mode;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  Array.prototype.forEach.call(tabsBar.querySelectorAll('.tab'), function (t) {
    t.addEventListener('click', function () {
      if (!isTeacher()) return;
      showMode(t.getAttribute('data-teacher-mode'));
    });
  });

  /* ------------------------------ question rows ------------------------------ */

  function updateCountHint() {
    var n = rowsEl.querySelectorAll('.flash-row').length;
    countEl.max = String(Math.max(n, 1));
    countHint.textContent = 'Leave blank to give every student all ' + n +
      (n === 1 ? ' question' : ' questions') + ', or enter a smaller number to give each student a random selection.';
  }

  function renumber() {
    var rows = rowsEl.querySelectorAll('.flash-row');
    Array.prototype.forEach.call(rows, function (row, i) {
      row.querySelector('.flash-row-head strong').textContent = 'Question ' + (i + 1);
      row.querySelector('.flash-remove').classList.toggle('hidden', rows.length === 1);
    });
    addBtn.disabled = rows.length >= MAX_QUESTIONS;
    updateCountHint();
  }

  function field(id, labelText, type, cls, placeholder, maxLength) {
    var wrap = el('div', cls);
    var label = el('label', null, labelText);
    label.setAttribute('for', id);
    var input;
    if (type === 'textarea') {
      input = document.createElement('textarea');
    } else {
      input = document.createElement('input');
      input.type = 'text';
    }
    input.id = id;
    input.maxLength = maxLength;
    input.placeholder = placeholder;
    wrap.appendChild(label);
    wrap.appendChild(input);
    return { wrap: wrap, input: input };
  }

  function addRow(focus) {
    if (rowsEl.children.length >= MAX_QUESTIONS) {
      setStatus('A quiz can have at most ' + MAX_QUESTIONS + ' questions.', 'error');
      return;
    }
    rowCounter++;
    var id = rowCounter;

    var row = el('div', 'flash-row');
    row.setAttribute('data-quiz-row', '1');

    var head = el('div', 'flash-row-head');
    var title = document.createElement('strong');
    var remove = el('button', 'flash-remove', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove question');
    remove.addEventListener('click', function () {
      row.remove();
      renumber();
    });
    head.appendChild(title);
    head.appendChild(remove);

    var fields = el('div', 'flash-fields');

    var q = field('quizQuestion-' + id, 'Question', 'textarea', 'quiz-full', 'Enter the question', 1000);
    q.input.className = 'quiz-question';
    var correct = field('quizCorrect-' + id, 'Correct Answer', 'text', 'quiz-correct', 'Enter the correct answer', 500);
    correct.input.className = 'quiz-correct-answer';
    var w1 = field('quizWrong1-' + id, 'Wrong Choice 1', 'text', 'quiz-wrong', 'Enter a wrong choice', 500);
    w1.input.className = 'quiz-wrong-1';
    var w2 = field('quizWrong2-' + id, 'Wrong Choice 2', 'text', 'quiz-wrong', 'Enter a wrong choice', 500);
    w2.input.className = 'quiz-wrong-2';
    var w3 = field('quizWrong3-' + id, 'Wrong Choice 3', 'text', 'quiz-wrong', 'Enter a wrong choice', 500);
    w3.input.className = 'quiz-wrong-3';

    [q, correct, w1, w2, w3].forEach(function (f) {
      f.input.addEventListener('input', function () { row.classList.remove('invalid'); });
      fields.appendChild(f.wrap);
    });

    row.appendChild(head);
    row.appendChild(fields);
    rowsEl.appendChild(row);
    renumber();
    if (focus) q.input.focus();
  }

  function resetForm() {
    rowsEl.textContent = '';
    titleEl.value = '';
    topicEl.value = '';
    timeEl.value = '30';
    passEl.value = '60';
    countEl.value = '';
    violEl.value = '3';
    retakeEl.checked = false;
    addRow(false);
  }

  /* ------------------------------- validation ------------------------------- */

  function norm(s) { return s.trim().toLowerCase().replace(/\s+/g, ' '); }

  function wholeNumber(input, min, max) {
    var raw = String(input.value).trim();
    if (!/^\d+$/.test(raw)) return null;
    var n = Number(raw);
    return n >= min && n <= max ? n : null;
  }

  function collect() {
    var title = titleEl.value.trim();
    var topic = topicEl.value.trim();
    if (!title) return { error: 'Please enter a quiz title.', focus: titleEl };
    if (!topic) return { error: 'Please enter a subject or topic.', focus: topicEl };

    var timeLimit = wholeNumber(timeEl, 1, 300);
    if (timeLimit === null) return { error: 'Time limit must be a whole number of minutes from 1 to 300.', focus: timeEl };
    var passingScore = wholeNumber(passEl, 1, 100);
    if (passingScore === null) return { error: 'Passing score must be a whole number from 1 to 100.', focus: passEl };
    var maxViolations = wholeNumber(violEl, 1, 20);
    if (maxViolations === null) return { error: 'Maximum violations must be a whole number from 1 to 20.', focus: violEl };

    var questions = [];
    var problem = null;
    Array.prototype.forEach.call(rowsEl.querySelectorAll('.flash-row'), function (row, i) {
      row.classList.remove('invalid');
      if (problem) return;
      var d = {
        question: row.querySelector('.quiz-question').value.trim(),
        correctAnswer: row.querySelector('.quiz-correct-answer').value.trim(),
        wrong1: row.querySelector('.quiz-wrong-1').value.trim(),
        wrong2: row.querySelector('.quiz-wrong-2').value.trim(),
        wrong3: row.querySelector('.quiz-wrong-3').value.trim()
      };
      var values = [d.correctAnswer, d.wrong1, d.wrong2, d.wrong3];
      if (!d.question || values.some(function (v) { return !v; })) {
        problem = 'Question ' + (i + 1) + ': enter the question, the correct answer and all three wrong choices.';
      } else {
        var seen = {};
        for (var k = 0; k < values.length; k++) {
          var key = norm(values[k]);
          if (seen[key]) {
            problem = 'Question ' + (i + 1) + ': all four choices must be different, and wrong choices cannot match the correct answer.';
            break;
          }
          seen[key] = true;
        }
      }
      if (problem) {
        row.classList.add('invalid');
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      questions.push(d);
    });
    if (problem) return { error: problem };
    if (!questions.length) return { error: 'Add at least one question.' };

    var questionCount = null;
    if (String(countEl.value).trim() !== '') {
      questionCount = wholeNumber(countEl, 1, questions.length);
      if (questionCount === null) {
        return { error: 'Number of questions must be between 1 and ' + questions.length + ' (the questions you wrote).', focus: countEl };
      }
    }

    return {
      payload: {
        title: title,
        topic: topic,
        timeLimit: timeLimit,
        passingScore: passingScore,
        maxViolations: maxViolations,
        allowRetake: retakeEl.checked,
        questionCount: questionCount,
        questions: questions
      }
    };
  }

  /* --------------------------------- network --------------------------------- */

  function api(method, url, body) {
    var opts = {
      method: method,
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401) {
          window.location.replace('index.html');
          throw new Error('Please log in again.');
        }
        if (!res.ok || !data.success) throw new Error(data.error || 'Something went wrong. Please try again.');
        return data;
      });
    });
  }

  /* --------------------------------- create --------------------------------- */

  function createQuiz() {
    if (busy) return;
    var data = collect();
    if (data.error) {
      setStatus(data.error, 'error');
      if (data.focus) data.focus.focus();
      return;
    }

    busy = true;
    createBtn.disabled = true;
    createBtn.textContent = 'Creating…';
    setStatus('Saving your quiz…', 'info');

    api('POST', '/api/quizzes', data.payload).then(function (body) {
      var quiz = body.quiz;
      linkInput.value = absoluteLink(quiz.sharePath);
      linkBox.classList.remove('hidden');
      copyBtn.textContent = 'Copy Link';
      setStatus('✦ Quiz “' + quiz.title + '” created with ' + quiz.questionCount +
        (quiz.questionCount === 1 ? ' question.' : ' questions.'), 'ok');
      resetForm();
      loadSaved();
    }).catch(function (err) {
      setStatus(err.message || 'Something went wrong. Please try again.', 'error');
    }).then(function () {
      busy = false;
      createBtn.disabled = false;
      createBtn.textContent = 'Create Quiz';
    });
  }

  /* ---------------------------------- copy ---------------------------------- */

  function copyText(text, done) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      done(ok);
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    } else {
      fallback();
    }
  }

  function flashButton(btn, label) {
    var original = btn.getAttribute('data-label') || btn.textContent;
    btn.setAttribute('data-label', original);
    btn.textContent = label;
    setTimeout(function () { btn.textContent = original; }, 1600);
  }

  /* ----------------------------- My Created Quizzes ----------------------------- */

  function fmtDate(ms) {
    return new Date(ms).toLocaleDateString();
  }

  function fmtDateTime(ms) {
    return new Date(ms).toLocaleString();
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  function closeDetail() {
    detailBox.classList.add('hidden');
    detailBody.textContent = '';
  }

  function openDetail(title) {
    detailTitle.textContent = title;
    detailBody.textContent = '';
    detailBox.classList.remove('hidden');
    detailBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function summaryChip(label, value) {
    var s = el('span', null, label + ' ');
    s.appendChild(el('strong', null, value));
    return s;
  }

  function showAnswerKey(quiz) {
    openDetail(quiz.title + ' — answer key');
    detailBody.appendChild(el('p', 'quiz-hint', 'Subject: ' + quiz.topic + ' · Only you can see this answer key. Students never receive it before they submit.'));
    var list = el('ol', 'quiz-key');
    detailBody.appendChild(list);
    detailBody.appendChild(el('p', 'status', 'Loading…'));

    api('GET', '/api/quizzes/' + encodeURIComponent(quiz.id)).then(function (body) {
      detailBody.removeChild(detailBody.lastChild);
      body.quiz.questions.forEach(function (q, i) {
        var li = document.createElement('li');
        li.appendChild(el('strong', null, (i + 1) + '. ' + q.question));
        li.appendChild(el('div', 'ok', '✓ ' + q.correctAnswer));
        q.wrongChoices.forEach(function (w) { li.appendChild(el('div', 'bad', '✗ ' + w)); });
        list.appendChild(li);
      });
    }).catch(function (err) {
      detailBody.lastChild.textContent = err.message;
      detailBody.lastChild.className = 'status error';
    });
  }

  function duration(seconds) {
    var m = Math.floor(seconds / 60);
    var s = seconds % 60;
    return m + 'm ' + (s < 10 ? '0' : '') + s + 's';
  }

  var REASONS = {
    manual: 'Submitted by student',
    timeout: 'Time ran out',
    violations: 'Violation limit reached'
  };

  function showResults(quiz) {
    openDetail(quiz.title + ' — student results');
    var loading = el('p', 'status', 'Loading…');
    detailBody.appendChild(loading);

    api('GET', '/api/quizzes/' + encodeURIComponent(quiz.id) + '/results').then(function (body) {
      detailBody.textContent = '';
      loadSaved();
      var sum = body.summary;
      var chips = el('div', 'quiz-summary-row');
      chips.appendChild(summaryChip('Submissions', String(sum.submissions)));
      chips.appendChild(summaryChip('Average score', sum.averagePercent === null ? '—' : sum.averagePercent + '%'));
      chips.appendChild(summaryChip('Pass rate', sum.passRatePercent === null ? '—' : sum.passRatePercent + '%'));
      chips.appendChild(summaryChip('Passing score', body.quiz.passingScore + '%'));
      chips.appendChild(summaryChip('In progress', String(sum.inProgress)));
      detailBody.appendChild(chips);

      if (!body.attempts.length) {
        detailBody.appendChild(el('p', 'status', 'No student has submitted this quiz yet.'));
        return;
      }

      var wrap = el('div', 'quiz-table-wrap');
      var table = el('table', 'quiz-table');
      var thead = document.createElement('thead');
      var hr = document.createElement('tr');
      ['Student', 'Score', 'Result', 'Violations', 'Time taken', 'How it ended', 'Submitted'].forEach(function (h) {
        hr.appendChild(el('th', null, h));
      });
      thead.appendChild(hr);
      table.appendChild(thead);
      var tbody = document.createElement('tbody');
      body.attempts.forEach(function (a) {
        var tr = document.createElement('tr');
        var who = document.createElement('td');
        who.appendChild(el('strong', null, a.studentName));
        who.appendChild(document.createElement('br'));
        who.appendChild(el('small', 'quiz-hint', a.studentEmail));
        tr.appendChild(who);
        tr.appendChild(el('td', null, a.score + ' / ' + a.total + ' (' + a.percent + '%)'));
        var res = document.createElement('td');
        res.appendChild(el('span', 'quiz-badge ' + (a.passed ? 'pass' : 'fail'), a.passed ? 'Passed' : 'Failed'));
        tr.appendChild(res);
        tr.appendChild(el('td', null, String(a.violations)));
        tr.appendChild(el('td', null, duration(a.durationSeconds)));
        tr.appendChild(el('td', null, (REASONS[a.submitReason] || 'Submitted') + (a.late ? ' (late)' : '')));
        tr.appendChild(el('td', null, fmtDateTime(a.submittedAt)));
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      detailBody.appendChild(wrap);
    }).catch(function (err) {
      detailBody.textContent = '';
      detailBody.appendChild(el('p', 'status error', err.message));
    });
  }

  function removeQuiz(quiz, btn) {
    if (!window.confirm('Delete the quiz "' + quiz.title + '"?\n\nIts share link will stop working and all student results for it will be deleted. This cannot be undone.')) return;
    btn.disabled = true;
    btn.textContent = 'Deleting…';
    api('DELETE', '/api/quizzes/' + encodeURIComponent(quiz.id)).then(function () {
      if (linkInput.value.indexOf('code=' + encodeURIComponent(quiz.shareToken)) !== -1) {
        linkBox.classList.add('hidden');
        linkInput.value = '';
      }
      closeDetail();
      setStatus('Quiz “' + quiz.title + '” was deleted.', 'ok');
      loadSaved();
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = 'Delete';
      setStatus(err.message || 'Could not delete the quiz.', 'error');
    });
  }

  function loadSaved() {
    return api('GET', '/api/quizzes/mine').then(function (body) {
      savedList.textContent = '';
      savedBox.classList.toggle('hidden', body.quizzes.length === 0);
      body.quizzes.forEach(function (quiz) {
        var li = document.createElement('li');
        var meta = el('div', 'meta');
        meta.appendChild(el('strong', null, quiz.title));
        var shown = quiz.questionsPerAttempt
          ? plural(quiz.questionsPerAttempt, 'question', 'questions') + ' per student (of ' + quiz.questionCount + ')'
          : plural(quiz.questionCount, 'question', 'questions');
        meta.appendChild(el('small', null, quiz.topic + ' · ' + shown + ' · ' + fmtDate(quiz.createdAt) +
          ' · ' + plural(quiz.completedCount, 'student', 'students') + ' completed'));

        var actions = el('div', 'actions');
        var open = el('button', null, 'Open');
        open.type = 'button';
        open.addEventListener('click', function () { showAnswerKey(quiz); });
        var results = el('button', null, 'Results');
        results.type = 'button';
        results.addEventListener('click', function () { showResults(quiz); });
        var copy = el('button', null, 'Copy Link');
        copy.type = 'button';
        copy.addEventListener('click', function () {
          copyText(absoluteLink(quiz.sharePath), function (ok) {
            flashButton(copy, ok ? 'Copied!' : 'Press Ctrl+C');
          });
        });
        var del = el('button', 'flash-set-remove', 'Delete');
        del.type = 'button';
        del.addEventListener('click', function () { removeQuiz(quiz, del); });
        [open, results, copy, del].forEach(function (b) { actions.appendChild(b); });

        li.appendChild(meta);
        li.appendChild(actions);
        savedList.appendChild(li);
      });
    }).catch(function () {});
  }

  /* ---------------------------------- init ---------------------------------- */

  addBtn.addEventListener('click', function () { addRow(true); });
  createBtn.addEventListener('click', createQuiz);
  detailClose.addEventListener('click', closeDetail);
  copyBtn.addEventListener('click', function () {
    copyText(linkInput.value, function (ok) {
      if (!ok) { linkInput.focus(); linkInput.select(); }
      flashButton(copyBtn, ok ? 'Copied!' : 'Press Ctrl+C');
    });
  });
  linkInput.addEventListener('focus', function () { linkInput.select(); });

  addRow(false);

  // Only teachers may list their quizzes; wait until the page knows the role.
  function whenTeacher() {
    if (isTeacher()) {
      loadSaved();
      return true;
    }
    return false;
  }
  if (!whenTeacher()) {
    var observer = new MutationObserver(function () {
      if (document.body.hasAttribute('data-role')) {
        observer.disconnect();
        whenTeacher();
      }
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-role'] });
  }
})();
