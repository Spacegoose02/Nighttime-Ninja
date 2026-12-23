import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-backup-'));
process.env.ALLOW_LOCAL_LOGIN = 'true';

const { openDb, openMemoryDb } = await import('./db.ts');
const { buildApp } = await import('./app.ts');
const { listBackups, makeBackup, restoreBackup } = await import('./backup.ts');
const { clearRateLimit } = await import('./security.ts');
const { DatabaseSync } = await import('node:sqlite');

test('backups are consistent copies and old ones are trimmed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-bk-'));
  const db = openDb(dir);
  for (let i = 0; i < 9; i++) makeBackup(db, dir, 'nightly');
  const list = listBackups(dir);
  assert.equal(list.filter((b) => b.kind === 'nightly').length, 7);
  const copy = new DatabaseSync(path.join(dir, 'backups', list[0].name));
  assert.ok(Number((copy.prepare('PRAGMA user_version').get() as { user_version: number }).user_version) > 0);
  copy.close();
  db.close();
});

test('an upgrade backs up the database first', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-up-'));
  openDb(dir).close();
  // Pretend the database is one release behind.
  const raw = new DatabaseSync(path.join(dir, 'nighttime-ninja.db'));
  const v = Number((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  raw.exec(`PRAGMA user_version = ${v - 1}`);
  raw.close();
  assert.equal(listBackups(dir).length, 0);
  // Re-running the last migration fails (its column already exists), but the backup is made before migrating.
  assert.throws(() => openDb(dir));
  assert.equal(listBackups(dir).filter((b) => b.kind === 'upgrade').length, 1);
});

test('only admins can list, make and download backups', async () => {
  clearRateLimit('local:ip:127.0.0.1');
  const app = await buildApp(openMemoryDb(), { serveWeb: false });
  const login = async (name: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/local', payload: { name } });
    return { cookie: `nn_session=${res.cookies.find((c) => c.name === 'nn_session')!.value}` };
  };
  const admin = await login('Admin');
  const other = await login('Other');
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/backups', headers: other })).statusCode, 403);
  const made = await app.inject({ method: 'POST', url: '/api/admin/backups', headers: admin, payload: {} });
  assert.equal(made.statusCode, 200, made.body);
  const { name } = made.json();
  const list = await app.inject({ method: 'GET', url: '/api/admin/backups', headers: admin });
  assert.ok(list.json().backups.some((b: { name: string }) => b.name === name));
  const dl = await app.inject({ method: 'GET', url: `/api/admin/backups/${name}`, headers: admin });
  assert.equal(dl.statusCode, 200);
  assert.equal(dl.rawPayload.subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/backups/..%2Fnighttime-ninja.db', headers: admin })).statusCode, 404);
  const health = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(health.json().ok, true);
  assert.match(health.json().version, /^\d+\.\d+\.\d+/);
});

test('restoring a backup saves the current state first, then swaps the database while running', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-rs-'));
  const db = openDb(dir);
  db.prepare("INSERT INTO homes (id, name, join_code, calendar_token) VALUES ('h1', 'Before', 'J1', 'C1')").run();
  const before = makeBackup(db, dir, 'manual');
  db.prepare("UPDATE homes SET name = 'After' WHERE id = 'h1'").run();
  db.prepare("INSERT INTO homes (id, name, join_code, calendar_token) VALUES ('h2', 'Later', 'J2', 'C2')").run();

  const out = await restoreBackup(db, dir, before.name);
  assert.equal(out.restored.name, before.name);
  assert.equal(out.saved.kind, 'restore');
  // The same open connection sees the restored data, and can keep writing.
  assert.deepEqual(db.prepare('SELECT id, name FROM homes ORDER BY id').all().map((r) => ({ ...r })), [{ id: 'h1', name: 'Before' }]);
  db.prepare("INSERT INTO homes (id, name, join_code, calendar_token) VALUES ('h3', 'New', 'J3', 'C3')").run();
  // The state just before the restore was kept.
  const saved = new DatabaseSync(path.join(dir, 'backups', out.saved.name), { readOnly: true });
  assert.equal((saved.prepare('SELECT COUNT(*) AS n FROM homes').get() as { n: number }).n, 2);
  saved.close();
  db.close();
  // And it survives a restart.
  const again = openDb(dir);
  assert.deepEqual(again.prepare('SELECT id FROM homes ORDER BY id').all().map((r) => r.id), ['h1', 'h3']);
  assert.equal(listBackups(dir).filter((b) => b.kind === 'upgrade').length, 0);
  again.close();
});

test('restoring brings an older backup up to date and refuses bad files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-rs2-'));
  const db = openDb(dir);
  const old = makeBackup(db, dir, 'manual');
  const latest = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  // Make the backup look older: undo the last four migrations (auto-listing low items, read-only tokens, the Kroger
  // cart tables, then item sizes).
  const raw = new DatabaseSync(path.join(dir, 'backups', old.name));
  raw.exec(`ALTER TABLE home_settings DROP COLUMN auto_list_low; ALTER TABLE api_tokens DROP COLUMN read_only; DROP TABLE kroger_picks; DROP TABLE kroger_links;
    ALTER TABLE items DROP COLUMN size_quantity; ALTER TABLE items DROP COLUMN size_unit; PRAGMA user_version = ${latest - 4}`);
  raw.close();
  await restoreBackup(db, dir, old.name);
  assert.equal(Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), latest);
  assert.ok(db.prepare('PRAGMA table_info(items)').all().some((c) => c.name === 'size_unit'));
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'kroger_links'").get());
  assert.ok(db.prepare('PRAGMA table_info(api_tokens)').all().some((c) => c.name === 'read_only'));

  // A backup from a newer release, a damaged file, and a name the server didn't list are all refused untouched.
  const newer = makeBackup(db, dir, 'manual');
  const n = new DatabaseSync(path.join(dir, 'backups', newer.name));
  n.exec(`PRAGMA user_version = ${latest + 1}`);
  n.close();
  await assert.rejects(restoreBackup(db, dir, newer.name), /newer release/);
  const junk = path.join(dir, 'backups', 'nighttime-ninja-manual-2020-01-01T00-00-00Z.db');
  fs.writeFileSync(junk, 'not a database at all, just some words');
  await assert.rejects(restoreBackup(db, dir, path.basename(junk)), /can't be read|damaged/);
  await assert.rejects(restoreBackup(db, dir, '../nighttime-ninja.db'), /gone/);
  assert.equal(listBackups(dir).filter((b) => b.kind === 'restore').length, 1);
  db.close();
});

