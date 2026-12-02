// Low-stock alert: the owner and every purchaser are told once when Available drops to the reorder point.
// Real database, real SQL. The purchasing handoff is replaced by a stub, so only the low-stock alerts are counted.
// Every test makes its own item, so the tests do not depend on each other or on the sample stock.
const test = require('node:test');
const assert = require('node:assert');

const handoffPath = require.resolve('../server/services/handoff');
let handoffShouldFail = false;
require.cache[handoffPath] = {
  id: handoffPath, filename: handoffPath, loaded: true,
  exports: { createPurchaseRequisition: () => { if (handoffShouldFail) throw new Error('purchasing is broken'); return null; } },
};

const { db, user, item, itemId, rfBody } = require('./helpers');
const rf = require('../server/services/requisitions');
const { adjustStock } = require('../server/services/adjustments');
const notes = require('../server/services/notifications');

// a second active purchaser, and one who is switched off, to check who is told
db.run(`INSERT INTO AppUser (FullName, Username, PasswordHash, Role) VALUES ('Second Purchaser', 'purchaser2', 'x', 'purchaser')`);
db.run(`INSERT INTO AppUser (FullName, Username, PasswordHash, Role, IsActive) VALUES ('Gone Purchaser', 'purchaser3', 'x', 'purchaser', 0)`);

const foreman = user('foreman1');
const owner = user('owner1');
const custodian = user('custodian1');

let counter = 0;
function makeItem(onHand, reorderPoint, isActive = 1) {
  const code = `LOW-${++counter}`;
  db.run(
    `INSERT INTO Item (Code, Description, Unit, OnHand, ReorderPoint, IsActive) VALUES (@code, 'Test item', 'pc', @onHand, @reorderPoint, @isActive)`,
    { code, onHand, reorderPoint, isActive }
  );
  return code;
}
const approve = (code, quantity) => {
  const { id } = rf.createRequisition(foreman, rfBody([[code, quantity]]));
  return { id, ...rf.approveRequisition(owner, id) };
};
const adjust = (code, counted) => adjustStock({ itemId: itemId(code), counted, reason: 'Recount', userId: custodian.id });
const alertsFor = (username, code) => notes.listFor(user(username).id, 500)
  .filter((n) => n.Message.startsWith(`${code} is low:`)).map((n) => ({ ...n }));
const alertCount = (code) => ['owner1', 'purchaser1', 'purchaser2'].map((who) => alertsFor(who, code).length);

test('approving an RF that brings Available down to the reorder point tells the owner and every purchaser, once each', () => {
  const code = makeItem(10, 2);
  approve(code, 8); // Available 10 - 8 = 2, exactly the reorder point
  for (const who of ['owner1', 'purchaser1', 'purchaser2']) {
    const found = alertsFor(who, code);
    assert.strictEqual(found.length, 1, `${who} gets one alert`);
    assert.strictEqual(found[0].Message, `${code} is low: Available is 2, at or below its reorder point of 2.`);
    assert.strictEqual(found[0].LinkUrl, '/items.html');
    assert.strictEqual(found[0].IsRead, 0);
  }
  for (const who of ['purchaser3', 'foreman1', 'custodian1', 'verifier1']) {
    assert.strictEqual(alertsFor(who, code).length, 0, `${who} is not told`);
  }
});

test('one unit above the reorder point is quiet, and reaching it alerts', () => {
  const code = makeItem(10, 2);
  approve(code, 7); // Available 3
  assert.deepStrictEqual(alertCount(code), [0, 0, 0]);
  approve(code, 1); // Available 2
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);
});

test('decimals: Available 2.5 against a reorder point of 2.5', () => {
  const code = makeItem(10, 2.5);
  approve(code, 7.4); // Available 2.6
  assert.deepStrictEqual(alertCount(code), [0, 0, 0]);
  approve(code, 0.1); // Available 2.5
  assert.strictEqual(alertsFor('owner1', code)[0].Message, `${code} is low: Available is 2.5, at or below its reorder point of 2.5.`);
});

