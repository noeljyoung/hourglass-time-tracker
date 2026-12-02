/**
 * Online SQLite backup: safe while the server is running (uses SQLite's backup
 * API, which copies a consistent snapshot even with WAL writes in progress).
 *
 *   node server/dist/backup.js [backup-dir]
 *
 * Env: DATABASE_PATH, BACKUP_DIR (default: <db dir>/backups), BACKUP_KEEP (default 14).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const PATTERN = /^hourglass-\d{8}T\d{6}Z\.db$/;

export interface BackupResult {
  file: string;
  bytes: number;
  pruned: string[];
}

export async function backupDatabase(
  dbPath: string,
  backupDir: string,
  keep: number,
  now = new Date(),
): Promise<BackupResult> {
  if (!fs.existsSync(dbPath)) throw new Error(`Database not found: ${dbPath}`);
  fs.mkdirSync(backupDir, { recursive: true });

  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const file = path.join(backupDir, `hourglass-${stamp}.db`);
  const tmp = `${file}.partial`;

  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    await db.backup(tmp);
  } finally {
    db.close();
  }
  // Make the copy a self-contained single file (no -wal/-shm), then check it is
  // intact before it gets its final name.
  const check = new Database(tmp);
  try {
    check.pragma("journal_mode = DELETE");
    const result = check.pragma("integrity_check", { simple: true });
    if (result !== "ok") throw new Error(`Backup failed integrity check: ${String(result)}`);
  } finally {
    check.close();
  }
  fs.renameSync(tmp, file);

  const backups = fs.readdirSync(backupDir).filter((f) => PATTERN.test(f)).sort();
  const pruned = keep > 0 ? backups.slice(0, Math.max(0, backups.length - keep)) : [];
  for (const f of pruned) fs.rmSync(path.join(backupDir, f));

  return { file, bytes: fs.statSync(file).size, pruned };
}

async function main() {
  const { config } = await import("./config.js");
  const dir = process.argv[2] ?? process.env.BACKUP_DIR ?? path.join(path.dirname(config.databasePath), "backups");
  const keep = Number(process.env.BACKUP_KEEP ?? 14);
  const res = await backupDatabase(config.databasePath, dir, keep);
  console.log(`Backup written: ${res.file} (${(res.bytes / 1024).toFixed(1)} KiB)`);
  if (res.pruned.length) console.log(`Removed old backups: ${res.pruned.join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
