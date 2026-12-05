const test = require('node:test');
const assert = require('node:assert');
const { db, start, stop, loginAs, call, user, itemId, rfBody } = require('./helpers');
const { createReceivingReport, getReport, addPhoto } = require('../server/services/delivery');
const { createPurchaseRequisition } = require('../server/services/handoff');

test.before(async () => {
  db.run('UPDATE Project SET MaterialBudgetCentavos = 0');
  db.run(
    `INSERT INTO AppUser (FullName, Username, PasswordHash, Role)
     SELECT 'Second Delivery Verifier', 'verifier2', PasswordHash, 'verifier'
     FROM AppUser WHERE Username = 'verifier1'`,
  );
  await start();
});
test.after(stop);

const json = async (res, status) => {
  assert.strictEqual(res.status, status, await res.clone().text());
  return res.json();
};

async function poFromPr(prId) {
  const purchaser = await loginAs('purchaser1');
  const owner = await loginAs('owner1');
  const detail = await json(await call('GET', `/api/purchasing/prs/${prId}`, purchaser), 200);
  const supplierId = db.get("SELECT SupplierId AS id FROM Supplier WHERE Name LIKE 'Sample HDPE%'").id;
  await json(await call('PUT', `/api/purchasing/prs/${prId}/prices`, purchaser, {
    supplierId,
    lines: detail.lines.map((line) => ({ prLineId: line.PrLineId, unitPriceCentavos: 50000 })),
  }), 200);
  await json(await call('POST', `/api/purchasing/prs/${prId}/approve`, owner, {}), 200);
  return (await json(await call('POST', `/api/purchasing/prs/${prId}/po`, purchaser, {}), 201)).id;
}

async function poWithRf(rows) {
  for (const [code] of rows) db.run('UPDATE Item SET OnHand = 0, Reserved = 0 WHERE Code = @code', { code });
  const foreman = await loginAs('foreman1');
  const rf = await json(await call('POST', '/api/requisitions', foreman, rfBody(rows)), 201);
  await json(await call('POST', `/api/requisitions/${rf.id}/approve`, await loginAs('owner1')), 200);
  const prId = db.get('SELECT PurchaseRequisitionId AS id FROM PurchaseRequisition WHERE RequisitionId = @id', { id: rf.id }).id;
  return { poId: await poFromPr(prId), rfId: rf.id };
}

async function poWithoutRf(code, quantity) {
  const projectId = db.get('SELECT ProjectId AS id FROM Project LIMIT 1').id;
  db.transaction(() => createPurchaseRequisition({
    requisitionId: null,
    rfNumber: 'RF-NONE',
    projectId,
    lines: [{ itemId: itemId(code), shortQty: quantity }],
    userId: user('owner1').id,
  }));
  const prId = db.get('SELECT MAX(PurchaseRequisitionId) AS id FROM PurchaseRequisition').id;
  return poFromPr(prId);
}

function poLine(poId, code) {
  return db.get(
    `SELECT l.* FROM POLine l JOIN Item i ON i.ItemId = l.ItemId
     WHERE l.PurchaseOrderId = @poId AND i.Code = @code`,
    { poId, code }
  );
}

test('full delivery closes the PO, adds stock, and prepares the RF slip', async () => {
  const setup = await poWithRf([['ACU-001', 1]]);
  const line = poLine(setup.poId, 'ACU-001');
  const purchaser = await loginAs('purchaser1');
  const inboxBefore = await json(await call('GET', '/api/notifications', purchaser), 200);
  const verifierCookie = await loginAs('verifier1');
  const verifierInboxBefore = await json(await call('GET', '/api/notifications', verifierCookie), 200);
  const secondVerifierCookie = await loginAs('verifier2');
  const secondVerifierInboxBefore = await json(await call('GET', '/api/notifications', secondVerifierCookie), 200);
  const verifier = user('verifier1');
  const out = createReceivingReport(verifier, {
    poId: setup.poId,
    deliveryReceiptNo: 'DR-100',
    remarks: 'Complete',
    lines: [{ poLineId: line.PoLineId, accepted: 1, rejected: 0, seenReceived: 0 }],
  });
  assert.match(out.reportNumber, /^RR-\d{4}-0001$/);
  assert.strictEqual(out.poStatus, 'closed');
  assert.ok(out.slip);
  assert.strictEqual(db.get('SELECT OnHand FROM Item WHERE Code = @code', { code: 'ACU-001' }).OnHand, 1);
  assert.strictEqual(poLine(setup.poId, 'ACU-001').QtyReceived, 1);

  const inboxAfter = await json(await call('GET', '/api/notifications', purchaser), 200);
  const deliveryNote = inboxAfter.items.find((note) => note.LinkUrl === `/rr.html?id=${out.id}`);
  assert.ok(deliveryNote, 'the purchaser dashboard inbox links to the receiving report');
  assert.match(deliveryNote.Message, new RegExp(`${out.reportNumber} on .*: the PO is now closed\\.`));
  assert.strictEqual(inboxAfter.unread, inboxBefore.unread + 1);
  assert.deepStrictEqual(
    await json(await call('GET', '/api/notifications/count', purchaser), 200),
    { unread: inboxAfter.unread },
  );

  const verifierInboxAfter = await json(await call('GET', '/api/notifications', verifierCookie), 200);
  const verifierNote = verifierInboxAfter.items.find((note) => note.LinkUrl === `/rr.html?id=${out.id}`);
  assert.ok(verifierNote, 'the verifier who saved the report receives a dashboard notification');
  assert.strictEqual(verifierInboxAfter.unread, verifierInboxBefore.unread + 1);

  const secondVerifierInboxAfter = await json(await call('GET', '/api/notifications', secondVerifierCookie), 200);
  const secondVerifierNote = secondVerifierInboxAfter.items.find((note) => note.LinkUrl === `/rr.html?id=${out.id}`);
  assert.ok(secondVerifierNote, 'all active delivery verifiers receive a report notification');
  assert.strictEqual(secondVerifierInboxAfter.unread, secondVerifierInboxBefore.unread + 1);
});

