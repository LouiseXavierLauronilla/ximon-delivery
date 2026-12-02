const { HttpError } = require('./errors');
const { hasTwoDecimals } = require('./stockRules');

// Checks the item form. Quantities on hand and reserved are never part of it.
function validateItemInput(body, options) {
  const creating = options.creating; // true when adding a new item
  const input = body || {};
  const item = {};

  if (creating) {
    item.code = String(input.code || '').trim().toUpperCase();
    // The pattern allows capital letters, digits and dashes, 2 to 30 characters.
    if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(item.code)) {
      throw new HttpError(400, 'Item code: 2 to 30 characters, letters, digits and dashes only, like HDPE-001.');
    }
  }

  item.description = String(input.description || '').trim();
  if (!item.description || item.description.length > 200) throw new HttpError(400, 'Enter a description, up to 200 characters.');

  item.unit = String(input.unit || '').trim();
  if (!item.unit || item.unit.length > 20) throw new HttpError(400, 'Enter a unit, such as pc, m or kg.');

  const location = String(input.location || '').trim();
  if (location.length > 60) throw new HttpError(400, 'Location can be up to 60 characters.');
  item.location = location || null;

  let reorderPoint = input.reorderPoint;
  if (reorderPoint === undefined || reorderPoint === '') reorderPoint = 0; // empty means 0
  item.reorderPoint = Number(reorderPoint);
  // "!(x >= 0)" is also true when x is not a number.
  if (!(item.reorderPoint >= 0) || item.reorderPoint > 1000000 || !hasTwoDecimals(item.reorderPoint)) {
    throw new HttpError(400, 'Reorder point must be zero or more, with at most 2 decimals.');
  }

  let leadTimeDays = input.leadTimeDays;
  if (leadTimeDays === undefined || leadTimeDays === '') leadTimeDays = 0; // empty means 0
  item.leadTimeDays = Number(leadTimeDays);
  if (!Number.isInteger(item.leadTimeDays) || item.leadTimeDays < 0 || item.leadTimeDays > 1000) {
    throw new HttpError(400, 'Lead time must be a whole number of days, 0 to 1000.');
  }

  item.isTool = Boolean(input.isTool);
  // A new item is always active. Only editing can switch it off.
  item.isActive = true;
  if (!creating && input.isActive === false) item.isActive = false;
  return item;
}

module.exports = { validateItemInput };
