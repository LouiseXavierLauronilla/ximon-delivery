// Receiving reports: save the delivery, update the PO and stock, and allocate to an RF.
const fs = require('node:fs');
const path = require('node:path');
const db = require('../db');
const { HttpError } = require('./errors');
const { parseId } = require('./errors');
const { validateReportInput } = require('./deliveryRules');
const { nextNumber } = require('./numbering');
const { recordPoReceipt } = require('./poReceipts');
const { receiveStock, allocateToRequisition } = require('./receipts');
const { notifyRole } = require('./notifications');
const { getNumberSetting } = require('./settings');

function assertCanRead(user) {
  if (!['verifier', 'purchaser', 'owner', 'custodian'].includes(user.role)) {
    throw new HttpError(403, 'You cannot read receiving reports.');
  }
}

// Creates one receiving report and saves all stock, PO and RF changes together.
function createReceivingReport(user, body) {
  if (user.role !== 'verifier') throw new HttpError(403, 'Only the delivery verifier can save receiving reports.');
  const input = validateReportInput(body);

  return db.transaction(() => {
    const po = db.get(
      `SELECT po.PurchaseOrderId, po.PoNumber, po.Status, po.ProjectId, pr.RequisitionId
       FROM PurchaseOrder po
       LEFT JOIN PurchaseRequisition pr ON pr.PurchaseRequisitionId = po.PurchaseRequisitionId
       WHERE po.PurchaseOrderId = @poId`,
      { poId: input.poId }
    );
    if (!po) throw new HttpError(404, 'Purchase order not found.');
    if (po.Status === 'closed') throw new HttpError(409, `${po.PoNumber} is already closed, so nothing more can be received on it.`);

    const cleanedLines = [];
    for (let index = 0; index < input.lines.length; index++) {
      const sent = input.lines[index];
      const row = db.get(
        `SELECT l.PoLineId, l.ItemId, i.Code,
                l.Quantity, l.QtyReceived,
                ROUND(l.Quantity - l.QtyReceived, 2) AS Outstanding
         FROM POLine l JOIN Item i ON i.ItemId = l.ItemId
         WHERE l.PoLineId = @poLineId AND l.PurchaseOrderId = @poId`,
        { poLineId: sent.poLineId, poId: input.poId }
      );
      if (!row) throw new HttpError(400, `Line ${index + 1} is not on ${po.PoNumber}.`);
      if (sent.seenReceived !== Math.round(row.QtyReceived * 100) / 100) {
        throw new HttpError(409, 'This purchase order changed since you opened it. Reload the page and check the quantities.');
      }
      const arriving = Math.round((sent.accepted + sent.rejected) * 100) / 100;
      if (arriving > row.Outstanding) {
        throw new HttpError(400, `${row.Code}: only ${row.Outstanding} still expected on ${po.PoNumber}.`);
      }
      cleanedLines.push({ ...sent, itemId: row.ItemId, code: row.Code });
    }

    const reportNumber = nextNumber('RR');
    const saved = db.run(
      `INSERT INTO ReceivingReport (ReportNumber, PurchaseOrderId, DeliveryReceiptNo, Remarks, ReceivedBy)
       VALUES (@reportNumber, @poId, @deliveryReceiptNo, @remarks, @userId)`,
      {
        reportNumber,
        poId: input.poId,
        deliveryReceiptNo: input.deliveryReceiptNo,
        remarks: input.remarks,
        userId: user.id,
      }
    );
    const reportId = saved.lastId;

    for (const line of cleanedLines) {
      db.run(
        `INSERT INTO ReceivingLine (ReportId, PoLineId, ItemId, QtyAccepted, QtyRejected, RejectKind, RejectNote)
         VALUES (@reportId, @poLineId, @itemId, @accepted, @rejected, @rejectKind, @rejectNote)`,
        {
          reportId,
          poLineId: line.poLineId,
          itemId: line.itemId,
          accepted: line.accepted,
          rejected: line.rejected,
          rejectKind: line.rejectKind,
          rejectNote: line.rejectNote,
        }
      );
    }

    let poStatus = po.Status;
    let slip = null;
    const acceptedLines = cleanedLines.filter((line) => line.accepted > 0);
    if (acceptedLines.length > 0) {
      const received = recordPoReceipt({
        poId: input.poId,
        lines: acceptedLines.map((line) => ({ poLineId: line.poLineId, quantity: line.accepted })),
        userId: user.id,
        reportNumber,
      });
      poStatus = received.poStatus;

      for (const line of received.lines) {
        receiveStock({
          itemId: line.itemId,
          quantity: line.quantity,
          sourceDocument: { type: 'RR', id: reportId, number: reportNumber },
          projectId: received.projectId,
          userId: user.id,
        });
      }

      if (received.requisitionId) {
        const allocation = allocateToRequisition({
          requisitionId: received.requisitionId,
          lines: received.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })),
          userId: user.id,
        });
        slip = allocation.slip;
      }
    }

    const rejectedLines = cleanedLines.filter((line) => line.rejected > 0).length;
    let message = `${reportNumber} on ${po.PoNumber}: the PO is now ${poStatus.replace('_', ' ')}.`;
    if (rejectedLines > 0) message += ` ${rejectedLines} line(s) had damaged or wrong items.`;
    notifyRole('purchaser', message, `/rr.html?id=${reportId}`);
    notifyRole('verifier', message, `/rr.html?id=${reportId}`);

    return { id: reportId, reportNumber, poStatus, slip };
  });
}

