// backend/db/database.js
// sql.js — pure JS SQLite, no native deps, works on all platforms
const initSqlJs = require("sql.js");
const path      = require("path");
const bcrypt    = require("bcryptjs");
const fs        = require("fs");

// Railway persistent volume at /data; override with DB_PATH env var for local dev
const DB_PATH = process.env.DB_PATH || "/data/store.db";

let _db = null;
let _SQL = null;
let _persistTimer = null;
let _batchMode = false;

// ── Persist ─────────────────────────────────────────────────────────────────
// Debounced by default (16ms), immediate in sync writes, skipped in batch mode
const persist = (immediate = false) => {
  if (_batchMode) return;
  if (immediate) {
    try { fs.writeFileSync(DB_PATH, Buffer.from(_db.export())); }
    catch (e) { console.error("DB persist error:", e.message); }
    return;
  }
  clearTimeout(_persistTimer);
  _persistTimer = setTimeout(() => {
    try { fs.writeFileSync(DB_PATH, Buffer.from(_db.export())); }
    catch (e) { console.error("DB persist error:", e.message); }
  }, 16);
};

// batch(fn) — runs all writes inside fn without persisting after each one,
// then persists exactly once at the end. Used by the import route.
const batch = async (fn) => {
  _batchMode = true;
  try {
    const result = await fn();
    return result;
  } finally {
    _batchMode = false;
    persist(true);
  }
};

// ── Core helpers ─────────────────────────────────────────────────────────────
const run = (sql, params = []) => {
  try {
    _db.run(sql, params);
    const lastInsertRowid = _db.exec("SELECT last_insert_rowid()")[0]?.values[0]?.[0] ?? 0;
    const changes         = _db.exec("SELECT changes()")[0]?.values[0]?.[0] ?? 0;
    persist();
    return Promise.resolve({ lastInsertRowid: Number(lastInsertRowid), changes: Number(changes) });
  } catch (e) { return Promise.reject(e); }
};

const get = (sql, params = []) => {
  try {
    const stmt = _db.prepare(sql);
    stmt.bind(params);
    const row = stmt.step() ? stmt.getAsObject() : undefined;
    stmt.free();
    return Promise.resolve(row);
  } catch (e) { return Promise.reject(e); }
};

const all = (sql, params = []) => {
  try {
    const results = _db.exec(sql, params);
    if (!results.length) return Promise.resolve([]);
    const { columns, values } = results[0];
    return Promise.resolve(
      values.map(v => Object.fromEntries(columns.map((c, i) => [c, v[i]])))
    );
  } catch (e) { return Promise.reject(e); }
};

