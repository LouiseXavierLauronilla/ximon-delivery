-- Shared tables used by every module. Safe to run more than once.
-- Module tables go in their own files: 10_item.sql, 20_requisition.sql, 30_issuance.sql, 40_purchasing.sql ...
-- Money is whole centavos. Quantities are numbers rounded to 2 decimals. Dates are text: 2026-11-17 or 2026-11-17 09:30:00.

-- How to read these .sql files:
--   CREATE TABLE IF NOT EXISTS  makes the table only if it is not there yet
--   PRIMARY KEY   the id of each row (AUTOINCREMENT: it counts up by itself)
--   NOT NULL      must be filled in          UNIQUE   no two rows can have the same value
--   DEFAULT       used when no value is given
--   REFERENCES    must match a row in another table (a foreign key)
--   CHECK         a rule that the database enforces
--
-- People who can log in. The Role decides what each one may do.
CREATE TABLE IF NOT EXISTS AppUser (
  UserId       INTEGER PRIMARY KEY AUTOINCREMENT,
  FullName     TEXT NOT NULL,
  Username     TEXT NOT NULL UNIQUE COLLATE NOCASE,
  PasswordHash TEXT NOT NULL,  -- a scrambled copy, never the real password
  Role         TEXT NOT NULL CHECK (Role IN ('owner','foreman','custodian','purchaser','verifier')),
  IsActive     INTEGER NOT NULL DEFAULT 1,
  CreatedAt    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Jobs and their material budget.
CREATE TABLE IF NOT EXISTS Project (
  ProjectId              INTEGER PRIMARY KEY AUTOINCREMENT,
  Code                   TEXT NOT NULL UNIQUE,
  Name                   TEXT NOT NULL,
  MaterialBudgetCentavos INTEGER NOT NULL DEFAULT 0,
  Status                 TEXT NOT NULL DEFAULT 'active'
);

-- Limits saved as data. No screen uses them yet.
CREATE TABLE IF NOT EXISTS Setting (
  SettingKey   TEXT PRIMARY KEY,
  SettingValue TEXT NOT NULL,
  Description  TEXT
);

-- Remembers the last number used, to make RF-2026-0001, RF-2026-0002 and so on.
CREATE TABLE IF NOT EXISTS NumberSequence (
  DocType    TEXT NOT NULL,
  DocYear    INTEGER NOT NULL,
  LastNumber INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (DocType, DocYear)
);

-- One row for every status change of any document. The History tables on the pages come from here.
CREATE TABLE IF NOT EXISTS StatusHistory (
  HistoryId  INTEGER PRIMARY KEY AUTOINCREMENT,
  DocType    TEXT NOT NULL,
  DocId      INTEGER NOT NULL,
  FromStatus TEXT,
  ToStatus   TEXT NOT NULL,
  ChangedBy  INTEGER NOT NULL REFERENCES AppUser(UserId),
  ChangedAt  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  Reason     TEXT
);

-- For uploaded files. Not used yet.
CREATE TABLE IF NOT EXISTS Attachment (
  AttachmentId INTEGER PRIMARY KEY AUTOINCREMENT,
  DocType      TEXT NOT NULL,
  DocId        INTEGER NOT NULL,
  FilePath     TEXT NOT NULL,
  OriginalName TEXT NOT NULL,
  MimeType     TEXT,
  SizeBytes    INTEGER,
  UploadedBy   INTEGER NOT NULL REFERENCES AppUser(UserId),
  UploadedAt   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
