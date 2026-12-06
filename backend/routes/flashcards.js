/**
 * EduShare Flashcard Routes
 *
 * POST   /api/flashcards              (teacher, student)  create a flashcard set, returns share link
 * GET    /api/flashcards/mine         (teacher, student)  list your own saved sets
 * GET    /api/flashcards/shared/:code (public)   read a set through its share link
 * DELETE /api/flashcards/:id          (teacher, student)  remove one of your own sets
 */

const express = require('express');
const crypto = require('crypto');
const { getDatabase, withTransaction } = require('../database/db');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

const MAX_TOPIC = 120;
const MAX_TEXT = 1000;
const MAX_CARDS = 100;
const CODE_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;

function newShareCode() {
  return crypto.randomBytes(9).toString('base64url'); // 12 URL-safe chars
}

function sharePath(code) {
  return '/flashcards.html?set=' + encodeURIComponent(code);
}

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
}

/**
 * Validates the request body. Returns { error } or { topic, cards }.
 */
function validateSet(body) {
  const topic = cleanText(body && body.topic);
  if (!topic) return { error: 'Please enter your topic.' };
  if (topic.length > MAX_TOPIC) return { error: `Topic must be ${MAX_TOPIC} characters or fewer.` };

  if (!body || !Array.isArray(body.cards) || body.cards.length === 0) {
    return { error: 'Add at least one flashcard.' };
  }
  if (body.cards.length > MAX_CARDS) {
    return { error: `A set can have at most ${MAX_CARDS} flashcards.` };
  }

  const cards = [];
  for (let i = 0; i < body.cards.length; i++) {
    const raw = body.cards[i] || {};
    const definition = cleanText(raw.definition);
    const answer = cleanText(raw.answer);
    if (!definition || !answer) {
      return { error: `Flashcard ${i + 1}: both Definition and Correct Answer are required.` };
    }
    if (definition.length > MAX_TEXT || answer.length > MAX_TEXT) {
      return { error: `Flashcard ${i + 1}: text must be ${MAX_TEXT} characters or fewer.` };
    }
    cards.push({ definition, answer });
  }

  return { topic, cards };
}

router.post('/', authenticate, requireRole(['teacher', 'student']), async (req, res) => {
  try {
    const result = validateSet(req.body);
    if (result.error) {
      return res.status(400).json({ success: false, error: result.error });
    }

    const { topic, cards } = result;
    const now = Date.now();

    const created = await withTransaction(async (tx) => {
      const shareCode = newShareCode();
      const inserted = await tx.prepare(
        'INSERT INTO flashcard_sets (share_code, owner_id, topic, created_at) VALUES (?, ?, ?, ?) RETURNING id'
      ).run(shareCode, req.user.id, topic, now);
      const setId = inserted.lastInsertRowid;

      for (let i = 0; i < cards.length; i++) {
        await tx.prepare(
          'INSERT INTO flashcards (set_id, position, definition, answer) VALUES (?, ?, ?, ?)'
        ).run(setId, i, cards[i].definition, cards[i].answer);
      }
      return { id: Number(setId), shareCode };
    });

    return res.status(201).json({
      success: true,
      set: {
        id: created.id,
        topic,
        cardCount: cards.length,
        shareCode: created.shareCode,
        sharePath: sharePath(created.shareCode),
        createdAt: now
      }
    });
  } catch (err) {
    console.error('[EduShare Flashcards] create failed:', err);
    return res.status(500).json({ success: false, error: 'Could not create the flashcard set. Please try again.' });
  }
});

router.get('/mine', authenticate, requireRole(['teacher', 'student']), async (req, res) => {
  try {
    const rows = await getDatabase().prepare(`
      SELECT s.id, s.share_code, s.topic, s.created_at,
             (SELECT COUNT(*) FROM flashcards f WHERE f.set_id = s.id) AS card_count
      FROM flashcard_sets s
      WHERE s.owner_id = ?
      ORDER BY s.created_at DESC
    `).all(req.user.id);

    return res.status(200).json({
      success: true,
      sets: rows.map((r) => ({
        id: Number(r.id),
        topic: r.topic,
        cardCount: Number(r.card_count),
        shareCode: r.share_code,
        sharePath: sharePath(r.share_code),
        createdAt: Number(r.created_at)
      }))
    });
  } catch (err) {
    console.error('[EduShare Flashcards] list failed:', err);
    return res.status(500).json({ success: false, error: 'Could not load your flashcard sets.' });
  }
});

// Read-only. Only logged-in EduShare accounts (students, or the teacher) can open a shared set.
router.get('/shared/:code', authenticate, requireRole(['teacher', 'student']), async (req, res) => {
  try {
    const code = req.params.code;
    if (!CODE_PATTERN.test(code)) {
      return res.status(404).json({ success: false, error: 'Flashcard set not found.' });
    }

    const db = getDatabase();
    const set = await db.prepare(`
      SELECT s.id, s.topic, s.created_at, u.full_name AS owner_name
      FROM flashcard_sets s
      JOIN users u ON u.id = s.owner_id
      WHERE s.share_code = ?
    `).get(code);

    if (!set) {
      return res.status(404).json({ success: false, error: 'Flashcard set not found.' });
    }

    const cards = await db.prepare(
      'SELECT definition, answer FROM flashcards WHERE set_id = ? ORDER BY position ASC'
    ).all(set.id);

    return res.status(200).json({
      success: true,
      set: {
        topic: set.topic,
        createdBy: set.owner_name,
        createdAt: Number(set.created_at),
        cards: cards.map((c) => ({ definition: c.definition, answer: c.answer }))
      }
    });
  } catch (err) {
    console.error('[EduShare Flashcards] read failed:', err);
    return res.status(500).json({ success: false, error: 'Could not load this flashcard set.' });
  }
});

router.delete('/:id', authenticate, requireRole(['teacher', 'student']), async (req, res) => {
  try {
    if (!/^\d{1,12}$/.test(req.params.id)) {
      return res.status(404).json({ success: false, error: 'Flashcard set not found.' });
    }
    const setId = Number(req.params.id);

    const removed = await withTransaction(async (tx) => {
      // Only the owner may delete; cards are removed explicitly as well as by ON DELETE CASCADE
      const owned = await tx.prepare('SELECT id FROM flashcard_sets WHERE id = ? AND owner_id = ?')
        .get(setId, req.user.id);
      if (!owned) return false;
      await tx.prepare('DELETE FROM flashcards WHERE set_id = ?').run(setId);
      await tx.prepare('DELETE FROM flashcard_sets WHERE id = ? AND owner_id = ?').run(setId, req.user.id);
      return true;
    });

    if (!removed) {
      return res.status(404).json({ success: false, error: 'Flashcard set not found.' });
    }
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[EduShare Flashcards] delete failed:', err);
    return res.status(500).json({ success: false, error: 'Could not remove the flashcard set.' });
  }
});

module.exports = router;
