// This file starts the server (npm start).
// It sets up Express, the login session, the web pages and the API routes.
require('dotenv').config({ quiet: true });
const os = require('os');
const path = require('path');
const express = require('express');
const session = require('express-session');
const db = require('./db');

// app is the web server.
const app = express();

// Reads the JSON sent by the pages. It becomes req.body.
app.use(express.json());
// Login sessions: the browser keeps a cookie, and the server remembers who it belongs to.
// The server keeps this in memory, so everyone has to log in again after a restart.
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
    resave: false,
    saveUninitialized: false,
    // httpOnly: page scripts cannot read the cookie. It lasts 8 hours.
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: 8 * 60 * 60 * 1000 },
  })
);

// Bootstrap is served from node_modules so the app works without internet at the demo.
app.use('/vendor/bootstrap', express.static(path.join(__dirname, '..', 'node_modules', 'bootstrap', 'dist')));
// Sends the HTML, CSS and JavaScript files in public/ to the browser.
app.use(express.static(path.join(__dirname, '..', 'public')));

// Routes: addresses starting with the text on the left are handled by the file on the right.
app.use('/api/health', require('./routes/health'));
app.use('/api', require('./routes/auth'));
// Module routes: one file per module, each checking the role first.
app.use('/api/projects', require('./routes/projects'));
app.use('/api/items', require('./routes/items'));
app.use('/api/requisitions', require('./routes/requisitions'));
app.use('/api/slips', require('./routes/slips'));
app.use('/api/purchasing', require('./routes/purchasing'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/delivery', require('./routes/delivery'));

// Turns a thrown HttpError (400, 403, 404, 409) into a JSON message. Anything else is a 500.
// Express knows this is the error handler because it takes four inputs, with err first.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (db.isUniqueError(err)) return res.status(409).json({ error: 'That record already exists.' });
  console.error(err);
  res.status(500).json({ error: 'Server error. Please try again.' });
});

// The tests use app from here without starting the real server.
module.exports = app;

// This part runs only when the file is started directly (npm start), not when a test loads it.
if (require.main === module) {
  if (!process.env.SESSION_SECRET) {
    console.warn('Warning: SESSION_SECRET is not set in .env, so a built-in secret is used. Set a long random text before real use.');
  }
  const port = Number(process.env.PORT || 3000);
  // '0.0.0.0' lets other devices on the same Wi-Fi open the system.
  app.listen(port, '0.0.0.0', () => {
    require('./services/delivery').alertLateDeliveries();
    console.log(`Ximon system running on http://localhost:${port}`);
    // Prints this computer's network address, to type on a phone.
    for (const list of Object.values(os.networkInterfaces())) {
      for (const net of list || []) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`Open on a phone (same Wi-Fi): http://${net.address}:${port}`);
        }
      }
    }
  });
}
