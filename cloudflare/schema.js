// D1 batch statements are transactional. No synchronous SQLite or local filesystem.
const schema = [
  'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner)',
  'CREATE TABLE IF NOT EXISTS links(digest TEXT PRIMARY KEY,email TEXT NOT NULL,purpose TEXT NOT NULL,expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS links_email ON links(email)',
  'CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS records(owner TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(owner,id))',
  'CREATE TABLE IF NOT EXISTS file_chunks(owner TEXT NOT NULL,id TEXT NOT NULL,part INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(owner,id,part)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS files(owner TEXT NOT NULL,id TEXT NOT NULL,size INTEGER NOT NULL,hash TEXT NOT NULL,PRIMARY KEY(owner,id))',
  `CREATE TRIGGER IF NOT EXISTS consume_registration AFTER INSERT ON users
   BEGIN DELETE FROM links WHERE email=NEW.email; END`,
  `CREATE TRIGGER IF NOT EXISTS consume_reset AFTER UPDATE OF password ON users
   BEGIN DELETE FROM links WHERE email=NEW.email; DELETE FROM sessions WHERE owner=NEW.id; END`,
  'CREATE TABLE IF NOT EXISTS administrators(owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE)',
  `CREATE TABLE IF NOT EXISTS account_state(owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    created INTEGER, last_login INTEGER, disabled INTEGER NOT NULL DEFAULT 0)`,
  'INSERT OR IGNORE INTO account_state(owner) SELECT id FROM users',
  `CREATE TRIGGER IF NOT EXISTS track_creation AFTER INSERT ON users BEGIN
    INSERT INTO account_state(owner,created) VALUES(NEW.id,unixepoch()*1000); END`,
  `CREATE TRIGGER IF NOT EXISTS track_login AFTER INSERT ON sessions BEGIN
    UPDATE account_state SET last_login=unixepoch()*1000 WHERE owner=NEW.owner; END`,
  `CREATE TABLE IF NOT EXISTS admin_events(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,target TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('disable','enable','revoke')),at INTEGER NOT NULL)`,
  // Recording and enforcing a change must succeed or fail together.
  `CREATE TRIGGER IF NOT EXISTS enforce_admin_event AFTER INSERT ON admin_events BEGIN
    UPDATE account_state SET disabled=(NEW.action='disable') WHERE owner=NEW.target AND NEW.action!='revoke';
    DELETE FROM sessions WHERE owner=NEW.target AND NEW.action!='enable';
  END`
];

export async function initialize(db) {
  try {
    await db.prepare('SELECT 1 FROM admin_events LIMIT 1').first();
  } catch (err) {
    if (!err.message.includes('no such table')) throw err;
    await db.batch(schema.map(sql=>db.prepare(sql)));
  }
}