test('partial delivery and a mixed rejected line move only accepted stock', async () => {
  const setup = await poWithRf([['HDPE-002', 5]]);
  const line = poLine(setup.poId, 'HDPE-002');
  const verifier = user('verifier1');
  const first = createReceivingReport(verifier, {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 3, rejected: 1, rejectKind: 'damaged', rejectNote: 'Cracked casing', seenReceived: 0 }],
  });
  assert.strictEqual(first.poStatus, 'partly_delivered');
  assert.strictEqual(db.get('SELECT OnHand FROM Item WHERE Code = @code', { code: 'HDPE-002' }).OnHand, 3);
  assert.strictEqual(poLine(setup.poId, 'HDPE-002').QtyReceived, 3);
  const savedLine = db.get('SELECT QtyAccepted, QtyRejected, RejectKind, RejectNote FROM ReceivingLine WHERE ReportId = @id', { id: first.id });
  assert.deepStrictEqual({ ...savedLine }, { QtyAccepted: 3, QtyRejected: 1, RejectKind: 'damaged', RejectNote: 'Cracked casing' });

  const second = createReceivingReport(verifier, {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 2, rejected: 0, seenReceived: 3 }],
  });
  assert.strictEqual(second.poStatus, 'closed');
});

test('every-line-rejected report is saved and moves no stock or PO quantity', async () => {
  const setup = await poWithRf([['HDPE-003', 2]]);
  const line = poLine(setup.poId, 'HDPE-003');
  const before = db.get('SELECT OnHand FROM Item WHERE Code = @code', { code: 'HDPE-003' }).OnHand;
  const out = createReceivingReport(user('verifier1'), {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 0, rejected: 2, rejectKind: 'wrong_item', rejectNote: 'Wrong size', seenReceived: 0 }],
  });
  assert.strictEqual(db.get('SELECT Status FROM PurchaseOrder WHERE PurchaseOrderId = @id', { id: setup.poId }).Status, 'open');
  assert.strictEqual(db.get('SELECT OnHand FROM Item WHERE Code = @code', { code: 'HDPE-003' }).OnHand, before);
  assert.strictEqual(out.slip, null);
});

test('PO with no RF gets free stock and no slip', async () => {
  db.run('UPDATE Item SET OnHand = 0, Reserved = 0 WHERE Code = @code', { code: 'HDPE-004' });
  const poId = await poWithoutRf('HDPE-004', 2);
  const line = poLine(poId, 'HDPE-004');
  const out = createReceivingReport(user('verifier1'), {
    poId,
    lines: [{ poLineId: line.PoLineId, accepted: 2, rejected: 0, seenReceived: 0 }],
  });
  assert.strictEqual(out.slip, null);
});

test('over-delivery, stale quantities and role checks are refused', async () => {
  const setup = await poWithRf([['HDPE-005', 2]]);
  const line = poLine(setup.poId, 'HDPE-005');
  assert.throws(() => createReceivingReport(user('verifier1'), {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 3, rejected: 0, seenReceived: 0 }],
  }), (err) => err.status === 400);

  assert.throws(() => createReceivingReport(user('purchaser1'), {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 1, rejected: 0, seenReceived: 0 }],
  }), (err) => err.status === 403);

  assert.throws(() => createReceivingReport(user('verifier1'), {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 1, rejected: 0, seenReceived: 99 }],
  }), (err) => err.status === 409);
});

test('only read roles can read reports and report responses contain no money', async () => {
  const setup = await poWithRf([['HDPE-006', 1]]);
  const line = poLine(setup.poId, 'HDPE-006');
  const report = createReceivingReport(user('verifier1'), {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 1, rejected: 0, seenReceived: 0 }],
  });
  const detail = getReport(user('verifier1'), report.id);
  const text = JSON.stringify(detail);
  assert.ok(!text.includes('Centavos'));
  assert.ok(!text.includes('DiscountPercent'));

  const verifier = await loginAs('verifier1');
  assert.strictEqual((await call('GET', '/api/delivery/reports', verifier)).status, 200);
  assert.strictEqual((await call('GET', `/api/delivery/reports/${report.id}`, verifier)).status, 200);
  assert.strictEqual((await call('POST', '/api/delivery/reports', await loginAs('purchaser1'), {})).status, 403);
  assert.strictEqual((await call('GET', `/api/delivery/reports/${report.id}`, await loginAs('foreman1'))).status, 403);
});

test('photos use JPEG PNG and WebP rules and stay outside public', async () => {
  const setup = await poWithRf([['HDPE-001', 1]]);
  db.run('UPDATE Item SET OnHand = 0, Reserved = 0 WHERE Code = @code', { code: 'HDPE-001' });
  const line = poLine(setup.poId, 'HDPE-001');
  const out = createReceivingReport(user('verifier1'), {
    poId: setup.poId,
    lines: [{ poLineId: line.PoLineId, accepted: 0, rejected: 1, rejectKind: 'damaged', rejectNote: 'Photo test', seenReceived: 0 }],
  });
  const file = addPhoto(user('verifier1'), out.id, {
    mimetype: 'image/jpeg',
    size: 100,
    originalname: 'delivery.jpg',
    buffer: Buffer.from('jpeg'),
  });
  assert.ok(file.attachmentId > 0);
  const row = db.get('SELECT FilePath FROM Attachment WHERE AttachmentId = @id', { id: file.attachmentId });
  assert.ok(!row.FilePath.includes('/public/'));
});
