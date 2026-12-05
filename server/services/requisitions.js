// Requisition module (owner: Leo): file, revise, approve, return and cancel a Requisition Form.
// Every change of status writes a StatusHistory row in the same transaction.
const db = require('../db');
const { nextNumber } = require('./numbering');
const { HttpError } = require('./errors');
const { STATUSES, validateRfInput, canRevise } = require('./rfRules');
const { reserveForRequisition } = require('./reservation');
const { createPurchaseRequisition } = require('./handoff');
const { addDocHistory, getDocHistory } = require('./history');
const { notifyUser, notifyRole } = require('./notifications');

// The details at the top of a requisition, with the project and people's names.
const HEADER_SQL = `
  SELECT r.RequisitionId, r.RfNumber, r.ProjectId, p.Code AS ProjectCode, p.Name AS ProjectName,
         r.RequestedBy, u.FullName AS RequestedByName,
         r.DateNeeded, r.Urgency, r.Purpose, r.Status,
         r.ReturnReason, r.RevisionCount, d.FullName AS DecidedByName,
         substr(r.DecidedAt, 1, 16) AS DecidedAt,
         substr(r.CreatedAt, 1, 16) AS CreatedAt
  FROM Requisition r
  JOIN Project p ON p.ProjectId = r.ProjectId
  JOIN AppUser u ON u.UserId = r.RequestedBy
  LEFT JOIN AppUser d ON d.UserId = r.DecidedBy`;

// Saves one line in the History of a requisition.
function addHistory(id, from, to, userId, reason) {
  addDocHistory('RF', id, from, to, userId, reason);
}

// The page link used in notifications.
function rfLink(id) {
  return `/requisition.html?id=${id}`;
}

// The full name of a user.
function nameOf(userId) {
  const user = db.get('SELECT FullName FROM AppUser WHERE UserId = @userId', { userId });
  return user.FullName;
}

// The owner sees every requisition. A foreman sees only his own.
function assertCanView(user, rf) {
  if (user.role === 'owner') return;
  if (user.role === 'foreman' && rf.RequestedBy === user.id) return;
  throw new HttpError(403, 'You cannot open this requisition.');
}

// The list page. status is an optional filter.
function listRequisitions(user, status) {
  if (user.role !== 'owner' && user.role !== 'foreman') {
    throw new HttpError(403, 'Your role cannot see requisitions yet.');
  }
  if (status && !STATUSES.includes(status)) throw new HttpError(400, 'Unknown status.');
  const where = [];
  const params = {};
  if (status) { where.push('r.Status = @status'); params.status = status; }
  if (user.role === 'foreman') { where.push('r.RequestedBy = @userId'); params.userId = user.id; }
  let whereSql = '';
  if (where.length > 0) {
    whereSql = 'WHERE ' + where.join(' AND ');
  }
  return db.all(`${HEADER_SQL} ${whereSql} ORDER BY r.RequisitionId DESC`, params);
}

// Everything for one requisition page.
function getRequisition(user, id) {
  const rf = db.get(`${HEADER_SQL} WHERE r.RequisitionId = @id`, { id });
  if (!rf) throw new HttpError(404, 'Requisition not found.');
  assertCanView(user, rf);
  const result = Object.assign({}, rf); // a copy of the row, so we can add more to it
  result.lines = db.all(
    `SELECT l.LineId, l.ItemId, i.Code, i.Description, i.Unit, l.Quantity, l.QtyReserved, l.QtyShort, l.QtyIssued
     FROM RequisitionLine l JOIN Item i ON i.ItemId = l.ItemId
     WHERE l.RequisitionId = @id ORDER BY l.LineId`,
    { id }
  );
  result.history = getDocHistory('RF', id);
  result.slips = db.all(
    `SELECT SlipId, SlipNumber, Status, substr(PreparedAt, 1, 16) AS PreparedAt
     FROM IssuanceSlip WHERE RequisitionId = @id ORDER BY SlipId`,
    { id }
  );
  // Document Trail: the PRs filed for this RF, and the POs made from those PRs.
  // Only the number and status are sent. Prices and totals stay out of this response.
  result.purchaseRequisitions = db.all(
    `SELECT PrNumber, Status FROM PurchaseRequisition
     WHERE RequisitionId = @id ORDER BY PurchaseRequisitionId`,
    { id }
  );
  result.purchaseOrders = db.all(
    `SELECT po.PoNumber, po.Status
     FROM PurchaseOrder po
     JOIN PurchaseRequisition pr ON pr.PurchaseRequisitionId = po.PurchaseRequisitionId
     WHERE pr.RequisitionId = @id ORDER BY po.PurchaseOrderId`,
    { id }
  );
  // Receiving reports are the missing link in the RF, PR, PO, receipt and slip trail.
  const { reportsForRequisition } = require('./delivery');
  result.receivingReports = reportsForRequisition(id);
  result.canRevise = rf.RequestedBy === user.id && canRevise(rf);
  return result;
}

