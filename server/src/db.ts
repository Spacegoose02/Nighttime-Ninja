import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Row = Record<string, unknown>;

// Each entry runs once, in order. Never edit a shipped migration; append a new one.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    name TEXT NOT NULL,
    google_sub TEXT UNIQUE,
    avatar TEXT NOT NULL DEFAULT 'classic',
    theme TEXT NOT NULL DEFAULT 'forest',
    units TEXT NOT NULL DEFAULT 'us',
    is_admin INTEGER NOT NULL DEFAULT 0,
    last_home_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE pair_codes (
    code TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE homes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    join_code TEXT NOT NULL UNIQUE,
    calendar_token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE home_members (
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('manager', 'member')),
    joined_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (home_id, user_id)
  );
  CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    last_used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE items (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    location TEXT NOT NULL DEFAULT 'Pantry',
    icon TEXT,
    photo TEXT,
    quantity REAL NOT NULL DEFAULT 0,
    unit TEXT,
    low_threshold REAL,
    barcode TEXT,
    expires_on TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX items_home ON items(home_id);
  CREATE TABLE inventory_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    item_id TEXT,
    item_name TEXT NOT NULL,
    delta REAL NOT NULL,
    unit TEXT,
    quantity_after REAL,
    reason TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX inventory_history_home ON inventory_history(home_id, created_at);
  CREATE TABLE recipes (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    servings INTEGER,
    prep_minutes INTEGER,
    cook_minutes INTEGER,
    source_url TEXT,
    image TEXT,
    instructions TEXT NOT NULL DEFAULT '[]',
    tags TEXT NOT NULL DEFAULT '[]',
    is_public INTEGER NOT NULL DEFAULT 0,
    share_slug TEXT UNIQUE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX recipes_home ON recipes(home_id);
  CREATE TABLE recipe_ingredients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    quantity REAL,
    unit TEXT,
    note TEXT,
    optional INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX recipe_ingredients_recipe ON recipe_ingredients(recipe_id);
  CREATE TABLE shopping_items (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    quantity REAL,
    unit TEXT,
    category TEXT NOT NULL DEFAULT 'Other',
    note TEXT,
    checked INTEGER NOT NULL DEFAULT 0,
    added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    checked_at TEXT
  );
  CREATE INDEX shopping_home ON shopping_items(home_id, checked);
  CREATE TABLE shopping_history (
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    name_key TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    times_bought INTEGER NOT NULL DEFAULT 0,
    last_bought_at TEXT,
    PRIMARY KEY (home_id, name_key)
  );
  CREATE TABLE meal_plan (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    slot TEXT NOT NULL DEFAULT 'dinner',
    recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
    title TEXT,
    note TEXT,
    cooked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX meal_plan_home ON meal_plan(home_id, date);
  CREATE TABLE feeds (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE home_settings (
    home_id TEXT PRIMARY KEY REFERENCES homes(id) ON DELETE CASCADE,
    zip_code TEXT,
    stores TEXT NOT NULL DEFAULT '["walmart","foodlion","kroger","bjs","samsclub"]',
    kroger_location_id TEXT
  );
  `,
  // Stronger sign-in: passwords, two-factor codes, passkeys, session management, server settings.
  `
  ALTER TABLE users ADD COLUMN username TEXT COLLATE NOCASE;
  ALTER TABLE users ADD COLUMN password_hash TEXT;
  ALTER TABLE users ADD COLUMN totp_secret TEXT;
  ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
  ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX users_username ON users(username);
  ALTER TABLE sessions ADD COLUMN user_agent TEXT;
  ALTER TABLE sessions ADD COLUMN ip TEXT;
  ALTER TABLE sessions ADD COLUMN method TEXT;
  ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;
  CREATE TABLE recovery_codes (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at TEXT,
    PRIMARY KEY (user_id, code_hash)
  );
  CREATE TABLE mfa_tickets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    method TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_used_at TEXT
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);
  CREATE TABLE webauthn_challenges (
    id TEXT PRIMARY KEY,
    challenge TEXT NOT NULL,
    user_id TEXT,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE server_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // Hand-picked matches between recipe ingredients and pantry items.
  `
  CREATE TABLE ingredient_links (
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    ingredient_key TEXT NOT NULL,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (home_id, ingredient_key)
  );
  `,
  // Each home's own pantry locations and category labels (NULL = the built-in lists), and a one-tap "running low" flag.
  `
  ALTER TABLE home_settings ADD COLUMN locations TEXT;
  ALTER TABLE home_settings ADD COLUMN categories TEXT;
  ALTER TABLE items ADD COLUMN marked_low INTEGER NOT NULL DEFAULT 0;
  `,
  // AI chats with Rocco and Gordy, kept per person so old ones can be archived and reopened.
  `
  CREATE TABLE ai_chats (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    messages TEXT NOT NULL DEFAULT '[]',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX ai_chats_owner ON ai_chats(home_id, user_id, kind, updated_at);
  `,
  // Favorite recipes, star ratings and the household's own notes; a log of every time a recipe was cooked;
  // pantry changes that were undone.
  `
  ALTER TABLE recipes ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE recipes ADD COLUMN rating INTEGER;
  ALTER TABLE recipes ADD COLUMN notes TEXT NOT NULL DEFAULT '';
  CREATE TABLE recipe_cooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    cooked_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX recipe_cooks_recipe ON recipe_cooks(recipe_id, cooked_at);
  INSERT INTO recipe_cooks (home_id, recipe_id, cooked_at)
    SELECT home_id, recipe_id, cooked_at FROM meal_plan WHERE recipe_id IS NOT NULL AND cooked_at IS NOT NULL;
  ALTER TABLE inventory_history ADD COLUMN undone_at TEXT;
  `,
  // Who's cooking each planned meal, and each home's shopping orders for the stores it goes to.
  `
  ALTER TABLE meal_plan ADD COLUMN cook_id TEXT REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE home_settings ADD COLUMN store_layouts TEXT NOT NULL DEFAULT '[]';
  `,
  // When something went into the freezer, and recipe collections ("Weeknight", "Holidays").
  `
  ALTER TABLE items ADD COLUMN frozen_on TEXT;
  UPDATE items SET frozen_on = date(updated_at) WHERE lower(location) LIKE '%freez%';
  ALTER TABLE recipes ADD COLUMN collections TEXT NOT NULL DEFAULT '[]';
  `,
  // Each person's diets and allergies in a home, and AI nutrition estimates per recipe.
  `
  ALTER TABLE home_members ADD COLUMN diets TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE home_members ADD COLUMN allergies TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE recipes ADD COLUMN nutrition TEXT;
  `,
  // What things cost: the price paid for each shopping list item, and where.
  `
  ALTER TABLE shopping_items ADD COLUMN price REAL;
  ALTER TABLE shopping_items ADD COLUMN store TEXT;
  CREATE INDEX shopping_bought ON shopping_items(home_id, checked, checked_at);
  `,
  // Phone and browser reminders: where to send them, which ones each person wants, and which already went out.
  `
  CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX push_user ON push_subscriptions(user_id);
  ALTER TABLE users ADD COLUMN reminders TEXT NOT NULL DEFAULT '{"expiring":true,"plan":true,"list":true}';
  CREATE TABLE reminders_sent (
    key TEXT PRIMARY KEY,
    sent_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // Shopping: which pantry change a check-off made (so unchecking can put it back), and "cleared from the cart"
  // as its own flag instead of moving the purchase date.
  `
  ALTER TABLE shopping_items ADD COLUMN stock_history_id INTEGER;
  ALTER TABLE shopping_items ADD COLUMN cleared INTEGER NOT NULL DEFAULT 0;
  `,
  // More than one shopping list per home ("Main", "Quick trip", "Long term"). Every home's existing list becomes Main.
  `
  CREATE TABLE shopping_lists (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX shopping_lists_home ON shopping_lists(home_id, position);
  INSERT INTO shopping_lists (id, home_id, name, position)
    SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' ||
      substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), id, 'Main', 0
    FROM homes;
  ALTER TABLE shopping_items ADD COLUMN list_id TEXT REFERENCES shopping_lists(id) ON DELETE CASCADE;
  UPDATE shopping_items SET list_id = (SELECT l.id FROM shopping_lists l WHERE l.home_id = shopping_items.home_id);
  CREATE INDEX shopping_list_items ON shopping_items(list_id, checked);
  `,
  // Kitchen tools: the gear a home owns, so recipes and the AI helpers can skip what they can't make. Empty = not set up.
  `
  ALTER TABLE home_settings ADD COLUMN equipment TEXT NOT NULL DEFAULT '[]';
  `,
  // Pages a home doesn't use (Mixologist, Deals, Feed...), hidden from its menus.
  `
  ALTER TABLE home_settings ADD COLUMN hidden_pages TEXT NOT NULL DEFAULT '[]';
  `,
  // The money a home pays in, for prices, spending and recipe costs (ISO 4217, e.g. USD, EUR, GBP).
  `
  ALTER TABLE home_settings ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';
  `,
  // What the AI helpers used each day, by model, with an estimated cost in US dollars (Settings → Server admin).
  `
  CREATE TABLE ai_usage (
    day TEXT NOT NULL,
    model TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (day, model)
  );
  `,
  // A recipe saved as someone's own take on another one ("my way"), kept linked to the original.
  `
  ALTER TABLE recipes ADD COLUMN parent_id TEXT;
  `,
  // Two-way Google Calendar sync: one connected calendar per home, and which event is which meal.
  `
  CREATE TABLE gcal_links (
    home_id TEXT PRIMARY KEY REFERENCES homes(id) ON DELETE CASCADE,
    user_id TEXT,
    refresh_token TEXT NOT NULL,
    calendar_id TEXT NOT NULL,
    sync_token TEXT,
    last_sync TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE gcal_events (
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    meal_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    etag TEXT NOT NULL DEFAULT '',
    hash TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (home_id, meal_id),
    UNIQUE (home_id, event_id)
  );
  `,
  // Requests: things kids ask for from another app (Den Duty's grocery list), waiting for a grown-up to say yes
  // (onto the list they pick) or no. external_id is the other app's id for the ask, so sending it twice is harmless.
  `
  CREATE TABLE shopping_requests (
    id TEXT PRIMARY KEY,
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    note TEXT,
    requested_by TEXT,
    source TEXT NOT NULL DEFAULT 'app',
    external_id TEXT,
    status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'declined')),
    list_id TEXT REFERENCES shopping_lists(id) ON DELETE SET NULL,
    list_name TEXT,
    item_id TEXT,
    decided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    decided_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX shopping_requests_home ON shopping_requests(home_id, status, created_at);
  CREATE UNIQUE INDEX shopping_requests_external ON shopping_requests(home_id, source, external_id);
  `,
  // Single sign-on through a reverse proxy (Tinyauth, Authelia...): the proxy's username for the person.
  // Recipes another app sent over that must never get a public share link (BookBandit's cookbook recipes).
  // A link to the home's Den Duty, so a Little helpers job can become a one-off chore. The token is sealed.
  `
  ALTER TABLE users ADD COLUMN forward_user TEXT COLLATE NOCASE;
  CREATE UNIQUE INDEX users_forward_user ON users(forward_user);
  ALTER TABLE recipes ADD COLUMN no_public_share INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE denduty_links (
    home_id TEXT PRIMARY KEY REFERENCES homes(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    den_home_id TEXT NOT NULL,
    den_home_name TEXT,
    token TEXT NOT NULL,
    points INTEGER NOT NULL DEFAULT 5,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // Single sign-on with OpenID Connect (Tinyauth, Authelia, Pocket ID...), set up by an admin in Settings → Sign-in.
  // A link ties one person to one account at a provider: by the provider's subject once they've signed in, or by the
  // provider username an admin typed before that. The client secret is sealed with the session secret.
  `
  CREATE TABLE oidc_providers (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'generic',
    name TEXT NOT NULL,
    issuer TEXT NOT NULL,
    client_id TEXT NOT NULL,
    client_secret TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT '',
    auto_create INTEGER NOT NULL DEFAULT 0,
    show_on_login INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE oidc_links (
    provider_id TEXT NOT NULL REFERENCES oidc_providers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject TEXT,
    username TEXT COLLATE NOCASE,
    email TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (provider_id, user_id)
  );
  CREATE UNIQUE INDEX oidc_links_subject ON oidc_links(provider_id, subject);
  CREATE UNIQUE INDEX oidc_links_username ON oidc_links(provider_id, username);
  `,
  // What one of a pantry item holds, in another unit: "each can is 15 oz", so cooking can take ounces out of cans.
  `
  ALTER TABLE items ADD COLUMN size_quantity REAL;
  ALTER TABLE items ADD COLUMN size_unit TEXT;
  `,
  // Send the shopping list to a Kroger cart: one connected Kroger account per home (its refresh token sealed with the
  // session secret), and which product each item name was matched to last time.
  `
  CREATE TABLE kroger_links (
    home_id TEXT PRIMARY KEY REFERENCES homes(id) ON DELETE CASCADE,
    user_id TEXT,
    refresh_token TEXT NOT NULL,
    last_sent TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE kroger_picks (
    home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
    name_key TEXT NOT NULL,
    upc TEXT NOT NULL,
    PRIMARY KEY (home_id, name_key)
  );
  `,
  // Read-only API tokens: an AI assistant or dashboard that can look but not change anything.
  `
  ALTER TABLE api_tokens ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0;
  `,
  // Put things on the shopping list by themselves when they run low (a home setting, off until a manager turns it on).
  `
  ALTER TABLE home_settings ADD COLUMN auto_list_low INTEGER NOT NULL DEFAULT 0;
  `,
];

export function openDb(dataDir: string): DatabaseSync {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'nighttime-ninja.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  backupBeforeUpgrade(db, dataDir);
  migrate(db);
  return db;
}

/**
 * Copies the database into data/backups before a release changes it, so an upgrade can always be undone.
 * Same naming as backup.ts, which lists, downloads and trims these.
 */
function backupBeforeUpgrade(db: DatabaseSync, dataDir: string): void {
  const version = Number((db.prepare('PRAGMA user_version').get() as Row).user_version);
  if (version === 0 || version >= MIGRATIONS.length) return;
  const dir = path.join(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');
  const file = path.join(dir, `nighttime-ninja-upgrade-${stamp}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(dir).filter((n) => /^nighttime-ninja-upgrade-.*\.db$/.test(n)).sort().reverse().slice(3);
  for (const n of old) fs.rmSync(path.join(dir, n), { force: true });
}

/** How many migrations this release knows. A database with a higher user_version came from a newer release. */
export const SCHEMA_VERSION = MIGRATIONS.length;

export function openMemoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

/** Brings a database up to this release's schema. Safe to run again: it only applies what's missing. */
export function migrate(db: DatabaseSync): void {
  const version = Number((db.prepare('PRAGMA user_version').get() as Row).user_version);
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

/** Runs fn inside a transaction. */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
