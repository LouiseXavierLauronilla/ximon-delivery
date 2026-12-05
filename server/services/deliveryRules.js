// Pure delivery checks. No database access is used, so these rules are easy to test.
const { HttpError } = require('./errors');
const { hasTwoDecimals } = require('./stockRules');

function cleanQuantity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000000 || !hasTwoDecimals(value)) {
    throw new HttpError(400, 'Each quantity must be zero or more, with at most 2 decimals.');
  }
  return Math.round(value * 100) / 100;
}

function validateReportInput(body) {
  const input = body || {};
  let poId = input.poId;
  if (!Number.isInteger(poId) || poId <= 0) throw new HttpError(400, 'Choose a purchase order.');
  if (!Array.isArray(input.lines)) throw new HttpError(400, 'Enter an accepted or rejected quantity on at least one line.');

  const deliveryReceiptNo = input.deliveryReceiptNo == null ? null : String(input.deliveryReceiptNo).trim() || null;
  const remarks = input.remarks == null ? null : String(input.remarks).trim() || null;
  const checked = [];
  const seen = [];

  for (const source of input.lines) {
    const line = source || {};
    const poLineId = line.poLineId;
    if (!Number.isInteger(poLineId) || poLineId <= 0) throw new HttpError(400, 'A purchase order line is missing.');
    if (seen.includes(poLineId)) throw new HttpError(400, 'List each purchase order line only once.');
    seen.push(poLineId);

    const acceptedValue = line.accepted === '' || line.accepted == null ? 0 : line.accepted;
    const rejectedValue = line.rejected === '' || line.rejected == null ? 0 : line.rejected;
    const accepted = cleanQuantity(acceptedValue);
    const rejected = cleanQuantity(rejectedValue);
    if (accepted === 0 && rejected === 0) continue;

    let rejectKind = null;
    let rejectNote = null;
    if (rejected > 0) {
      rejectKind = line.rejectKind;
      rejectNote = line.rejectNote == null ? '' : String(line.rejectNote).trim();
      if (!['damaged', 'wrong_item'].includes(rejectKind) || !rejectNote) {
        throw new HttpError(400, 'choose a reason and write a short note for the rejected units.');
      }
      if (rejectNote.length > 200) throw new HttpError(400, 'The note can be 200 characters at most.');
    }

    const seenReceived = line.seenReceived;
    if (typeof seenReceived !== 'number' || !Number.isFinite(seenReceived)) {
      throw new HttpError(400, 'This purchase order changed since you opened it. Reload the page and check the quantities.');
    }

    checked.push({
      poLineId,
      accepted,
      rejected,
      rejectKind,
      rejectNote,
      seenReceived: Math.round(seenReceived * 100) / 100,
    });
  }

  if (checked.length === 0) throw new HttpError(400, 'Enter an accepted or rejected quantity on at least one line.');
  return { poId, deliveryReceiptNo, remarks, lines: checked };
}

module.exports = { validateReportInput };
