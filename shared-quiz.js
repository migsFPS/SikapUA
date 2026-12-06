/**
 * EduShare - Teacher Shared Quiz (shared-quiz.js)
 * Student quiz page opened from a teacher's share link. Uses the same look as quiz.html.
 *
 * - The answer key never reaches this page: scoring is done by /api/quizzes (server side).
 * - Exam mode uses the browser's page-visibility, window-focus and beforeunload signals.
 *   Browsers cannot see other applications, so Alt+Tab is only detected when it makes this
 *   page lose focus or become hidden.
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var params = new URLSearchParams(window.location.search);
  var code = params.get('code') || '';

  var state = {
    user: null,
    quiz: null,
    attemptId: null,
    questions: [],
    answers: {},
    index: 0,
    deadline: 0,
    clockOffset: 0,
    violations: 0,
    maxViolations: 3,
    active: false,
    submitting: false,
    awayActive: false,
    pendingWarning: null,
    timerId: null,
    saveTimer: null,
    lastViolationAt: 0
  };

  /* ------------------------------ helpers ------------------------------ */

  function show(id) {
    ['quizLoadingScreen', 'quizErrorScreen', 'preQuizScreen', 'activeQuizScreen', 'quizResultsScreen']
      .forEach(function (s) { $(s).classList.toggle('hidden', s !== id); });
    window.scrollTo(0, 0);
  }

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  function showError(title, message, linkText, linkHref) {
    $('quizErrorTitle').textContent = title;
    $('quizErrorMessage').textContent = message;
    var link = $('quizErrorLink');
    link.textContent = linkText || 'Back to EduShare';
    link.setAttribute('href', linkHref || 'generator.html');
    show('quizErrorScreen');
  }

  function api(method, url, body) {
    var opts = { method: method, credentials: 'same-origin', headers: { 'Accept': 'application/json' } };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.success) {
          var err = new Error(data.error || 'Something went wrong. Please try again.');
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  /* ------------------------------- modal ------------------------------- */

  var modalHandlers = { ok: null, cancel: null };

  function closeModal() {
    $('examModal').classList.add('hidden');
  }

  function openModal(opts) {
    var card = $('examModal').querySelector('.exam-modal-card');
    card.classList.toggle('danger', !!opts.danger);
    $('examModalIcon').textContent = opts.icon || '!';
    $('examModalTitle').textContent = opts.title;
    $('examModalText').textContent = opts.text;
    $('examModalOk').textContent = opts.okText || 'OK';
    var cancel = $('examModalCancel');
    cancel.textContent = opts.cancelText || 'Cancel';
    cancel.classList.toggle('hidden', !opts.cancelText);
    modalHandlers.ok = opts.onOk || null;
    modalHandlers.cancel = opts.onCancel || null;
    $('examModal').classList.remove('hidden');
    $('examModalOk').focus();
  }

  $('examModalOk').addEventListener('click', function () {
    var fn = modalHandlers.ok;
    closeModal();
    if (fn) fn();
  });
  $('examModalCancel').addEventListener('click', function () {
    var fn = modalHandlers.cancel;
    closeModal();
    if (fn) fn();
  });

  /* ------------------------------- timer ------------------------------- */

  function remainingMs() {
    return state.deadline - (Date.now() + state.clockOffset);
  }

  function formatClock(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var mm = (m < 10 ? '0' : '') + m;
    var ss = (s < 10 ? '0' : '') + s;
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function tick() {
    var ms = remainingMs();
    $('timerText').textContent = formatClock(ms);
    $('timerPill').classList.toggle('low', ms <= 60 * 1000);
    if (ms <= 0 && state.active && !state.submitting) {
      submitQuiz('timeout');
    }
  }

  function startTimer() {
    stopTimer();
    tick();
    state.timerId = setInterval(tick, 500);
  }

  function stopTimer() {
    if (state.timerId) clearInterval(state.timerId);
    state.timerId = null;
  }

  /* --------------------------- question display --------------------------- */

  function answeredCount() {
    return state.questions.filter(function (q) { return state.answers[q.id]; }).length;
  }

  function updateNav() {
    var n = state.questions.length;
    var i = state.index;
    var cards = $('questions').querySelectorAll('.q-card');
    Array.prototype.forEach.call(cards, function (c, k) {
      c.classList.toggle('active-q', k === i);
      c.classList.toggle('hidden-q', k !== i);
    });
    $('questionStepText').textContent = 'Question ' + (i + 1) + ' of ' + n;
    var pct = Math.round(((i + 1) / n) * 100);
    $('questionProgressPct').textContent = pct + '%';
    $('quizProgressBar').style.width = pct + '%';
    $('prevQuestionBtn').classList.toggle('hidden', i === 0);
    $('nextQuestionBtn').classList.toggle('hidden', i === n - 1);
    $('submitAnswersBtn').classList.toggle('hidden', i !== n - 1);

    Array.prototype.forEach.call($('questionNav').querySelectorAll('button'), function (b, k) {
      b.classList.toggle('current', k === i);
      b.classList.toggle('answered', !!state.answers[state.questions[k].id]);
      b.setAttribute('aria-current', k === i ? 'true' : 'false');
    });
  }

  function goTo(i) {
    if (i < 0 || i >= state.questions.length) return;
    state.index = i;
    updateNav();
  }

  function renderQuestions() {
    var box = $('questions');
    var nav = $('questionNav');
    box.textContent = '';
    nav.textContent = '';
    state.index = 0;

    state.questions.forEach(function (q, i) {
      var card = el('div', 'q-card ' + (i === 0 ? 'active-q' : 'hidden-q'));
      card.setAttribute('role', 'group');
      card.id = 'qcard' + i;

      var num = el('div', 'q-num', 'Question ' + (i + 1) + ' of ' + state.questions.length);
      num.id = 'qh' + i;
      card.setAttribute('aria-labelledby', num.id);

      var txt = el('p', 'q-text', q.question);
      var len = q.question.length;
      txt.classList.add(len > 180 ? 'q-text-long' : len > 100 ? 'q-text-medium' : 'q-text-short');

      var opts = el('div', 'q-opts');
      q.choices.forEach(function (choice, j) {
        var lab = el('label', 'q-opt');
        var inp = document.createElement('input');
        inp.type = 'radio';
        inp.name = 'q' + i;
        inp.value = String(j);
        var sp = el('span', null, String.fromCharCode(65 + j) + '. ' + choice);
        if (choice.length > 150) lab.classList.add('q-opt-long');
        lab.appendChild(inp);
        lab.appendChild(sp);

        if (state.answers[q.id] === choice) {
          inp.checked = true;
          lab.classList.add('selected');
        }

        inp.addEventListener('change', function () {
          Array.prototype.forEach.call(opts.querySelectorAll('.q-opt'), function (b) { b.classList.remove('selected'); });
          if (inp.checked) {
            lab.classList.add('selected');
            state.answers[q.id] = choice;
            updateNav();
            queueSave();
          }
        });
        opts.appendChild(lab);
      });

      card.appendChild(num);
      card.appendChild(txt);
      card.appendChild(opts);
      box.appendChild(card);

      var chip = el('button', null, String(i + 1));
      chip.type = 'button';
      chip.setAttribute('aria-label', 'Go to question ' + (i + 1));
      chip.addEventListener('click', function () { goTo(i); });
      nav.appendChild(chip);
    });

    updateNav();
  }

  /* ------------------------------ autosave ------------------------------ */

  function queueSave() {
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveNow, 700);
  }

  function saveNow() {
    state.saveTimer = null;
    if (!state.active || state.submitting || !state.attemptId) return;
    api('PUT', '/api/quizzes/attempts/' + state.attemptId + '/answers', { answers: state.answers })
      .then(function (data) {
        if (data.state === 'completed') finishFromServer(data.result);
      })
      .catch(function () { /* the answers are sent again with the next save or on submit */ });
  }

  /* ------------------------------ exam mode ------------------------------ */

  function pageIsAttended() {
    return document.visibilityState === 'visible' && document.hasFocus();
  }

  function maybeShowWarning() {
    if (!state.pendingWarning || !state.active || state.submitting || !pageIsAttended()) return;
    var w = state.pendingWarning;
    state.pendingWarning = null;
    var left = Math.max(0, w.max - w.violations);
    openModal({
      danger: true,
      icon: '⚠',
      title: w.fullscreen ? 'Fullscreen exited' : 'Warning!',
      text: (w.fullscreen
        ? 'WARNING! You have exited fullscreen mode. Please return to fullscreen to continue your examination.'
        : 'Warning! You have switched tabs or left the quiz window. This activity has been recorded.') + '\n\n' +
        'Violation ' + w.violations + ' of ' + w.max + '. ' +
        (left === 1
          ? 'One more violation and your quiz will be submitted automatically.'
          : 'Your quiz will be submitted automatically after ' + left + ' more violations.'),
      okText: w.fullscreen ? 'Return to Fullscreen' : 'Continue Quiz',
      onOk: w.fullscreen ? requestFs : null
    });
  }

  function updateViolationPill() {
    var pill = $('violationPill');
    pill.textContent = 'Violations: ' + state.violations + ' / ' + state.maxViolations;
    pill.classList.toggle('danger', state.violations > 0);
  }

  function recordViolation(type) {
    state.lastViolationAt = Date.now();
    api('POST', '/api/quizzes/attempts/' + state.attemptId + '/violation', { type: type, answers: state.answers })
      .then(function (data) {
        if (data.state === 'completed') {
          finishFromServer(data.result);
          return;
        }
        state.violations = data.violations;
        state.maxViolations = data.maxViolations;
        updateViolationPill();
        state.pendingWarning = { violations: data.violations, max: data.maxViolations, fullscreen: type === 'fullscreen-exit' };
        maybeShowWarning();
      })
      .catch(function () {
        // Even if the report could not be sent, still warn the student
        state.violations += 1;
        updateViolationPill();
        state.pendingWarning = { violations: state.violations, max: state.maxViolations, fullscreen: type === 'fullscreen-exit' };
        maybeShowWarning();
      });
  }

  // One "away episode" (tab switch, Alt+Tab, clicking another window...) is counted once,
  // however many blur / visibilitychange events the browser fires for it.
  function userLeft(type) {
    if (!state.active || state.submitting || state.awayActive) return;
    state.awayActive = true;
    recordViolation(type);
  }

  function userReturned() {
    if (!pageIsAttended()) return;
    state.awayActive = false;
    maybeShowWarning();
  }

  function onVisibility() {
    if (document.visibilityState === 'hidden') userLeft('tab-hidden');
    else userReturned();
  }

  function onBeforeUnload(e) {
    if (!state.active || state.submitting) return;
    e.preventDefault();
    e.returnValue = '';
    return '';
  }

  function enableMonitoring() {
    state.awayActive = false;
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', userReturned);
    window.addEventListener('beforeunload', onBeforeUnload);
  }

  function onBlur() { userLeft('window-blur'); }

  function disableMonitoring() {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('focus', userReturned);
    window.removeEventListener('beforeunload', onBeforeUnload);
  }

  /* ----------------- automatic fullscreen (Fullscreen API) ----------------- */
  // Requested directly from the Start Quiz click (browsers require a user gesture).
  // Leaving fullscreen during the quiz is recorded as a violation by the exam-mode system above.

  var fsEntered = false;

  function fsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function requestFs() {
    var target = $('quizContainer');
    var fn = target.requestFullscreen || target.webkitRequestFullscreen;
    if (!fn) return; // not supported (for example iPhone Safari): the quiz works without it
    try {
      var p = fn.call(target);
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  function leaveFs() {
    fsEntered = false;
    var fn = document.exitFullscreen || document.webkitExitFullscreen;
    if (!fsElement() || !fn) return;
    try {
      var p = fn.call(document);
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  function onFullscreenChange() {
    if (fsElement()) {
      fsEntered = true;
      return;
    }
    var wasFullscreen = fsEntered;
    fsEntered = false;
    if (!wasFullscreen || !state.active || state.submitting) return;
    if (Date.now() - state.lastViolationAt < 800) return; // same event already counted
    recordViolation('fullscreen-exit');
  }

  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  /* --------------------------- start / resume --------------------------- */

  function beginAttempt(attempt, quizInfo, resumed) {
    state.attemptId = attempt.id;
    state.questions = attempt.questions;
    state.answers = Object.assign({}, attempt.answers);
    state.deadline = attempt.deadline;
    state.clockOffset = attempt.serverNow - Date.now();
    state.violations = attempt.violations;
    state.maxViolations = attempt.maxViolations;
    state.submitting = false;
    state.pendingWarning = null;

    $('activeQuizTitle').textContent = quizInfo.title;
    $('activeQuizMeta').textContent = (state.user.fullName || state.user.email) + ' · ' + quizInfo.topic;
    updateViolationPill();
    renderQuestions();
    show('activeQuizScreen');

    state.active = true;
    startTimer();
    enableMonitoring();

    if (resumed) {
      openModal({
        danger: true,
        icon: '⚠',
        title: 'Quiz resumed',
        text: 'You reloaded or reopened this quiz page. This activity has been recorded as a violation (' +
          state.violations + ' of ' + state.maxViolations + '). Your saved answers were restored and the timer kept running.',
        okText: 'Continue Quiz'
      });
    }
  }

  function startQuiz() {
    var btn = $('startQuizBtn');
    btn.disabled = true;
    requestFs(); // must run inside the click handler
    $('startStatus').textContent = 'Starting…';
    api('POST', '/api/quizzes/shared/' + encodeURIComponent(code) + '/start').then(function (data) {
      $('startStatus').textContent = '';
      if (data.state === 'completed') {
        showResults(data.result, { already: !!data.alreadySubmitted });
      } else {
        beginAttempt(data.attempt, data.quiz, !!data.resumed);
      }
    }).catch(function (err) {
      leaveFs();
      $('startStatus').textContent = err.message;
      $('startStatus').className = 'status error';
    }).then(function () {
      btn.disabled = false;
    });
  }

  /* ------------------------------ submitting ------------------------------ */

  function finishActive() {
    state.active = false;
    state.submitting = true;
    stopTimer();
    disableMonitoring();
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    closeModal();
  }

  function finishFromServer(result) {
    if (!state.active && state.submitting) return;
    finishActive();
    showResults(result, {});
  }

  function submitQuiz(reason) {
    if (state.submitting || !state.active) return;
    state.submitting = true;
    stopTimer();
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    closeModal();

    var btn = $('submitAnswersBtn');
    btn.disabled = true;

    api('POST', '/api/quizzes/attempts/' + state.attemptId + '/submit', { answers: state.answers, reason: reason })
      .then(function (data) {
        state.active = false;
        disableMonitoring();
        btn.disabled = false;
        showResults(data.result, {});
      })
      .catch(function (err) {
        btn.disabled = false;
        state.submitting = false;
        if (state.active) startTimer();
        openModal({
          danger: true,
          icon: '!',
          title: 'Could not submit',
          text: err.message + ' Your answers are still here. Please try again.',
          okText: 'Try Again',
          onOk: function () { submitQuiz(reason); }
        });
      });
  }

  function confirmSubmit() {
    if (state.submitting || !state.active) return;
    var left = state.questions.length - answeredCount();
    openModal({
      icon: '?',
      title: 'Submit your quiz?',
      text: (left > 0
        ? 'You have ' + left + ' unanswered ' + (left === 1 ? 'question' : 'questions') + '. '
        : 'You answered every question. ') +
        'After you submit you cannot change your answers.',
      okText: 'Submit Quiz',
      cancelText: 'Keep Working',
      onOk: function () { submitQuiz('manual'); }
    });
  }

  /* -------------------------------- results -------------------------------- */

  function showResults(result, opts) {
    opts = opts || {};
    state.active = false;
    state.submitting = true;
    stopTimer();
    disableMonitoring();
    leaveFs(); // quiz is over: exit fullscreen before showing the results

    var notice = $('resultNotice');
    var msg = '';
    if (opts.already) msg = 'You already submitted this quiz. This is your saved result.';
    else if (result.submitReason === 'violations') {
      msg = 'Your quiz was submitted automatically because you reached the maximum of ' + result.maxViolations +
        ' violations (switching tabs or leaving the quiz window).';
    } else if (result.submitReason === 'timeout') {
      msg = 'Time ran out, so your quiz was submitted automatically.';
    }
    notice.textContent = msg;
    notice.classList.toggle('hidden', !msg);

    $('scoreBox').textContent = 'Final Score: ' + result.score + ' / ' + result.total + ' (' + result.percent + '%). ' +
      (result.passed ? 'Passed ✓' : 'Did not reach the passing score of ' + result.passingScore + '%.');

    var sum = $('resultSummary');
    sum.textContent = '';
    [['Quiz', result.title], ['Score', result.score + ' / ' + result.total], ['Percentage', result.percent + '%'],
      ['Passing score', result.passingScore + '%'], ['Result', result.passed ? 'Passed' : 'Not passed'],
      ['Violations', result.violations + ' / ' + result.maxViolations]].forEach(function (pair) {
      var chip = el('span', null, pair[0] + ' ');
      chip.appendChild(el('strong', null, pair[1]));
      sum.appendChild(chip);
    });

    var box = $('reviewedQuestions');
    box.textContent = '';
    result.review.forEach(function (r) {
      var card = el('div', 'q-card ' + (r.correct ? 'right' : 'wrong'));
      card.appendChild(el('div', 'q-num', 'Question ' + r.number + ' of ' + result.review.length));
      var txt = el('p', 'q-text', r.question);
      var len = r.question.length;
      txt.classList.add(len > 180 ? 'q-text-long' : len > 100 ? 'q-text-medium' : 'q-text-short');
      card.appendChild(txt);

      var opts2 = el('div', 'q-opts');
      r.choices.forEach(function (choice, j) {
        var lab = el('div', 'q-opt');
        var isCorrect = choice === r.correctAnswer;
        var isMine = choice === r.yourAnswer;
        if (isCorrect) lab.classList.add('is-correct');
        else if (isMine) lab.classList.add('is-wrong');
        var marker = el('span', null, isCorrect ? '✓ ' : (isMine ? '✗ ' : '○ '));
        marker.style.fontWeight = '700';
        marker.style.marginRight = '8px';
        lab.appendChild(marker);
        lab.appendChild(el('span', null, String.fromCharCode(65 + j) + '. ' + choice));
        opts2.appendChild(lab);
      });
      card.appendChild(opts2);
      card.appendChild(el('p', 'q-explain', r.correct
        ? '✓ Correct.'
        : (r.yourAnswer === null ? '✗ Not answered. ' : '✗ Incorrect. ') + 'Correct answer: ' + r.correctAnswer));
      box.appendChild(card);
    });

    show('quizResultsScreen');
  }

  /* ----------------------------------- init ----------------------------------- */

  function populatePreQuiz(info, status) {
    $('preQuizTitle').textContent = info.title;
    $('preQuizSubtitle').textContent = info.topic + ' · Teacher: ' + info.teacher;
    $('specCount').textContent = String(info.questionCount);
    $('specTime').textContent = info.timeLimit + (info.timeLimit === 1 ? ' minute' : ' minutes');
    $('specPassing').textContent = info.passingScore + '%';
    $('specStudent').textContent = state.user.fullName || state.user.email;
    $('specViolations').textContent = String(info.maxViolations);

    var note = $('retakeNote');
    if (status.inProgress) {
      note.textContent = 'You have an unfinished attempt. Resuming it restores your saved answers, the timer has kept running, and resuming counts as a violation.';
    } else if (status.completed && info.allowRetake) {
      note.textContent = 'You already took this quiz. Your teacher allows retakes, so this will be a new attempt.';
    } else {
      note.textContent = info.allowRetake
        ? 'Your teacher allows retakes of this quiz.'
        : 'You can submit this quiz only once.';
    }

    $('startQuizBtn').textContent = status.inProgress ? '▶ Resume Quiz'
      : (status.completed ? '▶ Retake Quiz' : '▶ Start Quiz');
  }

  function init() {
    if (!/^[A-Za-z0-9_-]{32}$/.test(code)) {
      showError('Invalid Quiz Link', 'This quiz link is incomplete or not valid. Please ask your teacher for the correct link.');
      return;
    }

    fetch('/api/auth/me', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .catch(function () { return null; })
      .then(function (me) {
        if (!me || !me.authenticated || !me.user) {
          showError('Please Log In', 'Log in with your Student Account first, then open your teacher\'s quiz link again.', 'Go to Login', 'index.html');
          return null;
        }
        state.user = me.user;
        var role = me.user.role === 'teacher' ? 'Teacher' : 'Student';
        $('signedInAs').textContent = (me.user.fullName || me.user.email) + ' (' + role + ')';
        if (me.user.role !== 'student') {
          showError('Student Accounts Only', 'Quiz links can only be taken by students. You can manage your quizzes and see student results from the Quiz tab on your dashboard.');
          return null;
        }
        return api('GET', '/api/quizzes/shared/' + encodeURIComponent(code));
      })
      .then(function (data) {
        if (!data) return;
        state.quiz = data.quiz;
        if (data.status.completed && !data.quiz.allowRetake && !data.status.inProgress) {
          // One submission only: show the saved result instead of a new attempt
          return api('POST', '/api/quizzes/shared/' + encodeURIComponent(code) + '/start').then(function (started) {
            showResults(started.result, { already: true });
          });
        }
        populatePreQuiz(data.quiz, data.status);
        show('preQuizScreen');
      })
      .catch(function (err) {
        showError('Quiz Not Available', err.message || 'This quiz could not be loaded.');
      });
  }

  $('startQuizBtn').addEventListener('click', startQuiz);
  $('prevQuestionBtn').addEventListener('click', function () { goTo(state.index - 1); });
  $('nextQuestionBtn').addEventListener('click', function () { goTo(state.index + 1); });
  $('submitEarlyBtn').addEventListener('click', confirmSubmit);
  $('quizForm').addEventListener('submit', function (e) {
    e.preventDefault();
    confirmSubmit();
  });

  init();
})();
