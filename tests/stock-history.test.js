// Stock history: the stock log of one item, newest first, with On hand after each row. Real database, real SQL.
// Every test makes its own item, so the tests do not depend on each other or on the sample stock.
const test = require('node:test');
const assert = require('node:assert');
const { db, start, stop, loginAs, call, user, itemId, projectId, rfBody } = require('./helpers');
const rf = require('../server/services/requisitions');
const slips = require('../server/services/issuance');
const { adjustStock } = require('../server/services/adjustments');
const { receiveStock } = require('../server/services/receipts');
const { getItemHistory, MAX_ROWS } = require('../server/services/stockHistory');

test.before(start);
test.after(stop);

const foreman = user('foreman1');
const owner = user('owner1');
const custodian = user('custodian1');
const nameOf = (u) => db.get('SELECT FullName FROM AppUser WHERE UserId = @id', { id: u.id }).FullName;
const rejects = (fn, status, text) => assert.throws(fn, (e) => e.status === status && (!text || e.message.includes(text)));

// A new item with an opening balance, like setup-db gives items that start with stock.
let counter = 0;
function makeItem(onHand) {
  const code = `HIS-${++counter}`;
  const { lastId } = db.run(
    `INSERT INTO Item (Code, Description, Unit, OnHand) VALUES (@code, 'History test item', 'pc', @onHand)`,
    { code, onHand }
  );
  if (onHand > 0) {
    db.run(
      `INSERT INTO StockTransaction (ItemId, TxType, Quantity, CreatedBy, Note) VALUES (@id, 'opening', @onHand, @userId, 'Opening balance')`,
      { id: lastId, onHand, userId: owner.id }
    );
  }
  return code;
}
const history = (code) => getItemHistory(itemId(code));
const shape = (rows) => rows.map((r) => [r.TxType, r.Quantity, r.OnHandAfter]);

