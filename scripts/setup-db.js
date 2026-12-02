// npm run setup-db
// Creates the database file (data/ximon.db) if it is missing, runs every file in db/ in order,
// and adds one test user per role. Safe to run again: it never deletes or duplicates anything.
require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const db = require('../server/db');

// One test account for each role.
const SEED_USERS = [
  { username: 'owner1', fullName: 'Test Owner', role: 'owner' },
  { username: 'foreman1', fullName: 'Test Foreman', role: 'foreman' },
  { username: 'custodian1', fullName: 'Test Warehouse Custodian', role: 'custodian' },
  { username: 'purchaser1', fullName: 'Test Purchaser', role: 'purchaser' },
  { username: 'verifier1', fullName: 'Test Delivery Verifier', role: 'verifier' },
];

// Builds the database: runs the .sql files, then adds the test accounts.
function setup(options) {
  // quiet: true means "do not print messages" (the tests use this)
  const quiet = Boolean(options && options.quiet);
  function say(text) {
    if (!quiet) console.log(text);
  }
  const seedPassword = process.env.SEED_PASSWORD || 'ximon123';

  const dir = path.join(__dirname, '..', 'db');
  const files = fs.readdirSync(dir).sort(); // run them in name order
  for (const file of files) {
    if (!file.endsWith('.sql')) continue;
    db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
    say(`Ran ${file}`);
  }

  // Passwords are saved as a bcrypt hash, never as plain text.
  // Accounts that already exist keep their old password.
  const hash = bcrypt.hashSync(seedPassword, 10);
  for (const user of SEED_USERS) {
    db.run(
      `INSERT OR IGNORE INTO AppUser (FullName, Username, PasswordHash, Role)
       VALUES (@fullName, @username, @hash, @role)`,
      { fullName: user.fullName, username: user.username, hash, role: user.role }
    );
  }
  const usernames = [];
  for (const user of SEED_USERS) usernames.push(user.username);
  say(`Test users ready: ${usernames.join(', ')}`);

  // Items that already have stock but no stock transactions get one "opening" row,
  // so the stock log always adds up to the Item list.
  const firstUser = db.get('SELECT MIN(UserId) AS id FROM AppUser').id;
  db.run(
    `INSERT INTO StockTransaction (ItemId, TxType, Quantity, CreatedBy, Note)
     SELECT i.ItemId, 'opening', i.OnHand, @userId, 'Opening balance'
     FROM Item i
     WHERE i.OnHand > 0 AND NOT EXISTS (SELECT 1 FROM StockTransaction t WHERE t.ItemId = i.ItemId)`,
    { userId: firstUser }
  );
}

module.exports = { setup };

if (require.main === module) {
  try {
    setup();
    console.log(`Setup finished. Database file: ${db.DB_FILE}`);
  } catch (err) {
    console.error('Setup failed:', err.message);
    process.exit(1);
  }
}
