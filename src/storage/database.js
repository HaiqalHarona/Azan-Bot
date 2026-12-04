import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations.js';

/**
 * Opens the SQLite database (creating parent directories and enabling WAL for file-backed DBs)
 * and runs all pending schema migrations.
 * @param {string} dbPath
 * @returns {{ db: import('node:sqlite').DatabaseSync, schemaVersion: number }}
 */
export function openDatabase(dbPath) {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0) {
    throw new Error('[Storage Error] Database path is required.');
  }

  const normalizedPath = dbPath.trim();

  if (normalizedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(normalizedPath)), { recursive: true });
  }

  const db = new DatabaseSync(normalizedPath);

  try {
    if (normalizedPath !== ':memory:') {
      db.exec('PRAGMA journal_mode = WAL;');
    }
    db.exec('PRAGMA foreign_keys = ON;');

    const schemaVersion = runMigrations(db);
    return { db, schemaVersion };
  } catch (error) {
    try {
      db.close();
    } catch {
      // ignore close errors after failed initialization
    }
    throw error;
  }
}