test('only admins can restore, and the backup being restored is never trimmed', async () => {
  clearRateLimit('local:ip:127.0.0.1');
  const dataDir = process.env.DATA_DIR!;
  const app = await buildApp(openDb(dataDir), { serveWeb: false });
  const login = async (name: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/local', payload: { name } });
    return { cookie: `nn_session=${res.cookies.find((c) => c.name === 'nn_session')!.value}` };
  };
  const admin = await login('Admin');
  const other = await login('Other');
  const { name } = (await app.inject({ method: 'POST', url: '/api/admin/backups', headers: admin, payload: {} })).json();
  assert.equal((await app.inject({ method: 'POST', url: `/api/admin/backups/${name}/restore`, headers: other, payload: {} })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/admin/backups/nope.db/restore', headers: admin, payload: {} })).statusCode, 404);
  // Fill the "before a restore" slots so the oldest one is next to be trimmed, then restore that one.
  const db = openDb(dataDir);
  for (let i = 0; i < 3; i++) makeBackup(db, dataDir, 'restore');
  db.close();
  const oldest = listBackups(dataDir).filter((b) => b.kind === 'restore').at(-1)!.name;
  const res = await app.inject({ method: 'POST', url: `/api/admin/backups/${oldest}/restore`, headers: admin, payload: {} });
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(listBackups(dataDir).some((b) => b.name === oldest));
  await app.close();
});

test('a home can hide pages it does not use', async () => {
  clearRateLimit('local:ip:127.0.0.1');
  const app = await buildApp(openMemoryDb(), { serveWeb: false });
  const res = await app.inject({ method: 'POST', url: '/api/auth/local', payload: { name: 'Cook' } });
  const headers = { cookie: `nn_session=${res.cookies.find((c) => c.name === 'nn_session')!.value}` };
  const home = (await app.inject({ method: 'POST', url: '/api/homes', headers, payload: { name: 'Den' } })).json();
  const patch = await app.inject({ method: 'PATCH', url: `/api/homes/${home.id}`, headers, payload: { hiddenPages: ['/mixologist', '/deals', '/inventory'] } });
  assert.equal(patch.statusCode, 200, patch.body);
  const me = (await app.inject({ method: 'GET', url: '/api/me', headers })).json();
  // Pantry can't be hidden; the rest can.
  assert.deepEqual(me.homes.find((h: { id: string }) => h.id === home.id).hiddenPages, ['/mixologist', '/deals']);
});