// Lists receiving reports, newest first, with optional PO or text search filters.
function listReports(user, filters) {
  assertCanRead(user);
  const po = filters && filters.po ? Number(filters.po) : null;
  const q = filters && filters.q ? String(filters.q).trim() : '';
  const params = {};
  const where = [];
  if (Number.isInteger(po) && po > 0) {
    where.push('rr.PurchaseOrderId = @po');
    params.po = po;
  }
  if (q) {
    where.push('(rr.ReportNumber LIKE @q OR po.PoNumber LIKE @q)');
    params.q = `%${q}%`;
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db.all(
    `SELECT rr.ReportId, rr.ReportNumber, rr.PurchaseOrderId, po.PoNumber,
            substr(rr.ReceivedAt, 1, 16) AS ReceivedAt,
            u.FullName AS ReceivedByName,
            EXISTS (
              SELECT 1 FROM ReceivingLine rl
              WHERE rl.ReportId = rr.ReportId AND rl.QtyRejected > 0
            ) AS HasRejected
     FROM ReceivingReport rr
     JOIN PurchaseOrder po ON po.PurchaseOrderId = rr.PurchaseOrderId
     JOIN AppUser u ON u.UserId = rr.ReceivedBy
     ${whereSql}
     ORDER BY rr.ReportId DESC`,
    params
  );
}

// Gets one report for the report screen. It contains no Purchasing money.
function getReport(user, id) {
  assertCanRead(user);
  const rr = db.get(
    `SELECT rr.ReportId, rr.ReportNumber, rr.PurchaseOrderId, po.PoNumber,
            po.Status AS PoStatus, po.ProjectId, p.Code AS ProjectCode, p.Name AS ProjectName,
            s.Name AS SupplierName, rr.DeliveryReceiptNo, rr.Remarks,
            u.FullName AS ReceivedByName, substr(rr.ReceivedAt, 1, 16) AS ReceivedAt,
            pr.RequisitionId
     FROM ReceivingReport rr
     JOIN PurchaseOrder po ON po.PurchaseOrderId = rr.PurchaseOrderId
     JOIN Supplier s ON s.SupplierId = po.SupplierId
     JOIN Project p ON p.ProjectId = po.ProjectId
     JOIN AppUser u ON u.UserId = rr.ReceivedBy
     LEFT JOIN PurchaseRequisition pr ON pr.PurchaseRequisitionId = po.PurchaseRequisitionId
     WHERE rr.ReportId = @id`,
    { id }
  );
  if (!rr) throw new HttpError(404, 'Receiving report not found.');

  rr.lines = db.all(
    `SELECT rl.ReportLineId, rl.PoLineId, i.Code, i.Description, i.Unit,
            rl.QtyAccepted, rl.QtyRejected, rl.RejectKind, rl.RejectNote
     FROM ReceivingLine rl
     JOIN Item i ON i.ItemId = rl.ItemId
     WHERE rl.ReportId = @id
     ORDER BY rl.ReportLineId`,
    { id }
  );
  rr.photos = db.all(
    `SELECT AttachmentId, OriginalName, MimeType, SizeBytes
     FROM Attachment WHERE DocType = 'RR' AND DocId = @id
     ORDER BY AttachmentId`,
    { id }
  );
  rr.rf = null;
  if (rr.RequisitionId) {
    const rf = db.get('SELECT RequisitionId, RfNumber FROM Requisition WHERE RequisitionId = @id', { id: rr.RequisitionId });
    if (rf) rr.rf = { id: rf.RequisitionId, rfNumber: rf.RfNumber };
  }
  delete rr.RequisitionId;
  delete rr.ProjectId;
  return rr;
}

// Adds one photo to a saved report.
function addPhoto(user, reportId, file) {
  if (user.role !== 'verifier') throw new HttpError(403, 'Only the delivery verifier can add photos.');
  if (!db.get('SELECT 1 AS ok FROM ReceivingReport WHERE ReportId = @reportId', { reportId })) {
    throw new HttpError(404, 'Receiving report not found.');
  }
  if (!file) throw new HttpError(400, 'Choose a photo.');
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.mimetype)) throw new HttpError(400, 'Only JPEG, PNG or WebP photos are accepted.');

  const maxKb = getNumberSetting('delivery_photo_max_kb');
  if (file.size > maxKb * 1024) throw new HttpError(400, `The photo is larger than ${maxKb} KB.`);
  const maxCount = getNumberSetting('delivery_photos_per_report');
  const count = db.get(
    "SELECT COUNT(*) AS n FROM Attachment WHERE DocType = 'RR' AND DocId = @reportId",
    { reportId }
  ).n;
  if (count >= maxCount) throw new HttpError(400, `A report can have at most ${maxCount} photos.`);

  const folder = path.join(__dirname, '..', '..', 'uploads', 'delivery');
  fs.mkdirSync(folder, { recursive: true });
  const extension = file.mimetype === 'image/jpeg' ? 'jpg' : file.mimetype === 'image/png' ? 'png' : 'webp';
  const fileName = `${reportId}-${Date.now()}-${count + 1}.${extension}`;
  const filePath = path.join(folder, fileName);
  fs.writeFileSync(filePath, file.buffer);

  try {
    const saved = db.run(
      `INSERT INTO Attachment (DocType, DocId, FilePath, OriginalName, MimeType, SizeBytes, UploadedBy)
       VALUES ('RR', @reportId, @filePath, @originalName, @mimeType, @sizeBytes, @userId)`,
      {
        reportId,
        filePath,
        originalName: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size,
        userId: user.id,
      }
    );
    return { attachmentId: saved.lastId };
  } catch (err) {
    fs.rmSync(filePath, { force: true });
    throw err;
  }
}

