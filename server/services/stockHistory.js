// Stock history for one item: every row of the stock log (StockTransaction), newest first, with the
// On hand after each row. Read-only; nothing here changes stock.
//
// The stock log holds On hand movements only: the opening balance, receipts, issues and count
// adjustments. A reservation is not a movement (the units are still on the shelf), so it is not in the log.
//
// The check at the top of the screen compares the sum of the log with On hand. They always match when
// every change goes through the stock functions; a mismatch means a row is missing, so it is shown.
const db = require('../db');
const { HttpError } = require('./errors');

const MAX_ROWS = 500; // the newest rows are shown; the running totals still count every row

// Rounds to 2 decimals.
function round2(n) {
  return Math.round(n * 100) / 100;
}

// The stock history of one item, with the On hand after each row.
function getItemHistory(itemId) {
  const item = db.get(
    'SELECT ItemId, Code, Description, Unit, OnHand, Reserved FROM Item WHERE ItemId = @itemId',
    { itemId }
  );
  if (!item) throw new HttpError(404, 'Item not found.');

  // Oldest first, in the order the rows were saved (TransactionId), so the running total is right
  // even when several rows share the same second.
  const log = db.all(
    `SELECT t.TransactionId, t.TxType, t.Quantity, t.RefDocType, t.RefDocId, t.Note, t.CreatedAt,
            u.FullName AS CreatedByName, p.Code AS ProjectCode
     FROM StockTransaction t
     JOIN AppUser u ON u.UserId = t.CreatedBy
     LEFT JOIN Project p ON p.ProjectId = t.ProjectId
     WHERE t.ItemId = @itemId
     ORDER BY t.TransactionId`,
    { itemId }
  );

  // Add up the log one row at a time, to get the On hand after each row.
  let running = 0;
  const rows = [];
  for (const row of log) {
    running = round2(running + row.Quantity);
    const copy = Object.assign({}, row); // a copy of the row
    copy.OnHandAfter = running;
    rows.push(copy);
  }
  const truncated = rows.length > MAX_ROWS;
  rows.reverse(); // newest first

  return {
    item,
    logTotal: running,
    matches: Math.abs(running - item.OnHand) < 0.005,
    truncated,
    rows: rows.slice(0, MAX_ROWS),
  };
}

module.exports = { getItemHistory, MAX_ROWS };