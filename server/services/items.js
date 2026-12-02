// The item list: read, add and edit items. Stock quantities are never typed in here.
const db = require('../db');
const { HttpError } = require('./errors');
const { validateItemInput } = require('./itemRules');
const { isLowStock } = require('./stockRules');

// Available = On hand minus Reserved.
const ITEM_COLUMNS = `ItemId, Code, Description, Unit, Location, OnHand, Reserved,
  ROUND(OnHand - Reserved, 2) AS Available, ReorderPoint, LeadTimeDays, IsTool, IsActive`;

// All items. options.includeInactive also shows the items that are switched off.
function listItems(options) {
  let where = 'WHERE IsActive = 1';
  if (options.includeInactive) where = '';
  const rows = db.all(`SELECT ${ITEM_COLUMNS} FROM Item ${where} ORDER BY Code`);

  // IsLow: at or below the reorder point (see isLowStock in stockRules.js)
  const items = [];
  for (const row of rows) {
    const item = Object.assign({}, row); // a copy of the row
    item.IsLow = isLowStock(row);
    items.push(item);
  }
  return items;
}

// Checks the form, then saves. A new item starts with no stock.
function createItem(body) {
  const item = validateItemInput(body, { creating: true });
  try {
    const saved = db.run(
      `INSERT INTO Item (Code, Description, Unit, Location, ReorderPoint, LeadTimeDays, IsTool)
       VALUES (@code, @description, @unit, @location, @reorderPoint, @leadTimeDays, @isTool)`,
      {
        code: item.code, description: item.description, unit: item.unit, location: item.location,
        reorderPoint: item.reorderPoint, leadTimeDays: item.leadTimeDays, isTool: item.isTool,
      }
    );
    return { id: saved.lastId };
  } catch (err) {
    if (db.isUniqueError(err)) throw new HttpError(409, 'That item code is already used.');
    throw err;
  }
}

// Changes the details. "changes" is 0 when no item has that id.
function updateItem(id, body) {
  const item = validateItemInput(body, { creating: false });
  const result = db.run(
    `UPDATE Item SET Description = @description, Unit = @unit, Location = @location,
       ReorderPoint = @reorderPoint, LeadTimeDays = @leadTimeDays, IsTool = @isTool, IsActive = @isActive
     WHERE ItemId = @id`,
    {
      id, description: item.description, unit: item.unit, location: item.location,
      reorderPoint: item.reorderPoint, leadTimeDays: item.leadTimeDays, isTool: item.isTool, isActive: item.isActive,
    }
  );
  if (result.changes === 0) throw new HttpError(404, 'Item not found.');
  return { id };
}

module.exports = { listItems, createItem, updateItem };
