// Inventory step of the flowchart: "Stock sufficient?"
//   Yes: reserve the requested quantity for the project.
//   No:  reserve what is available and record the shortage.
// Runs inside the approval transaction, so approval and reservation succeed or fail together.
const db = require('../db');
const { planReservation } = require('./stockRules');
const { isItemLow, alertIfNewlyLow } = require('./lowStock');

// Returns the shortages: [{ itemId, shortQty }]. Empty when everything was reserved.
// approveRequisition (requisitions.js) calls this.
function reserveForRequisition(requisitionId) {
  // Items are always handled in the same order. SQLite also lets only one write run at a time,
  // so two approvals can never reserve the same units.
  const lines = db.all(
    'SELECT LineId, ItemId, Quantity FROM RequisitionLine WHERE RequisitionId = @requisitionId ORDER BY ItemId',
    { requisitionId }
  );

  const shortages = [];
  // For each item: set aside what we can, and note what is missing.
  for (const line of lines) {
    const stock = db.get('SELECT ROUND(OnHand - Reserved, 2) AS Available FROM Item WHERE ItemId = @itemId', { itemId: line.ItemId });
    const plan = planReservation(line.Quantity, stock.Available);
    const reserve = plan.reserve; // how many we can set aside
    const short = plan.short;     // how many are missing

    if (reserve > 0) {
      const wasLow = isItemLow(line.ItemId); // remember this before reserving
      db.run('UPDATE Item SET Reserved = ROUND(Reserved + @reserve, 2) WHERE ItemId = @itemId', { reserve, itemId: line.ItemId });
      // tells the owner and purchasers if this reservation brought Available down to the reorder point
      alertIfNewlyLow(line.ItemId, wasLow);
    }
    db.run('UPDATE RequisitionLine SET QtyReserved = @reserve, QtyShort = @short WHERE LineId = @lineId',
      { reserve, short, lineId: line.LineId });
    if (short > 0) shortages.push({ itemId: line.ItemId, shortQty: short });
  }
  return shortages;
}

module.exports = { reserveForRequisition };