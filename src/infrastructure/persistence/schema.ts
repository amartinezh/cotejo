/**
 * Esquema SQLite. Idempotente (CREATE TABLE IF NOT EXISTS) para que el seed y
 * el procesamiento puedan correrse multiples veces sin romper nada.
 *
 * Modelo: las solicitudes (seed) y las ofertas (extraidas) viven separadas y
 * NO comparten claves; la tabla `reconciliation_decisions` es justamente el
 * puente que el sistema construye, con su traza (carril, candidatos, motivo).
 */
import type BetterSqlite3 from "better-sqlite3";

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS purchase_requests (
  request_id TEXT PRIMARY KEY,
  title      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS request_items (
  request_id  TEXT    NOT NULL,
  item_id     INTEGER NOT NULL,
  description TEXT    NOT NULL,
  quantity    REAL    NOT NULL,
  unit        TEXT    NOT NULL,
  PRIMARY KEY (request_id, item_id),
  FOREIGN KEY (request_id) REFERENCES purchase_requests(request_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS offers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_name  TEXT,
  quotation_code TEXT,
  date           TEXT,
  conditions     TEXT,
  source_file    TEXT NOT NULL,
  format         TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offer_items (
  offer_id      INTEGER NOT NULL,
  line_no       INTEGER NOT NULL,
  supplier_code TEXT,
  description   TEXT NOT NULL,
  quantity      REAL,
  unit          TEXT,
  unit_price    REAL,
  notes         TEXT,
  PRIMARY KEY (offer_id, line_no),
  FOREIGN KEY (offer_id) REFERENCES offers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reconciliations (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id     INTEGER NOT NULL,
  request_id   TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  FOREIGN KEY (offer_id)   REFERENCES offers(id) ON DELETE CASCADE,
  FOREIGN KEY (request_id) REFERENCES purchase_requests(request_id)
);

CREATE TABLE IF NOT EXISTS reconciliation_decisions (
  reconciliation_id    INTEGER NOT NULL,
  offer_line_no        INTEGER,
  request_item_id      INTEGER,
  status               TEXT NOT NULL,
  label                TEXT NOT NULL,
  description_relation TEXT NOT NULL,
  quantity_relation    TEXT NOT NULL,
  needs_review         INTEGER NOT NULL,
  requested_quantity   REAL,
  offered_quantity     REAL,
  confidence           REAL NOT NULL,
  lane                 TEXT NOT NULL,
  rationale            TEXT NOT NULL,
  candidates_json      TEXT NOT NULL,
  request_description  TEXT,
  offer_description    TEXT,
  offer_notes          TEXT,
  FOREIGN KEY (reconciliation_id) REFERENCES reconciliations(id) ON DELETE CASCADE
);
`;

export function initSchema(db: BetterSqlite3.Database): void {
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_SQL);
}
