-- 题库站的 D1 结构：和 server/database.js 的 SQLite 表一一对应，
-- files 表多存 size/hash 以便在 KV 里做去重和容量核算。
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  created INTEGER NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  last_login INTEGER,
  paid INTEGER NOT NULL DEFAULT 0,
  bonus INTEGER NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT '',
  free INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS limits (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem TEXT NOT NULL,
  revision INTEGER NOT NULL,
  body TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  UNIQUE (owner, problem)
);

CREATE TABLE IF NOT EXISTS files (
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  size INTEGER NOT NULL,
  hash TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (owner, id)
);

CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner);
CREATE INDEX IF NOT EXISTS limits_expires ON limits(expires);
CREATE INDEX IF NOT EXISTS records_owner ON records(owner);

-- 手札币流水：每次加币/扣币/赠送都记一条，账能逐笔核对。
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  delta_paid INTEGER NOT NULL DEFAULT 0,
  delta_bonus INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_cny REAL NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS ledger_owner ON ledger(owner);

-- 充值订单：唯一尾数金额用于人工核对，确认到账后写 ledger。
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  tier TEXT NOT NULL,
  cents INTEGER NOT NULL,
  coins INTEGER NOT NULL,
  bonus INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  promo INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  claimed_at INTEGER,
  paid_at INTEGER,
  operator TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS orders_owner ON orders(owner);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
