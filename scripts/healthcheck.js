import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  parseAudioVolumeEnv,
  parsePrayerProviderEnv,
  parseStorageEnv,
} from '../src/config/env.js';

/**
 * Verifies required runtime configuration and read-only SQLite DB availability for Docker HEALTHCHECK.
 * @param {Record<string, string | undefined>} [rawEnv]
 * @returns {{ ok: true, databasePath: string }}
 */
export function runHealthcheck(rawEnv = process.env) {
  parsePrayerProviderEnv(rawEnv);
  parseAudioVolumeEnv(rawEnv);
  const { databasePath } = parseStorageEnv(rawEnv);

  if (databasePath === ':memory:') {
    return { ok: true, databasePath };
  }

  const resolvedDbPath = path.resolve(databasePath);
  if (!fs.existsSync(resolvedDbPath)) {
    throw new Error(`[Healthcheck Error] SQLite database file not found at ${resolvedDbPath}`);
  }

  const db = new DatabaseSync(resolvedDbPath, { readOnly: true });
  try {
    const row = db.prepare('SELECT 1 AS ok').get();
    if (row?.ok !== 1) {
      throw new Error('[Healthcheck Error] SQLite ping returned unexpected result.');
    }
    return { ok: true, databasePath: resolvedDbPath };
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors during healthcheck cleanup
    }
  }
}

const isCliEntry =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  try {
    runHealthcheck(process.env);
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
