-- Delivery: one receiving report per delivery visit, one line per PO line that arrived.
CREATE TABLE IF NOT EXISTS ReceivingReport (
  ReportId          INTEGER PRIMARY KEY AUTOINCREMENT,
  ReportNumber      TEXT NOT NULL UNIQUE,
  PurchaseOrderId   INTEGER NOT NULL REFERENCES PurchaseOrder(PurchaseOrderId),
  DeliveryReceiptNo TEXT,
  Remarks           TEXT,
  ReceivedBy        INTEGER NOT NULL REFERENCES AppUser(UserId),
  ReceivedAt        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS ReceivingLine (
  ReportLineId INTEGER PRIMARY KEY AUTOINCREMENT,
  ReportId     INTEGER NOT NULL REFERENCES ReceivingReport(ReportId),
  PoLineId     INTEGER NOT NULL REFERENCES POLine(PoLineId),
  ItemId       INTEGER NOT NULL REFERENCES Item(ItemId),
  QtyAccepted  REAL NOT NULL DEFAULT 0 CHECK (QtyAccepted >= 0),
  QtyRejected  REAL NOT NULL DEFAULT 0 CHECK (QtyRejected >= 0),
  RejectKind   TEXT CHECK (RejectKind IN ('damaged','wrong_item')),
  RejectNote   TEXT,
  UNIQUE (ReportId, PoLineId),
  CHECK (QtyAccepted + QtyRejected > 0),
  CHECK (QtyRejected = 0 OR (RejectKind IS NOT NULL AND RejectNote IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS IX_ReceivingReport_PO ON ReceivingReport(PurchaseOrderId);
CREATE INDEX IF NOT EXISTS IX_ReceivingLine_Report ON ReceivingLine(ReportId);

-- Added at the late-delivery step: one row per PO the purchaser was already told about.
CREATE TABLE IF NOT EXISTS LateDeliveryNotice (
  PurchaseOrderId INTEGER PRIMARY KEY REFERENCES PurchaseOrder(PurchaseOrderId),
  NotifiedAt      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Limits are settings, not numbers in the code.
INSERT OR IGNORE INTO Setting (SettingKey, SettingValue, Description) VALUES   
('delivery_photo_max_kb', '5120', 'Largest delivery photo, in kilobytes'),
('delivery_photos_per_report', '5', 'Most photos on one receiving report');