test('the whole story of an item: opening, issue, receipt, adjustment. Newest first, On hand after each row, and it adds up', () => {
  const code = makeItem(10);
  const other = makeItem(4); // another item's rows must never show up here

  // issue 3 through a real slip
  const { id: rfId } = rf.createRequisition(foreman, rfBody([[code, 3]]));
  rf.approveRequisition(owner, rfId);
  const { id: slipId, slipNumber } = slips.prepareSlip(custodian, rfId);
  slips.releaseSlip(custodian, slipId);
  slips.acknowledgeSlip(foreman, slipId, 'ok');
  // receive 5, then the custodian counts 9
  receiveStock({ itemId: itemId(code), quantity: 5, sourceDocument: { type: 'RR', id: 1, number: 'RR-TEST-0001' }, projectId: projectId(), userId: custodian.id });
  adjustStock({ itemId: itemId(code), counted: 9, reason: 'Recount', userId: custodian.id });

  const out = history(code);
  // every row was saved in the same second, so the order must come from the order they were saved in
  assert.deepStrictEqual(shape(out.rows), [['adjustment', -3, 9], ['receipt', 5, 12], ['issue', -3, 7], ['opening', 10, 10]]);
  assert.deepStrictEqual({ ...out.item }, { ItemId: itemId(code), Code: code, Description: 'History test item', Unit: 'pc', OnHand: 9, Reserved: 0 });
  assert.strictEqual(out.logTotal, 9);
  assert.strictEqual(out.matches, true);
  assert.strictEqual(out.truncated, false);

  const [adj, rec, iss, opening] = out.rows;
  assert.strictEqual(adj.Note, 'Recount');
  assert.strictEqual(adj.CreatedByName, nameOf(custodian));
  assert.strictEqual(adj.ProjectCode, null);
  assert.strictEqual(rec.Note, 'RR-TEST-0001');
  assert.strictEqual(rec.RefDocType, 'RR');
  assert.strictEqual(rec.ProjectCode, db.get('SELECT Code FROM Project WHERE ProjectId = @id', { id: projectId() }).Code);
  assert.strictEqual(iss.Note, slipNumber);
  assert.strictEqual(iss.RefDocType, 'IS');
  assert.strictEqual(iss.RefDocId, slipId);
  assert.strictEqual(iss.CreatedByName, nameOf(custodian), 'the issue is logged under the custodian who released the slip');
  assert.ok(iss.ProjectCode, 'an issue row names the project');
  assert.strictEqual(opening.Note, 'Opening balance');
  assert.match(iss.CreatedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

  assert.deepStrictEqual(shape(history(other).rows), [['opening', 4, 4]]);
});

test('rows are ordered by when they were saved, not by the clock: a row with an earlier time saved later still comes last-in', () => {
  const code = makeItem(0);
  const id = itemId(code);
  const add = (type, qty, at) => db.run(
    `INSERT INTO StockTransaction (ItemId, TxType, Quantity, CreatedBy, CreatedAt, Note) VALUES (@id, @type, @qty, @userId, @at, @type)`,
    { id, type, qty, userId: custodian.id, at }
  );
  add('opening', 10, '2026-11-29 10:00:00');
  add('receipt', 5, '2026-11-29 09:00:00'); // saved second, but the computer clock was set back
  db.run('UPDATE Item SET OnHand = 15 WHERE ItemId = @id', { id });
  const out = history(code);
  assert.deepStrictEqual(shape(out.rows), [['receipt', 5, 15], ['opening', 10, 10]]);
  assert.strictEqual(out.matches, true);
});

test('a reservation is not a movement: it changes Reserved, not the log', () => {
  const code = makeItem(10);
  const { id } = rf.createRequisition(foreman, rfBody([[code, 4]]));
  rf.approveRequisition(owner, id);
  const out = history(code);
  assert.strictEqual(out.item.Reserved, 4);
  assert.deepStrictEqual(shape(out.rows), [['opening', 10, 10]]);
  assert.strictEqual(out.matches, true);
});

test('an item with no movements has an empty history that adds up', () => {
  const out = history(makeItem(0));
  assert.deepStrictEqual({ rows: out.rows, logTotal: out.logTotal, matches: out.matches }, { rows: [], logTotal: 0, matches: true });
});

test('if On hand and the log disagree, the history says so', () => {
  const code = makeItem(0);
  db.run('UPDATE Item SET OnHand = 5 WHERE Code = @code', { code }); // stock with no log row behind it
  const out = history(code);
  assert.strictEqual(out.logTotal, 0);
  assert.strictEqual(out.item.OnHand, 5);
  assert.strictEqual(out.matches, false);
});

test('decimals add up exactly: 0.1 then 0.2 gives 0.3', () => {
  const code = makeItem(0);
  const doc = { type: 'RR', id: 1, number: 'RR-DEC' };
  receiveStock({ itemId: itemId(code), quantity: 0.1, sourceDocument: doc, userId: custodian.id });
  receiveStock({ itemId: itemId(code), quantity: 0.2, sourceDocument: doc, userId: custodian.id });
  const out = history(code);
  assert.deepStrictEqual(shape(out.rows), [['receipt', 0.2, 0.3], ['receipt', 0.1, 0.1]]);
  assert.strictEqual(out.matches, true);
});

test('a long history shows the newest rows, and On hand after still counts every row', () => {
  const code = makeItem(0);
  const id = itemId(code);
  const total = MAX_ROWS + 5;
  for (let i = 0; i < total; i++) {
    db.run(`INSERT INTO StockTransaction (ItemId, TxType, Quantity, CreatedBy, Note) VALUES (@id, 'receipt', 1, @userId, 'bulk')`, { id, userId: custodian.id });
  }
  db.run('UPDATE Item SET OnHand = @total WHERE ItemId = @id', { total, id });
  const out = history(code);
  assert.strictEqual(out.rows.length, MAX_ROWS);
  assert.strictEqual(out.truncated, true);
  assert.strictEqual(out.rows[0].OnHandAfter, total, 'the newest row carries the full total');
  assert.strictEqual(out.rows[MAX_ROWS - 1].OnHandAfter, total - MAX_ROWS + 1, 'the oldest listed row still counts the rows before it');
  assert.strictEqual(out.matches, true);
});

test('an unknown item is a 404', () => {
  rejects(() => getItemHistory(999999), 404, 'Item not found');
});

test('route: only the owner, the custodian and the purchaser may read an item history', async () => {
  const id = itemId('HDPE-001');
  assert.strictEqual((await call('GET', `/api/items/${id}/history`)).status, 401);
  for (const who of ['foreman1', 'verifier1']) {
    assert.strictEqual((await call('GET', `/api/items/${id}/history`, await loginAs(who))).status, 403, who);
  }
  for (const who of ['owner1', 'custodian1', 'purchaser1']) {
    const res = await call('GET', `/api/items/${id}/history`, await loginAs(who));
    assert.strictEqual(res.status, 200, who);
    const data = await res.json();
    assert.strictEqual(data.item.Code, 'HDPE-001');
    assert.strictEqual(data.matches, true);
    assert.ok(data.rows.length >= 1);
  }
});

test('route: a bad or unknown id gets a plain 400 or 404', async () => {
  const c = await loginAs('custodian1');
  assert.strictEqual((await call('GET', '/api/items/abc/history', c)).status, 400);
  const missing = await call('GET', '/api/items/999999/history', c);
  assert.strictEqual(missing.status, 404);
  assert.strictEqual((await missing.json()).error, 'Item not found.');
});