// The project must be active and every item must still be active.
function checkProjectAndItems(input) {
  if (!db.get(`SELECT 1 AS ok FROM Project WHERE ProjectId = @id AND Status = 'active'`, { id: input.projectId })) {
    throw new HttpError(400, 'That project is not available.');
  }
  for (const line of input.lines) {
    if (!db.get('SELECT 1 AS ok FROM Item WHERE ItemId = @id AND IsActive = 1', { id: line.itemId })) {
      throw new HttpError(400, 'One of the items is no longer available.');
    }
  }
}

// Saves the item lines.
function insertLines(requisitionId, lines) {
  for (const line of lines) {
    db.run('INSERT INTO RequisitionLine (RequisitionId, ItemId, Quantity) VALUES (@requisitionId, @itemId, @quantity)',
      { requisitionId, itemId: line.itemId, quantity: line.quantity });
  }
}

// The foreman files a new requisition: check it, number it, save it, tell the owner.
function createRequisition(user, body) {
  const input = validateRfInput(body);
  return db.transaction(() => {
    checkProjectAndItems(input);
    const rfNumber = nextNumber('RF');
    const saved = db.run(
      `INSERT INTO Requisition (RfNumber, ProjectId, RequestedBy, DateNeeded, Urgency, Purpose)
       VALUES (@rfNumber, @projectId, @userId, @dateNeeded, @urgency, @purpose)`,
      { rfNumber, projectId: input.projectId, userId: user.id, dateNeeded: input.dateNeeded, urgency: input.urgency, purpose: input.purpose }
    );
    const id = saved.lastId;
    insertLines(id, input.lines);
    addHistory(id, null, 'pending', user.id, null);
    // Flowchart: "Owner gets notification"
    notifyRole('owner', `${rfNumber} was filed by ${nameOf(user.id)} and needs your approval.`, rfLink(id));
    return { id, rfNumber };
  });
}

// Says why an update changed nothing: missing, not yours, or in the wrong status.
function explainNoChange(id, user, needStatus, mustBeOwner) {
  const row = db.get('SELECT Status, RequestedBy FROM Requisition WHERE RequisitionId = @id', { id });
  if (!row) return new HttpError(404, 'Requisition not found.');
  if (mustBeOwner && row.RequestedBy !== user.id) return new HttpError(403, 'This is not your requisition.');
  return new HttpError(409, `This requisition is ${row.Status.replace('_', ' ')}, but it must be ${needStatus} for this action.`);
}

// The owner approves: reserve the stock, make a purchase requisition for what is missing, notify.
// "AND Status = 'pending'" means it cannot be approved twice.
function approveRequisition(user, id) {
  return db.transaction(() => {
    const result = db.run(
      `UPDATE Requisition
       SET Status = 'approved', DecidedBy = @userId, DecidedAt = datetime('now','localtime'), UpdatedAt = datetime('now','localtime')
       WHERE RequisitionId = @id AND Status = 'pending'`,
      { id, userId: user.id }
    );
    if (result.changes === 0) throw explainNoChange(id, user, 'pending', false);
    addHistory(id, 'pending', 'approved', user.id, null);

    // Inventory check and reservation, in this same transaction.
    const header = db.get('SELECT RfNumber, ProjectId, RequestedBy FROM Requisition WHERE RequisitionId = @id', { id });
    const shortages = reserveForRequisition(id);
    let purchaseRequisition = null;
    if (shortages.length) {
      purchaseRequisition = createPurchaseRequisition({
        requisitionId: id, rfNumber: header.RfNumber, projectId: header.ProjectId, lines: shortages, userId: user.id,
      });
    }

    // Tell the requestor, and the warehouse when something was reserved.
    let stockMessage = 'All items are reserved.';
    if (shortages.length > 0) {
      let itemWords = `${shortages.length} items are`;
      if (shortages.length === 1) itemWords = '1 item is';
      stockMessage = `${itemWords} short of stock.`;
    }
    notifyUser(header.RequestedBy, `${header.RfNumber} was approved. ${stockMessage}`, rfLink(id));
    if (db.get('SELECT 1 AS ok FROM RequisitionLine WHERE RequisitionId = @id AND QtyReserved > 0', { id })) {
      notifyRole('custodian', `${header.RfNumber} is approved and has reserved items ready for a slip.`, '/slips.html');
    }
    return { id, status: 'approved', shortLines: shortages.length, purchaseRequisition };
  });
}

