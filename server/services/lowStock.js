// Low-stock alert. Tells the owner and every purchaser when an item's Available drops to its reorder point.
//
//   const wasLow = isItemLow(itemId);       // just before the change
//   db.run('UPDATE Item SET ...');          // a change that can lower Available
//   alertIfNewlyLow(itemId, wasLow);        // sends the alert only if the item just became Low
//
// It alerts once per drop: only when the item was not Low before the change and is Low after it.
// An item that is already Low is not announced again by every later approval. When stock is
// brought back above the reorder point and then drops again, it alerts again.
// Low means the same thing as the Low badge on the Item list (isLowStock in stockRules.js).
//
// Only two actions can lower Available, so only they call this: approving an RF (reservation.js) and the
// custodian's count adjustment (adjustments.js). Receiving, cancelling and issuing never lower it
// (issuing takes the same units off On hand and Reserved).
//
// Call it inside the same db.transaction() as the change, so an alert is never saved for something
// that was undone.
const db = require('../db');
const { isLowStock } = require('./stockRules');
const { notifyRole } = require('./notifications');

// The stock numbers of one item.
function readItem(itemId) {
  return db.get('SELECT Code, OnHand, Reserved, ReorderPoint, IsActive FROM Item WHERE ItemId = @itemId', { itemId });
}

// Is this item Low right now? Call it before the change.
function isItemLow(itemId) {
  const item = readItem(itemId);
  if (!item) return false;
  return isLowStock(item);
}

// Call it after the change, with what isItemLow said before.
// Returns true when it sent the alert.
function alertIfNewlyLow(itemId, wasLow) {
  const item = readItem(itemId);
  if (wasLow || !item || !isLowStock(item)) return false;

  const available = Math.round((item.OnHand - item.Reserved) * 100) / 100;
  const message = `${item.Code} is low: Available is ${available}, at or below its reorder point of ${item.ReorderPoint}.`;
  notifyRole('owner', message, '/items.html');
  notifyRole('purchaser', message, '/items.html');
  return true;
}

module.exports = { isItemLow, alertIfNewlyLow };