test('an item that is already Low is not announced again, but it alerts again after stock is brought back up and drops again', () => {
  const code = makeItem(10, 2);
  approve(code, 9); // Available 1: alert
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);
  approve(code, 1); // Available 0: still Low, no second alert
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);

  adjust(code, 30); // Available 20: raising stock never alerts
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);
  approve(code, 18); // Available 2: dropped again
  assert.deepStrictEqual(alertCount(code), [2, 2, 2]);
});

test('a shortage: what is there is reserved, Available reaches 0, the alert goes out and the RF is still approved', () => {
  const code = makeItem(5, 2);
  const out = approve(code, 8); // reserves 5, 3 are short
  assert.strictEqual(out.status, 'approved');
  assert.strictEqual(out.shortLines, 1);
  assert.deepStrictEqual(item(code), { OnHand: 5, Reserved: 5 });
  assert.strictEqual(alertsFor('purchaser1', code)[0].Message, `${code} is low: Available is 0, at or below its reorder point of 2.`);
});

test('an item with no stock is Low already, so approving an RF for it sends no alert', () => {
  const code = makeItem(0, 2);
  approve(code, 3); // nothing to reserve
  assert.deepStrictEqual(alertCount(code), [0, 0, 0]);
});

test('no reorder point (0) and inactive items never alert', () => {
  const none = makeItem(10, 0);
  approve(none, 10); // Available 0, but no reorder point is set
  assert.deepStrictEqual(alertCount(none), [0, 0, 0]);

  const off = makeItem(10, 3, 0);
  adjust(off, 2); // Available 2, below the reorder point, but the item is inactive
  assert.deepStrictEqual(alertCount(off), [0, 0, 0]);
});

test('a count adjustment that leaves Available at or below the reorder point alerts too, next to the owner\'s adjustment notice', () => {
  const code = makeItem(10, 2);
  const ownerBefore = notes.listFor(owner.id, 500).length;
  const purchaserBefore = notes.listFor(user('purchaser1').id, 500).length;
  adjust(code, 2); // counted 2, so Available 2
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);
  assert.strictEqual(notes.listFor(owner.id, 500).length, ownerBefore + 2, 'the owner gets the adjustment notice and the alert');
  assert.strictEqual(notes.listFor(user('purchaser1').id, 500).length, purchaserBefore + 1, 'the purchaser gets only the alert');

  adjust(code, 1); // already Low: only the adjustment notice
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);
});

test('a refused adjustment sends no alert', () => {
  const code = makeItem(10, 2);
  assert.throws(() => adjustStock({ itemId: itemId(code), counted: 1, reason: '', userId: custodian.id }), (e) => e.status === 400);
  assert.throws(() => adjustStock({ itemId: itemId(code), counted: 10, reason: 'Recount', userId: custodian.id }), (e) => e.status === 400); // same count
  assert.deepStrictEqual(alertCount(code), [0, 0, 0]);
});

test('if the approval fails, the alert is undone with it (same transaction)', () => {
  const code = makeItem(5, 2);
  const { id } = rf.createRequisition(foreman, rfBody([[code, 8]])); // short, so purchasing is called
  handoffShouldFail = true;
  try {
    assert.throws(() => rf.approveRequisition(owner, id), /purchasing is broken/);
  } finally {
    handoffShouldFail = false;
  }
  assert.deepStrictEqual(item(code), { OnHand: 5, Reserved: 0 }, 'nothing stays reserved');
  assert.deepStrictEqual(alertCount(code), [0, 0, 0], 'no alert is left behind');

  rf.approveRequisition(owner, id); // approving again works, and now the alert goes out
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);
});

test('cancelling an approved RF frees the stock without an alert, and the next drop alerts again', () => {
  const code = makeItem(10, 2);
  const { id } = approve(code, 9); // Available 1: alert
  assert.deepStrictEqual(alertCount(code), [1, 1, 1]);
  rf.cancelApprovedRequisition(owner, id, 'Client moved the job'); // Available 10
  assert.deepStrictEqual(item(code), { OnHand: 10, Reserved: 0 });
  assert.deepStrictEqual(alertCount(code), [1, 1, 1], 'freeing stock sends nothing');
  approve(code, 9); // Available 1 again
  assert.deepStrictEqual(alertCount(code), [2, 2, 2]);
});