// ── Schema ───────────────────────────────────────────────────────────────────
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS outlets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE,
    address    TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS categories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    parent_id  INTEGER,
    outlet_id  INTEGER NOT NULL,
    sort_order INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS products (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    category_id INTEGER NOT NULL,
    outlet_id   INTEGER NOT NULL,
    price       REAL DEFAULT 0,
    sku         TEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS inventory (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id         INTEGER NOT NULL,
    outlet_id          INTEGER NOT NULL,
    quantity           INTEGER DEFAULT 0,
    low_stock_threshold INTEGER DEFAULT 5,
    updated_at         DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(product_id, outlet_id)
  );
  CREATE TABLE IF NOT EXISTS restock_log (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id       INTEGER NOT NULL,
    outlet_id        INTEGER NOT NULL,
    qty_added        INTEGER NOT NULL,
    note             TEXT DEFAULT '',
    by_user          TEXT DEFAULT 'system',
    created_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
    source_sales_id  INTEGER
  );
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'manager',
    outlet_id     INTEGER,
    display_name  TEXT,
    active        INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS approvals (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    type       TEXT NOT NULL,
    payload    TEXT NOT NULL,
    reason     TEXT DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'pending',
    created_by TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    decided_by TEXT,
    decided_at DATETIME,
    is_demo    INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    tool       TEXT NOT NULL,
    args       TEXT NOT NULL,
    decision   TEXT NOT NULL,
    reason     TEXT DEFAULT '',
    user       TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS suppliers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE,
    email      TEXT DEFAULT '',
    contact    TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    is_demo    INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS supplier_prices (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id    INTEGER NOT NULL,
    sku            TEXT NOT NULL,
    agreed_price   REAL NOT NULL,
    effective_date DATE NOT NULL DEFAULT (date('now')),
    is_demo        INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS bills (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id       INTEGER,
    supplier_name_raw TEXT,
    invoice_number    TEXT,
    bill_date         TEXT,
    store_id          INTEGER NOT NULL,
    image_path        TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'processing',
    subtotal          REAL,
    tax               REAL,
    total             REAL,
    model_used        TEXT,
    checks            TEXT,
    created_by        TEXT,
    created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
    is_demo           INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS bill_lines (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    bill_id            INTEGER NOT NULL,
    description        TEXT NOT NULL,
    qty                REAL NOT NULL,
    unit_price         REAL NOT NULL,
    line_total         REAL NOT NULL,
    printed_row        INTEGER,
    sku                TEXT,
    product_id         INTEGER,
    match_confidence   REAL,
    overcharge_amount  REAL NOT NULL DEFAULT 0,
    is_demo            INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sales (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    outlet_id  INTEGER NOT NULL,
    qty        REAL NOT NULL,
    unit_price REAL DEFAULT 0,
    sale_date  DATE NOT NULL,
    source     TEXT NOT NULL DEFAULT 'csv',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    is_demo    INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS insights (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    type        TEXT NOT NULL,
    severity    TEXT NOT NULL DEFAULT 'info',
    store_id    INTEGER,
    sku         TEXT,
    supplier_id INTEGER,
    impact_usd  REAL DEFAULT 0,
    explanation TEXT NOT NULL,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    is_demo     INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS usage (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    model               TEXT NOT NULL,
    input_tokens        INTEGER NOT NULL DEFAULT 0,
    output_tokens       INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
    cost_usd            REAL NOT NULL DEFAULT 0,
    route               TEXT NOT NULL,
    user                TEXT,
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`;

// ── Seed ─────────────────────────────────────────────────────────────────────
// Seeds exactly one admin account on first boot, from env vars — there is no
// hardcoded default login, and "boss" is never created here or anywhere else.
// Gated on the users table (not outlets), so it still seeds on a fresh DB
// that already has catalog data for some reason.
const seed = () => {
  const userCount = _db.exec("SELECT COUNT(*) FROM users")[0]?.values[0]?.[0] ?? 0;
  if (userCount > 0) return;

  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.warn("⚠️  No admin account exists yet, and ADMIN_EMAIL/ADMIN_PASSWORD are not set.");
    console.warn("    Set both in .env and restart the server to create the first admin account.");
    return;
  }

  console.log("🌱 Seeding admin account…");
  _db.run("INSERT INTO users (username,password_hash,role,display_name) VALUES (?,?,?,?)",
    [ADMIN_EMAIL, bcrypt.hashSync(ADMIN_PASSWORD, 10), "admin", ADMIN_NAME || "Mel"]);
  persist(true);
  console.log(`✅ Seeded admin account: ${ADMIN_EMAIL}`);
};

// Adds a column to an existing table if it's not there yet — SQLite has no
// "ADD COLUMN IF NOT EXISTS", so check pragma first. Only needed for a DB
// created before a column existed; a fresh CREATE TABLE already has it.
const ensureColumn = (table, column, definition) => {
  const info = _db.exec(`PRAGMA table_info(${table})`);
  const cols = info[0]?.values.map(v => v[1]) || [];
  if (!cols.includes(column)) _db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
};

const BOSS_USERNAME = "boss";
// TEXT columns across the schema that record a username but aren't a users FK.
const BOSS_REFERENCE_COLUMNS = [
  ["bills", "created_by"], ["approvals", "created_by"], ["approvals", "decided_by"],
  ["restock_log", "by_user"], ["audit_log", "user"],
];

const bossIsReferenced = () =>
  BOSS_REFERENCE_COLUMNS.some(([table, col]) =>
    _db.exec(`SELECT 1 FROM ${table} WHERE ${col} = ? LIMIT 1`, [BOSS_USERNAME])[0]?.values?.length
  );

// Runs on every boot, unlike seed() (which only fires once on an empty
// table): creates the configured admin if it doesn't exist yet, and removes
// the legacy "boss" account — deleted outright if nothing references it,
// otherwise just disabled so old records stay intact. Never logs a password.
const ensureAdmin = () => {
  ensureColumn("users", "display_name", "TEXT");
  ensureColumn("users", "active", "INTEGER NOT NULL DEFAULT 1");

  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const existing = _db.exec("SELECT id FROM users WHERE username = ?", [ADMIN_EMAIL])[0]?.values[0];
    if (!existing) {
      _db.run("INSERT INTO users (username,password_hash,role,display_name,active) VALUES (?,?,?,?,1)",
        [ADMIN_EMAIL, bcrypt.hashSync(ADMIN_PASSWORD, 10), "admin", ADMIN_NAME || "Mel"]);
      console.log(`✅ Created admin account: ${ADMIN_EMAIL} (${ADMIN_NAME || "Mel"})`);
    }
  }

  if (ADMIN_EMAIL?.toLowerCase() !== BOSS_USERNAME) {
    const boss = _db.exec("SELECT id FROM users WHERE username = ?", [BOSS_USERNAME])[0]?.values[0];
    if (boss) {
      if (bossIsReferenced()) {
        _db.run("UPDATE users SET active = 0 WHERE username = ?", [BOSS_USERNAME]);
        console.log("🔒 Disabled legacy 'boss' account (existing records still reference it)");
      } else {
        _db.run("DELETE FROM users WHERE username = ?", [BOSS_USERNAME]);
        console.log("🗑️  Deleted legacy 'boss' account (no records reference it)");
      }
    }
  }
  persist(true);
};

// One-time backfill: any `sales` row inserted before CSV import also wrote a
// mirroring restock_log entry (the Restock Agent's days-of-cover math only
// reads restock_log — see tools/getSales.js) gets a matching entry now, dated
// to the original sale_date so it falls in the right 30/90-day window.
// routes/import.js writes both tables itself for every import from here on,
// so a LEFT JOIN with no restock_log match is exactly the backlog to fix.
const backfillSalesMirror = () => {
  ensureColumn("restock_log", "source_sales_id", "INTEGER");
  const rows = _db.exec(`
    SELECT s.id, s.product_id, s.outlet_id, s.qty, s.sale_date
    FROM sales s LEFT JOIN restock_log r ON r.source_sales_id = s.id
    WHERE r.id IS NULL
  `)[0]?.values || [];
  for (const [id, product_id, outlet_id, qty, sale_date] of rows) {
    _db.run(
      "INSERT INTO restock_log (product_id,outlet_id,qty_added,note,by_user,created_at,source_sales_id) VALUES (?,?,?,?,?,?,?)",
      [product_id, outlet_id, -qty, "sale (backfilled from import)", "system", `${sale_date} 12:00:00`, id]
    );
  }
  if (rows.length) {
    persist(true);
    console.log(`↺ Backfilled ${rows.length} restock_log row(s) from previously-imported sales.`);
  }
};

// ── Demo-data columns ────────────────────────────────────────────────────────
// Migration only — a fresh CREATE TABLE above already has these. Needed so
// an existing production DB (created before is_demo existed) gets them too.
const ensureDemoColumns = () => {
  for (const table of ["suppliers", "supplier_prices", "bills", "bill_lines", "sales", "approvals", "insights"]) {
    ensureColumn(table, "is_demo", "INTEGER NOT NULL DEFAULT 0");
  }
};

// ── Init ──────────────────────────────────────────────────────────────────────
const dbReady = initSqlJs().then(SQL => {
  _SQL = SQL;
  _db = fs.existsSync(DB_PATH)
    ? new SQL.Database(fs.readFileSync(DB_PATH))
    : new SQL.Database();
  _db.run("PRAGMA foreign_keys = ON");
  _db.run("PRAGMA journal_mode = WAL");
  _db.run(SCHEMA);
  ensureDemoColumns();
  seed();
  ensureAdmin();
  backfillSalesMirror();
  console.log("✅ Database ready");
  return { run, get, all };
});

// Read-only query for AI-written SQL (Analytics "ask your data"): runs on a throwaway copy of
// the database with query_only on, so even a query that slipped past the SQL guard can't change
// real data. Returns { columns, rows }.
const queryReadOnly = (sql, params = []) => {
  const copy = new _SQL.Database(_db.export());
  try {
    copy.run("PRAGMA query_only = ON");
    const res = copy.exec(sql, params);
    return res.length ? { columns: res[0].columns, rows: res[0].values } : { columns: [], rows: [] };
  } finally {
    copy.close();
  }
};

module.exports = { run, get, all, batch, dbReady, queryReadOnly };
