const test = require('node:test');
const assert = require('node:assert');
const { validateReportInput } = require('../server/services/deliveryRules');

function refused(body, message) {
  assert.throws(() => validateReportInput(body), (err) => err.status === 400 && (!message || err.message.includes(message)));
}

test('delivery rules accept clean quantities and drop 0 and 0 lines', () => {
  const out = validateReportInput({
    poId: 1,
    lines: [
      { poLineId: 10, accepted: 2.5, rejected: 0, seenReceived: 0 },
      { poLineId: 11, accepted: 0, rejected: 0, seenReceived: 0 },
    ],
  });
  assert.strictEqual(out.lines.length, 1);
  assert.strictEqual(out.lines[0].accepted, 2.5);
});

test('delivery rules refuse empty reports and bad quantities', () => {
  refused({ poId: 1, lines: [] }, 'at least one line');
  refused({ poId: 1, lines: [{ poLineId: 10, accepted: -1, rejected: 0, seenReceived: 0 }] }, 'zero or more');
  refused({ poId: 1, lines: [{ poLineId: 10, accepted: 1.234, rejected: 0, seenReceived: 0 }] }, '2 decimals');
  refused({ poId: 1, lines: [{ poLineId: 10, accepted: '1', rejected: 0, seenReceived: 0 }] }, '2 decimals');
});

test('delivery rules refuse duplicate lines and incomplete rejected units', () => {
  refused({
    poId: 1,
    lines: [
      { poLineId: 10, accepted: 1, rejected: 0, seenReceived: 0 },
      { poLineId: 10, accepted: 1, rejected: 0, seenReceived: 0 },
    ],
  }, 'only once');
  refused({ poId: 1, lines: [{ poLineId: 10, accepted: 0, rejected: 1, seenReceived: 0 }] }, 'choose a reason');
  refused({ poId: 1, lines: [{ poLineId: 10, accepted: 0, rejected: 1, rejectKind: 'damaged', rejectNote: 'x'.repeat(201), seenReceived: 0 }] }, '200 characters');
});