// The owner sends it back with a reason.
function returnRequisition(user, id, reasonText) {
  const reason = String(reasonText || '').trim();
  if (!reason || reason.length > 300) throw new HttpError(400, 'Write the reason for returning it, up to 300 characters.');
  return db.transaction(() => {
    const result = db.run(
      `UPDATE Requisition
       SET Status = 'returned', ReturnReason = @reason, DecidedBy = @userId,
           DecidedAt = datetime('now','localtime'), UpdatedAt = datetime('now','localtime')
       WHERE RequisitionId = @id AND Status = 'pending'`,
      { id, userId: user.id, reason }
    );
    if (result.changes === 0) throw explainNoChange(id, user, 'pending', false);
    addHistory(id, 'pending', 'returned', user.id, reason);
    const header = db.get('SELECT RfNumber, RequestedBy FROM Requisition WHERE RequisitionId = @id', { id });
    notifyUser(header.RequestedBy, `${header.RfNumber} was returned: ${reason}`, rfLink(id));
    return { id, status: 'returned' };
  });
}

// The requestor cancels his own RF: before the owner decides (pending), or instead of revising it
// (returned). It stays on file as cancelled. Nothing is reserved yet at these two stages.
function cancelRequisition(user, id, reasonText) {
  const given = String(reasonText || '').trim().slice(0, 300);
  return db.transaction(() => {
    const before = db.get('SELECT RfNumber, Status FROM Requisition WHERE RequisitionId = @id', { id });
    const result = db.run(
      `UPDATE Requisition SET Status = 'cancelled', UpdatedAt = datetime('now','localtime')
       WHERE RequisitionId = @id AND RequestedBy = @userId AND Status IN ('pending', 'returned')`,
      { id, userId: user.id }
    );
    if (result.changes === 0) throw explainNoChange(id, user, 'pending or returned', true);

    // Use the typed reason. If there is none, write a default one.
    let reason = given;
    if (!reason) {
      reason = 'Not revised';
      if (before.Status === 'pending') reason = 'Cancelled by the requestor';
    }
    addHistory(id, before.Status, 'cancelled', user.id, reason);
    // The owner was told it needed approval, so tell the owner it no longer does.
    if (before.Status === 'pending') {
      notifyRole('owner', `${before.RfNumber} was cancelled by ${nameOf(user.id)} before you decided on it.`, rfLink(id));
    }
    return { id, status: 'cancelled' };
  });
}

