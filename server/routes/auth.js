// Log in, log out and "who am I": /api/login, /api/logout and /api/me.
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');

const router = express.Router();

// Checks the username and password.
router.post('/login', async (req, res) => {
  const body = req.body || {}; // an empty object when nothing was sent
  const username = body.username;
  const password = body.password;
  if (!username || !password) {
    return res.status(400).json({ error: 'Enter your username and password.' });
  }
  // Find the account with this username.
  const user = db.get(
    'SELECT UserId, FullName, PasswordHash, Role FROM AppUser WHERE Username = @username AND IsActive = 1',
    { username: String(username).trim() }
  );
  // The database has only a scrambled copy (hash) of the password.
  // bcrypt.compare checks the typed password against that copy.
  let ok = false;
  if (user) ok = await bcrypt.compare(String(password), user.PasswordHash);
  if (!ok) return res.status(401).json({ error: 'Wrong username or password.' });

  // Make a fresh session, then remember who this is. Later requests use it to know the user.
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Could not start a session.' });
    req.session.user = { id: user.UserId, fullName: user.FullName, role: user.Role };
    res.json(req.session.user);
  });
});

// Forgets the session.
router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

// The pages call this to know who is logged in.
router.get('/me', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not logged in.' });
  res.json(req.session.user);
});

module.exports = router;
