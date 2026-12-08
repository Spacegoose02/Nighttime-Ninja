// Automatic database backups: one a night, one before every upgrade, and a list admins can download from and restore.
import fs from 'node:fs';
import path from 'node:path';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { requireAdmin } from './auth.ts';
import { migrate, SCHEMA_VERSION } from './db.ts';
import { HttpError } from './util.ts';
import { rateLimit } from './security.ts';

/** How many of each kind to keep. Older ones are removed after a new one is made. */
const KEEP = { nightly: 7, upgrade: 3, manual: 5, restore: 3 } as const;
export type BackupKind = keyof typeof KEEP;

const NAME = /^nighttime-ninja-(nightly|upgrade|manual|restore)-[0-9TZ-]+\.db$/;

export function backupDir(dataDir: string): string {
  return path.join(dataDir, 'backups');
}

function stamp(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');
}

export interface BackupInfo { name: string; kind: BackupKind; size: number; createdAt: string }

export function listBackups(dataDir: string): BackupInfo[] {
  const dir = backupDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((n) => NAME.test(n))
    .map((name) => {
      const st = fs.statSync(path.join(dir, name));
      return { name, kind: name.match(NAME)![1] as BackupKind, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
}

/**
 * Writes a consistent copy of the database (safe while the server is running) and trims old copies of that kind.
 * `spare` names a backup that must survive the trim, such as the one about to be restored.
 */
export function makeBackup(db: DatabaseSync, dataDir: string, kind: BackupKind, spare?: string): BackupInfo {
  const dir = backupDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  let name = `nighttime-ninja-${kind}-${stamp()}.db`;
  for (let i = 1; fs.existsSync(path.join(dir, name)); i++) name = `nighttime-ninja-${kind}-${stamp()}-${i}.db`;
  const file = path.join(dir, name);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = listBackups(dataDir).filter((b) => b.kind === kind && b.name !== spare).slice(KEEP[kind]);
  for (const b of old) fs.rmSync(path.join(dir, b.name), { force: true });
  const st = fs.statSync(file);
  return { name, kind, size: st.size, createdAt: st.mtime.toISOString() };
}

/** Makes a nightly backup when none was made in the last 20 hours. Checks every hour. */
export function startBackups(db: DatabaseSync, dataDir: string, onError: (err: unknown) => void): () => void {
  const tick = () => {
    try {
      const last = listBackups(dataDir).find((b) => b.kind === 'nightly');
      if (!last || Date.now() - Date.parse(last.createdAt) > 20 * 3600e3) makeBackup(db, dataDir, 'nightly');
    } catch (err) {
      onError(err);
    }
  };
  const first = setTimeout(tick, 60_000);
  const every = setInterval(tick, 3600e3);
  first.unref?.();
  every.unref?.();
  return () => { clearTimeout(first); clearInterval(every); };
}

/** Checks a backup file is a whole, readable database this release can run, before anything is replaced. */
function checkBackup(file: string): void {
  let src: DatabaseSync | undefined;
  try {
    src = new DatabaseSync(file, { readOnly: true });
    const ok = (src.prepare('PRAGMA quick_check').all() as { quick_check: string }[]).map((r) => r.quick_check);
    if (ok.length !== 1 || ok[0] !== 'ok') throw new HttpError(400, 'That backup is damaged, so nothing was changed');
    const version = Number((src.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    if (version < 1) throw new HttpError(400, "That file isn't a Nighttime Ninja backup, so nothing was changed");
    if (version > SCHEMA_VERSION) throw new HttpError(400, 'That backup is from a newer release. Upgrade the server first, then restore it');
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "That backup can't be read, so nothing was changed");
  } finally {
    src?.close();
  }
}

let restoring = false;

/**
 * Replaces the live database with a backup while the server keeps running.
 * The current state is backed up first (kind "restore"), so a restore can itself be undone.
 * Uses SQLite's online backup, which swaps every page in one locked step, then brings an older backup up to date.
 */
export async function restoreBackup(db: DatabaseSync, dataDir: string, name: string): Promise<{ restored: BackupInfo; saved: BackupInfo }> {
  // Only ever restore a file the server listed itself, never a path built from the request.
  const found = listBackups(dataDir).find((b) => b.name === name);
  if (!found) throw new HttpError(404, 'That backup is gone');
  const live = db.location();
  if (!live) throw new HttpError(400, "This server's database isn't a file, so it can't be restored");
  if (restoring) throw new HttpError(409, 'A restore is already running');
  restoring = true;
  try {
    const file = path.join(backupDir(dataDir), found.name);
    checkBackup(file);
    const saved = makeBackup(db, dataDir, 'restore', found.name);
    const src = new DatabaseSync(file, { readOnly: true });
    try {
      // One step for the whole file, so nothing reads a half-restored database.
      await sqliteBackup(src, live, { rate: 2 ** 31 - 1 });
    } finally {
      src.close();
    }
    migrate(db);
    return { restored: found, saved };
  } finally {
    restoring = false;
  }
}

export function backupRoutes(app: FastifyInstance, db: DatabaseSync, dataDir: string): void {
  app.get('/api/admin/backups', async (req) => {
    requireAdmin(req);
    return { dir: backupDir(dataDir), backups: listBackups(dataDir) };
  });

  app.post('/api/admin/backups', async (req) => {
    requireAdmin(req);
    return makeBackup(db, dataDir, 'manual');
  });

  app.post('/api/admin/backups/:name/restore', async (req) => {
    const admin = requireAdmin(req);
    rateLimit(`backup-restore:${admin.id}`, 5, 15 * 60e3);
    const { name } = req.params as { name: string };
    const out = await restoreBackup(db, dataDir, name);
    req.log.warn({ backup: out.restored.name, saved: out.saved.name, by: admin.id }, 'Database restored from a backup');
    return out;
  });

  app.get('/api/admin/backups/:name', async (req, reply) => {
    requireAdmin(req);
    // Backups are whole databases: keep downloads to a sensible pace even for an admin session.
    rateLimit(`backup-download:${req.ip}`, 30, 15 * 60e3);
    const { name } = req.params as { name: string };
    // Only ever serve a file the server listed itself, never a path built from the request.
    const found = listBackups(dataDir).find((b) => b.name === name);
    if (!found) throw new HttpError(404, 'That backup is gone');
    reply.header('content-type', 'application/vnd.sqlite3');
    reply.header('content-disposition', `attachment; filename="${found.name}"`);
    reply.header('cache-control', 'no-store');
    return reply.send(fs.createReadStream(path.join(backupDir(dataDir), found.name)));
  });
}