// Gets the photo record for an allowed report viewer.
function getPhoto(user, attachmentId) {
  assertCanRead(user);
  const attachment = db.get(
    `SELECT a.AttachmentId, a.FilePath, a.OriginalName, a.MimeType
     FROM Attachment a
     WHERE a.AttachmentId = @attachmentId AND a.DocType = 'RR'`,
    { attachmentId }
  );
  if (!attachment) throw new HttpError(404, 'Photo not found.');
  return attachment;
}

// The receiving reports linked to one RF in the document trail.
function reportsForRequisition(requisitionId) {
  return db.all(
    `SELECT rr.ReportId, rr.ReportNumber, po.PoNumber, substr(rr.ReceivedAt, 1, 16) AS ReceivedAt
     FROM ReceivingReport rr
     JOIN PurchaseOrder po ON po.PurchaseOrderId = rr.PurchaseOrderId
     JOIN PurchaseRequisition pr ON pr.PurchaseRequisitionId = po.PurchaseRequisitionId
     WHERE pr.RequisitionId = @requisitionId
     ORDER BY rr.ReportId`,
    { requisitionId }
  );
}

// POs whose expected delivery date has passed and which are not closed.
function listLateDeliveries() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  const todayText = `${year}-${month}-${day}`;
  return db.all(
    `SELECT po.PurchaseOrderId, po.PoNumber, po.Status, po.ExpectedDeliveryDate,
            s.Name AS SupplierName,
            CAST(julianday(@today) - julianday(po.ExpectedDeliveryDate) AS INTEGER) AS DaysLate,
            ROUND(COALESCE(SUM(l.Quantity - l.QtyReceived), 0), 2) AS Outstanding
     FROM PurchaseOrder po
     JOIN Supplier s ON s.SupplierId = po.SupplierId
     JOIN POLine l ON l.PurchaseOrderId = po.PurchaseOrderId
     WHERE po.Status IN ('open', 'partly_delivered')
       AND po.ExpectedDeliveryDate IS NOT NULL
       AND po.ExpectedDeliveryDate < @today
     GROUP BY po.PurchaseOrderId
     HAVING ROUND(SUM(l.Quantity - l.QtyReceived), 2) > 0
     ORDER BY po.ExpectedDeliveryDate, po.PurchaseOrderId`,
    { today: todayText }
  );
}

// Announces each late PO once.
function alertLateDeliveries() {
  return db.transaction(() => {
    const announced = [];
    for (const po of listLateDeliveries()) {
      const saved = db.run(
        `INSERT OR IGNORE INTO LateDeliveryNotice (PurchaseOrderId) VALUES (@poId)`,
        { poId: po.PurchaseOrderId }
      );
      if (saved.changes > 0) {
        notifyRole(
          'purchaser',
          `${po.PoNumber} was due on ${po.ExpectedDeliveryDate} and is not closed.`,
          `/po.html?id=${po.PurchaseOrderId}`
        );
        announced.push(po.PoNumber);
      }
    }
    return announced;
  });
}

module.exports = {
  createReceivingReport,
  listReports,
  getReport,
  addPhoto,
  getPhoto,
  reportsForRequisition,
  listLateDeliveries,
  alertLateDeliveries,
};
