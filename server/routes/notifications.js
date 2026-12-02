// Notification addresses (/api/notifications). Each person only gets their own.
const express = require('express');
const { requireLogin } = require('../auth');
const { parseId } = require('../services/errors');
const notes = require('../services/notifications');

const router = express.Router();

// A light call the top bar makes every 30 seconds.
router.get('/count', requireLogin, (req, res) => {
  res.json({ unread: notes.unreadCount(req.session.user.id) });
});

// The newest notifications, and how many are unread.
router.get('/', requireLogin, (req, res) => {
  const userId = req.session.user.id;
  res.json({ unread: notes.unreadCount(userId), items: notes.listFor(userId) });
});

// Mark all as read.
router.post('/read-all', requireLogin, (req, res) => {
  res.json(notes.markAllRead(req.session.user.id));
});

// Mark one as read.
router.post('/:id/read', requireLogin, (req, res) => {
  notes.markRead(req.session.user.id, parseId(req.params.id));
  res.json({ ok: true });
});

module.exports = router;