// The owner cancels an RF he already approved. What was reserved for it goes back to free stock,
// and a slip that is only prepared is cancelled with it. A purchase requisition or purchase order made
// for it is not touched (Purchasing decides what to do with those); the purchaser is told.
// Not allowed once a slip was released to the requestor or anything was issued: those goods left the warehouse.
function cancelApprovedRequisition(user, id, reasonText) {
  const reason = String(reasonText || '').trim();
  if (!reason || reason.length > 300) throw new HttpError(400, 'Write the reason for cancelling it, up to 300 characters.');
  return db.transaction(() => {
    const rf = db.get('SELECT RfNumber, RequestedBy, Status FROM Requisition WHERE RequisitionId = @id', { id });
    if (!rf) throw new HttpError(404, 'Requisition not found.');
    if (rf.Status === 'partly_fulfilled' || rf.Status === 'fulfilled') {
      throw new HttpError(409, `Items were already issued on ${rf.RfNumber}, so it cannot be cancelled.`);
    }
    if (rf.Status !== 'approved') throw explainNoChange(id, user, 'approved', false);
    const released = db.get(`SELECT SlipNumber FROM IssuanceSlip WHERE RequisitionId = @id AND Status = 'released'`, { id });
    if (released) {
      throw new HttpError(409, `${released.SlipNumber} was already released to the requestor, so ${rf.RfNumber} cannot be cancelled now.`);
    }

    const result = db.run(
      `UPDATE Requisition SET Status = 'cancelled', UpdatedAt = datetime('now','localtime')
       WHERE RequisitionId = @id AND Status = 'approved'`,
      { id }
    );
    if (result.changes === 0) throw explainNoChange(id, user, 'approved', false);
    addHistory(id, 'approved', 'cancelled', user.id, reason);

    // A slip that was only prepared goes with it.
    const slips = db.all(`SELECT SlipId, SlipNumber FROM IssuanceSlip WHERE RequisitionId = @id AND Status = 'prepared'`, { id });
    for (const slip of slips) {
      db.run(`UPDATE IssuanceSlip SET Status = 'cancelled' WHERE SlipId = @slipId`, { slipId: slip.SlipId });
      addDocHistory('IS', slip.SlipId, 'prepared', 'cancelled', user.id, `${rf.RfNumber} was cancelled`);
    }

    // Give the reserved units back. Nothing was issued, so the whole reservation is still held.
    const reservedLines = db.all('SELECT LineId, ItemId, QtyReserved FROM RequisitionLine WHERE RequisitionId = @id AND QtyReserved > 0', { id });
    for (const line of reservedLines) {
      const freed = db.run(
        'UPDATE Item SET Reserved = ROUND(Reserved - @qty, 2) WHERE ItemId = @itemId AND Reserved + 0.001 >= @qty',
        { itemId: line.ItemId, qty: line.QtyReserved }
      );
      if (freed.changes === 0) throw new HttpError(409, 'The stock record does not match this requisition. Ask the warehouse to check it.');
    }
    db.run('UPDATE RequisitionLine SET QtyReserved = 0, QtyShort = 0 WHERE RequisitionId = @id', { id });

    notifyUser(rf.RequestedBy, `${rf.RfNumber} was cancelled by the owner: ${reason}`, rfLink(id));
    if (reservedLines.length || slips.length) {
      let message = `${rf.RfNumber} was cancelled. Its reserved items are free again`;
      if (slips.length > 0) {
        const slipNumbers = [];
        for (const slip of slips) slipNumbers.push(slip.SlipNumber);
        message += `, and ${slipNumbers.join(', ')} was cancelled`;
      }
      notifyRole('custodian', `${message}.`, '/slips.html');
    }
    const prs = db.all('SELECT PrNumber FROM PurchaseRequisition WHERE RequisitionId = @id ORDER BY PurchaseRequisitionId', { id });
    if (prs.length) {
      const prNumbers = [];
      for (const pr of prs) prNumbers.push(pr.PrNumber);
      notifyRole('purchaser', `${rf.RfNumber} was cancelled. ${prNumbers.join(', ')} was made for it and has not been changed.`, '/prs.html');
    }
    return { id, status: 'cancelled', releasedLines: reservedLines.length };
  });
}

// The foreman fixes a returned requisition and sends it again. The old lines are replaced.
function reviseRequisition(user, id, body) {
  const input = validateRfInput(body);
  return db.transaction(() => {
    const rf = db.get('SELECT Status, RevisionCount, RequestedBy FROM Requisition WHERE RequisitionId = @id', { id });
    if (!rf) throw new HttpError(404, 'Requisition not found.');
    if (rf.RequestedBy !== user.id) throw new HttpError(403, 'This is not your requisition.');
    if (rf.Status !== 'returned') throw new HttpError(409, 'Only a returned requisition can be revised.');
    if (!canRevise(rf)) throw new HttpError(409, 'This requisition was already revised once. Cancel it and file a new one.');
    checkProjectAndItems(input);
    db.run(
      `UPDATE Requisition
       SET ProjectId = @projectId, DateNeeded = @dateNeeded, Urgency = @urgency, Purpose = @purpose,
           Status = 'pending', RevisionCount = RevisionCount + 1, DecidedBy = NULL, DecidedAt = NULL,
           UpdatedAt = datetime('now','localtime')
       WHERE RequisitionId = @id`,
      { id, projectId: input.projectId, dateNeeded: input.dateNeeded, urgency: input.urgency, purpose: input.purpose }
    );
    db.run('DELETE FROM RequisitionLine WHERE RequisitionId = @id', { id });
    insertLines(id, input.lines);
    addHistory(id, 'returned', 'pending', user.id, 'Revised and resubmitted');
    const rfNumber = db.get('SELECT RfNumber FROM Requisition WHERE RequisitionId = @id', { id }).RfNumber;
    notifyRole('owner', `${rfNumber} was revised by ${nameOf(user.id)} and needs your approval again.`, rfLink(id));
    return { id, status: 'pending' };
  });
}

module.exports = {
  listRequisitions, getRequisition, createRequisition, reviseRequisition,
  approveRequisition, returnRequisition, cancelRequisition, cancelApprovedRequisition,
};
