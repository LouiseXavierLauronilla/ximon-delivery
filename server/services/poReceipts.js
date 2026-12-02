// Purchasing side of receiving (handoff 3). Delivery calls recordPoReceipt once for each receiving report
// and never writes POLine or PurchaseOrder itself.
//
//   recordPoReceipt({ poId, lines: [{ poLineId, quantity }], userId, reportNumber })
//     Adds the received quantities to POLine.QtyReceived, moves the purchase order to partly_delivered or
//     closed, and writes the PO history row. It refuses a quantity above what is still outstanding on the
//     line, and a purchase order that is already closed.
//
//   Returns { poId, poNumber, poStatus, projectId, requisitionId, lines: [{ poLineId, itemId, quantity }] }
//     projectId and the item ids are what receiveStock needs. requisitionId is the RF behind the purchase
//     requisition, or null when there is none; call allocateToRequisition only when it is not null.
//
// Call it inside the same db.transaction() as the receiving report and the receiveStock calls, so a failed
// report leaves nothing behind. It stays synchronous (no async, no await).
// No screen calls this yet. It is ready for the Delivery module, and the tests check it.
const db = require('../db');
const { HttpError } = require('./errors');
const { hasTwoDecimals } = require('./stockRules');
const { addDocHistory } = require('./history');

// An id is a whole number above zero.
function isId(n) {
  return Number.isInteger(n) && n > 0;
}

// A quantity is a number above zero, not too big, with at most 2 decimals.
function isQuantity(n) {
  return typeof n === 'number' && n > 0 && n <= 1000000 && hasTwoDecimals(n);
}

function recordPoReceipt(input) {
  const data = input || {};
  const poId = data.poId;
  const lines = data.lines;
  const userId = data.userId;
  const reportNumber = data.reportNumber;
  // 1. Check what was sent.
  if (!isId(poId)) throw new HttpError(400, 'recordPoReceipt needs the poId.');
  if (!isId(userId)) throw new HttpError(400, 'recordPoReceipt needs the userId of the person who received the goods.');
  if (!Array.isArray(lines) || lines.length === 0) throw new HttpError(400, 'List the received lines.');
  for (const line of lines) {
    if (!isId(line && line.poLineId) || !isQuantity(line.quantity)) {
      throw new HttpError(400, 'Each line needs a poLineId and a quantity above zero, with at most 2 decimals.');
    }
  }
  const seen = []; // line ids already listed
  for (const line of lines) {
    if (seen.includes(line.poLineId)) throw new HttpError(400, 'List each purchase order line only once.');
    seen.push(line.poLineId);
  }

  // 2. Check that the purchase order can still receive.
  return db.transaction(() => {
    const po = db.get(
      `SELECT po.PurchaseOrderId, po.PoNumber, po.Status, po.ProjectId, pr.RequisitionId
       FROM PurchaseOrder po
       LEFT JOIN PurchaseRequisition pr ON pr.PurchaseRequisitionId = po.PurchaseRequisitionId
       WHERE po.PurchaseOrderId = @poId`,
      { poId }
    );
    if (!po) throw new HttpError(404, 'Purchase order not found.');
    if (po.Status === 'closed') throw new HttpError(409, `${po.PoNumber} is already closed, so nothing more can be received on it.`);

    // 3. Add each received quantity to its line.
    const received = [];
    for (const line of lines) {
      const row = db.get(
        `SELECT l.ItemId, i.Code, ROUND(l.Quantity - l.QtyReceived, 2) AS Outstanding
         FROM POLine l JOIN Item i ON i.ItemId = l.ItemId
         WHERE l.PoLineId = @poLineId AND l.PurchaseOrderId = @poId`,
        { poLineId: line.poLineId, poId }
      );
      if (!row) throw new HttpError(400, `Line ${line.poLineId} is not on ${po.PoNumber}.`);
      if (line.quantity > row.Outstanding) {
        throw new HttpError(400, `${row.Code}: only ${row.Outstanding} still to receive on ${po.PoNumber}.`);
      }
      // The guard repeats the check inside the UPDATE, so the total can never go above what was ordered.
      const result = db.run(
        `UPDATE POLine SET QtyReceived = ROUND(QtyReceived + @quantity, 2)
         WHERE PoLineId = @poLineId AND ROUND(QtyReceived + @quantity, 2) <= Quantity`,
        { quantity: line.quantity, poLineId: line.poLineId }
      );
      if (result.changes === 0) throw new HttpError(409, 'The received quantity changed while saving. Please try again.');
      received.push({ poLineId: line.poLineId, itemId: row.ItemId, quantity: line.quantity });
    }

    // 4. Nothing left to receive means closed. Otherwise it is partly delivered.
    const open = db.get(
      'SELECT COUNT(*) AS n FROM POLine WHERE PurchaseOrderId = @poId AND ROUND(Quantity - QtyReceived, 2) > 0',
      { poId }
    ).n;
    let poStatus = 'partly_delivered';
    if (open === 0) poStatus = 'closed';
    if (poStatus !== po.Status) {
      db.run('UPDATE PurchaseOrder SET Status = @poStatus WHERE PurchaseOrderId = @poId', { poStatus, poId });
      let note = null;
      if (reportNumber) note = `Received on ${reportNumber}`;
      addDocHistory('PO', poId, po.Status, poStatus, userId, note);
    }
    return { poId, poNumber: po.PoNumber, poStatus, projectId: po.ProjectId, requisitionId: po.RequisitionId, lines: received };
  });
}

module.exports = { recordPoReceipt };
