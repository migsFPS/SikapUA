/* EduShare - student flashcard study page (reads a set through its share link) */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  var cards = [];
  var index = 0;

  function showError(msg) {
    $('setTitle').textContent = 'Flashcard set unavailable';
    $('setMeta').textContent = '';
    $('studyBox').classList.add('hidden');
    $('errorBox').classList.remove('hidden');
    $('errorText').textContent = msg;
  }

  function render() {
    var card = cards[index];
    $('flipCard').classList.remove('flipped');
    $('frontText').textContent = card.definition;
    $('backText').textContent = card.answer;
    $('progress').textContent = 'Card ' + (index + 1) + ' of ' + cards.length;
    $('prevBtn').disabled = index === 0;
    $('nextBtn').disabled = index === cards.length - 1;
  }

  function shuffle() {
    for (var i = cards.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = cards[i]; cards[i] = cards[j]; cards[j] = t;
    }
    index = 0;
    render();
  }

  var code = new URLSearchParams(window.location.search).get('set');
  if (!code) {
    showError('This link is missing its flashcard set code. Please ask your teacher for the link again.');
    return;
  }

  fetch('/api/flashcards/shared/' + encodeURIComponent(code), { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
    .then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (res.status === 401) {
          window.location.replace('index.html'); // flashcard links need a logged-in account
          throw new Error('Please log in to open this flashcard set.');
        }
        if (!res.ok || !body.success) {
          throw new Error(res.status === 404
            ? 'We could not find this flashcard set. Please check the link with your teacher.'
            : (body.error || 'Could not load this flashcard set.'));
        }
        return body.set;
      });
    })
    .then(function (set) {
      if (!set.cards.length) throw new Error('This flashcard set has no cards yet.');
      cards = set.cards.slice();
      document.title = 'EduShare | ' + set.topic;
      $('setTitle').textContent = set.topic;
      $('setMeta').textContent = cards.length + (cards.length === 1 ? ' flashcard' : ' flashcards') +
        ' · Shared by ' + set.createdBy;
      $('studyBox').classList.remove('hidden');
      render();
    })
    .catch(function (err) { showError(err.message); });

  $('flipCard').addEventListener('click', function () { $('flipCard').classList.toggle('flipped'); });
  $('prevBtn').addEventListener('click', function () { if (index > 0) { index--; render(); } });
  $('nextBtn').addEventListener('click', function () { if (index < cards.length - 1) { index++; render(); } });
  $('shuffleBtn').addEventListener('click', shuffle);

  document.addEventListener('keydown', function (e) {
    if (!cards.length) return;
    if (e.key === 'ArrowRight') $('nextBtn').click();
    else if (e.key === 'ArrowLeft') $('prevBtn').click();
    else if (e.key === ' ' && e.target === document.body) { e.preventDefault(); $('flipCard').click(); }
  });
})();
