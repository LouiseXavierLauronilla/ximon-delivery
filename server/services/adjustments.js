// Stock adjustment: the custodian fixes a wrong count.
// He types what he counted (not the difference). The server works out the difference, saves the new
// On hand, and logs it in StockTransaction as an 'adjustment' with the reason as the note.
//   Quantity in the log = counted minus the On hand before. Negative when stock goes down, the same
//   way issue rows are negative, so the log still adds up to On hand.
// The On hand update, the log row and the notifications (the owner's notice, and the low-stock alert
// when the new count leaves Available at or below the reorder point) happen in one transaction, so a
// refused or failed adjustment changes nothing and sends nothing.
const db = require('../db');
const { HttpError } = require('./errors');
const { hasTwoDecimals } = require('./stockRules');
const { notifyRole } = require('./notifications');
const { isItemLow, alertIfNewlyLow } = require('./lowStock');

// An id is a whole number above zero.
function isId(n) {
  return Number.isInteger(n) && n > 0;
}

// Accepts a number (8, 2.5) or text that is a number ("8"). Anything else, including empty text, is refused.
function readCount(value) {
  let n = value;
  if (typeof value === 'string' && value.trim() !== '') n = Number(value);
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new HttpError(400, 'Enter the counted quantity.');
  if (n < 0 || n > 1000000 || !hasTwoDecimals(n)) {
    throw new HttpError(400, 'The counted quantity must be zero or more, with at most 2 decimals.');
  }
  return n;
}

// The custodian counted an item: save the new count (the Adjust button).
function adjustStock(input) {
  const data = input || {};
  const itemId = data.itemId;
  const counted = data.counted;
  const reason = data.reason;
  const userId = data.userId;
  // 1. Check what was typed.
  if (!isId(itemId)) throw new HttpError(400, 'adjustStock needs the itemId.');
  if (!isId(userId)) throw new HttpError(400, 'adjustStock needs the userId of the custodian.');
  const note = String(reason || '').trim();
  if (!note) throw new HttpError(400, 'Write the reason for the adjustment.');
  if (note.length > 200) throw new HttpError(400, 'The reason can be up to 200 characters.');
  const count = readCount(counted);

  // 2. Compare it with the saved stock.
  return db.transaction(() => {
    const row = db.get('SELECT Code, OnHand, Reserved FROM Item WHERE ItemId = @itemId', { itemId });
    if (!row) throw new HttpError(404, 'Item not found.');
    const custodian = db.get('SELECT FullName FROM AppUser WHERE UserId = @userId', { userId });
    if (!custodian) throw new HttpError(400, 'adjustStock needs the userId of an existing user.');
    if (Math.round(count * 100) === Math.round(row.OnHand * 100)) {
      throw new HttpError(400, 'The counted quantity is the same as On hand, so there is nothing to adjust.');
    }
    if (count < row.Reserved) {
      let unitWords = 'units are';
      if (row.Reserved === 1) unitWords = 'unit is';
      throw new HttpError(400, `${row.Reserved} ${unitWords} reserved for requisitions, so the count cannot be below ${row.Reserved}.`);
    }
    // 3. Save the new count, log the difference and tell the owner.
    const change = Math.round((count - row.OnHand) * 100) / 100;
    const wasLow = isItemLow(itemId); // remember this before changing the stock
    db.run('UPDATE Item SET OnHand = ROUND(@count, 2) WHERE ItemId = @itemId', { count, itemId });
    const saved = db.run(
      `INSERT INTO StockTransaction (ItemId, TxType, Quantity, CreatedBy, Note)
       VALUES (@itemId, 'adjustment', @change, @userId, @note)`,
      { itemId, change, userId, note }
    );
    const newOnHand = db.get('SELECT OnHand FROM Item WHERE ItemId = @itemId', { itemId }).OnHand;

    // The proposal says count differences are flagged for the owner.
    notifyRole('owner',
      `${row.Code} was adjusted by ${custodian.FullName}: On hand went from ${row.OnHand} to ${newOnHand}. Reason: ${note}`,
      '/items.html');
    alertIfNewlyLow(itemId, wasLow); // a count that leaves Available at or below the reorder point also goes to the owner and purchasers
    return { transactionId: saved.lastId, onHand: newOnHand, change };
  });
}

module.exports = { adjustStock };