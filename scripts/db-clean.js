import 'dotenv/config';
import { parseStorageEnv } from '../src/config/env.js';
import { openDatabase } from '../src/storage/database.js';

const CLEANABLE_TABLES = ['guild_settings', 'azan_members', 'prayer_times_cache'];

function parseTargetTables(argv) {
  const idx = argv.indexOf('--table');
  if (idx === -1) {
    return CLEANABLE_TABLES;
  }

  const tableName = argv[idx + 1];
  if (!tableName || !CLEANABLE_TABLES.includes(tableName)) {
    throw new Error(
      `[DB Clean Error] Invalid --table value "${tableName ?? ''}". Allowed: ${CLEANABLE_TABLES.join(', ')}.`,
    );
  }
  return [tableName];
}

function main() {
  const targetTables = parseTargetTables(process.argv);
  const storageConfig = parseStorageEnv(process.env);
  const { db } = openDatabase(storageConfig.databasePath);

  try {
    /** @type {Record<string, number>} */
    const deletedCounts = {};

    db.exec('BEGIN;');
    try {
      for (const table of targetTables) {
        const res = db.prepare(`DELETE FROM ${table}`).run();
        deletedCounts[table] = Number(res.changes ?? 0);
      }
      db.exec('COMMIT;');
    } catch (error) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore if no active transaction
      }
      throw error;
    }

    console.log('[DB Clean Complete] Deleted rows:', deletedCounts);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
