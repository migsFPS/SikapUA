/* =====================================================================
   EduShare - Teacher Flashcard Creator (flashcards-teacher.js)
   Manual definition / correct-answer rows, "Add More", "Create Set",
   shareable link with copy, and a list of previously saved sets.
   ===================================================================== */
(function () {
  'use strict';

  var area = document.getElementById('flashcardArea');
  if (!area) return;

  var MAX_CARDS = 100;
  var rowsEl = document.getElementById('flashRows');
  var topicEl = document.getElementById('flashTopic');
  var statusEl = document.getElementById('flashStatus');
  var createBtn = document.getElementById('createSetBtn');
  var addBtn = document.getElementById('addMoreBtn');
  var linkBox = document.getElementById('flashLinkBox');
  var linkInput = document.getElementById('flashLinkInput');
  var openAnchor = document.getElementById('openLinkAnchor');
  var copyBtn = document.getElementById('copyLinkBtn');
  var savedBox = document.getElementById('savedSetsBox');
  var savedList = document.getElementById('savedSetsList');
  var rowCounter = 0;
  var busy = false;

  function setStatus(msg, kind) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (kind ? ' ' + kind : '');
  }

  function absoluteLink(path) {
    return window.location.origin + path;
  }

  /* ---------------------------- card rows ---------------------------- */

  function renumber() {
    var rows = rowsEl.querySelectorAll('.flash-row');
    Array.prototype.forEach.call(rows, function (row, i) {
      row.querySelector('.flash-row-head strong').textContent = 'Flashcard ' + (i + 1);
      row.querySelector('.flash-remove').classList.toggle('hidden', rows.length === 1);
    });
    addBtn.disabled = rows.length >= MAX_CARDS;
  }

  function addRow(focus) {
    if (rowsEl.children.length >= MAX_CARDS) {
      setStatus('A set can have at most ' + MAX_CARDS + ' flashcards.', 'error');
      return;
    }
    rowCounter++;
    var id = rowCounter;

    var row = document.createElement('div');
    row.className = 'flash-row';

    var head = document.createElement('div');
    head.className = 'flash-row-head';
    var title = document.createElement('strong');
    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'flash-remove';
    remove.textContent = 'Remove';
    remove.addEventListener('click', function () {
      row.remove();
      renumber();
    });
    head.appendChild(title);
    head.appendChild(remove);

    var fields = document.createElement('div');
    fields.className = 'flash-fields';

    var defWrap = document.createElement('div');
    var defLabel = document.createElement('label');
    defLabel.textContent = 'Definition';
    defLabel.setAttribute('for', 'flashDefinition-' + id);
    var def = document.createElement('textarea');
    def.id = 'flashDefinition-' + id;
    def.className = 'flash-definition';
    def.maxLength = 1000;
    def.placeholder = 'Enter the meaning or explanation of the term';
    defWrap.appendChild(defLabel);
    defWrap.appendChild(def);

    var ansWrap = document.createElement('div');
    var ansLabel = document.createElement('label');
    ansLabel.textContent = 'Correct Answer';
    ansLabel.setAttribute('for', 'flashAnswer-' + id);
    var ans = document.createElement('input');
    ans.type = 'text';
    ans.id = 'flashAnswer-' + id;
    ans.className = 'flash-answer';
    ans.maxLength = 1000;
    ans.placeholder = 'Enter the correct answer';
    ansWrap.appendChild(ansLabel);
    ansWrap.appendChild(ans);

    [def, ans].forEach(function (el) {
      el.addEventListener('input', function () { row.classList.remove('invalid'); });
    });

    fields.appendChild(defWrap);
    fields.appendChild(ansWrap);
    row.appendChild(head);
    row.appendChild(fields);
    rowsEl.appendChild(row);
    renumber();
    if (focus) def.focus();
  }

  function resetForm() {
    rowsEl.textContent = '';
    topicEl.value = '';
    addRow(false);
  }

  /* --------------------------- validation --------------------------- */

  // Completely empty rows are skipped; half-filled rows are errors.
  function collect() {
    var topic = topicEl.value.trim();
    var cards = [];
    var problems = 0;

    Array.prototype.forEach.call(rowsEl.querySelectorAll('.flash-row'), function (row) {
      var d = row.querySelector('.flash-definition').value.trim();
      var a = row.querySelector('.flash-answer').value.trim();
      row.classList.remove('invalid');
      if (!d && !a) return;
      if (!d || !a) {
        row.classList.add('invalid');
        problems++;
        return;
      }
      cards.push({ definition: d, answer: a });
    });

    if (!topic) return { error: 'Please enter your topic.' };
    if (problems) return { error: 'Each flashcard needs both a Definition and a Correct Answer.' };
    if (!cards.length) return { error: 'Add at least one flashcard with a Definition and a Correct Answer.' };
    return { topic: topic, cards: cards };
  }

  /* ------------------------------ create ------------------------------ */

  function createSet() {
    if (busy) return;
    var data = collect();
    if (data.error) {
      setStatus(data.error, 'error');
      if (!topicEl.value.trim()) topicEl.focus();
      return;
    }

    busy = true;
    createBtn.disabled = true;
    createBtn.textContent = 'Creating…';
    setStatus('Saving your flashcard set…', 'info');

    fetch('/api/flashcards', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ topic: data.topic, cards: data.cards })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (res.status === 401) {
          window.location.replace('index.html');
          throw new Error('Please log in again.');
        }
        if (!res.ok || !body.success) {
          throw new Error(body.error || 'Could not create the flashcard set.');
        }
        return body.set;
      });
    }).then(function (set) {
      var link = absoluteLink(set.sharePath);
      linkInput.value = link;
      openAnchor.href = link;
      linkBox.classList.remove('hidden');
      copyBtn.textContent = 'Copy';
      setStatus('✦ Flashcard set “' + set.topic + '” created with ' + set.cardCount +
        (set.cardCount === 1 ? ' card.' : ' cards.'), 'ok');
      resetForm();
      loadSaved();
    }).catch(function (err) {
      setStatus(err.message || 'Something went wrong. Please try again.', 'error');
    }).then(function () {
      busy = false;
      createBtn.disabled = false;
      createBtn.textContent = 'Create Set';
    });
  }

  /* ------------------------------- copy ------------------------------- */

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

  /* --------------------------- saved sets list --------------------------- */

  function removeSet(set, btn) {
    if (!window.confirm('Remove the flashcard set "' + set.topic + '"?\n\nIts share link will stop working for students. This cannot be undone.')) return;
    btn.disabled = true;
    btn.textContent = 'Removing…';

    fetch('/api/flashcards/' + encodeURIComponent(set.id), {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (res.status === 401) { window.location.replace('index.html'); throw new Error('Please log in again.'); }
        if (!res.ok || !body.success) throw new Error(body.error || 'Could not remove the flashcard set.');
      });
    }).then(function () {
      // Hide the just-created link if it belonged to the removed set
      if (linkInput.value.indexOf('set=' + encodeURIComponent(set.shareCode)) !== -1) {
        linkBox.classList.add('hidden');
        linkInput.value = '';
      }
      setStatus('Flashcard set “' + set.topic + '” was removed.', 'ok');
      loadSaved();
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = 'Remove';
      setStatus(err.message || 'Could not remove the flashcard set.', 'error');
    });
  }

  function loadSaved() {
    fetch('/api/flashcards/mine', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (body) {
        if (!body || !body.success) return;
        savedList.textContent = '';
        savedBox.classList.toggle('hidden', body.sets.length === 0);
        body.sets.forEach(function (set) {
          var li = document.createElement('li');
          var meta = document.createElement('div');
          meta.className = 'meta';
          var name = document.createElement('strong');
          name.textContent = set.topic;
          var info = document.createElement('small');
          info.textContent = set.cardCount + (set.cardCount === 1 ? ' card' : ' cards') +
            ' · ' + new Date(set.createdAt).toLocaleDateString();
          meta.appendChild(name);
          meta.appendChild(info);

          var actions = document.createElement('div');
          actions.className = 'actions';
          var copy = document.createElement('button');
          copy.type = 'button';
          copy.textContent = 'Copy link';
          copy.addEventListener('click', function () {
            copyText(absoluteLink(set.sharePath), function (ok) {
              flashButton(copy, ok ? 'Copied!' : 'Press Ctrl+C');
            });
          });
          var open = document.createElement('a');
          open.href = set.sharePath;
          open.textContent = 'Open';
          var remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'flash-set-remove';
          remove.textContent = 'Remove';
          remove.addEventListener('click', function () { removeSet(set, remove); });
          actions.appendChild(copy);
          actions.appendChild(open);
          actions.appendChild(remove);

          li.appendChild(meta);
          li.appendChild(actions);
          savedList.appendChild(li);
        });
      })
      .catch(function () {});
  }

  /* ------------------------------- init ------------------------------- */

  addBtn.addEventListener('click', function () { addRow(true); });
  createBtn.addEventListener('click', createSet);
  copyBtn.addEventListener('click', function () {
    copyText(linkInput.value, function (ok) {
      if (!ok) { linkInput.focus(); linkInput.select(); }
      flashButton(copyBtn, ok ? 'Copied!' : 'Press Ctrl+C');
    });
  });
  linkInput.addEventListener('focus', function () { linkInput.select(); });

  addRow(false);

  // Teachers and students may list their own saved sets; wait until the page knows the role.
  function whenTeacher() {
    var role = document.body.getAttribute('data-role');
    if (role === 'teacher' || role === 'student') {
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
