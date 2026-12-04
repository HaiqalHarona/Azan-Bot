import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseAladhanEnv, parseStorageEnv } from '../src/config/env.js';
import { openDatabase } from '../src/storage/database.js';
import { MIGRATIONS, runMigrations } from '../src/storage/migrations.js';

describe('Storage env validation (no fallbacks)', () => {
  it('throws Startup Config Error naming DATABASE_PATH when env is empty or whitespace', () => {
    for (const rawEnv of [{}, { DATABASE_PATH: '' }, { DATABASE_PATH: '   ' }]) {
      assert.throws(
        () => parseStorageEnv(rawEnv),
        (error) => {
          assert.match(error.message, /\[Startup Config Error\]/);
          assert.match(error.message, /DATABASE_PATH/);
          return true;
        },
      );
    }
  });

  it('parses valid DATABASE_PATH into a frozen config object without breaking parseAladhanEnv', () => {
    const storageConfig = parseStorageEnv({ DATABASE_PATH: '  ./data/azan-bot.db  ' });
    assert.equal(Object.isFrozen(storageConfig), true);
    assert.equal(storageConfig.databasePath, './data/azan-bot.db');

    const aladhanConfig = parseAladhanEnv({
      ALADHAN_BASE_URL: 'https://api.aladhan.com/v1',
      ALADHAN_CITY: 'Singapore',
      ALADHAN_COUNTRY: 'SG',
      ALADHAN_METHOD: '11',
      ALADHAN_SCHOOL: '0',
      ALADHAN_TIMEZONE: 'Asia/Singapore',
    });
    assert.equal(aladhanConfig.city, 'Singapore');
    assert.equal(aladhanConfig.method, 11);
  });
});

describe('SQLite database & versioned migrations', () => {
  it('rejects empty or non-string paths in openDatabase', () => {
    for (const badPath of ['', '   ', null, undefined]) {
      assert.throws(() => openDatabase(badPath), /\[Storage Error\]/);
    }
  });

  it('opens :memory: database, applies migrations 1-2, creates schema/indexes/trigger, and enables foreign_keys', () => {
    const { db, schemaVersion } = openDatabase(':memory:');
    try {
      assert.equal(schemaVersion, 2);

      const fkRow = db.prepare('PRAGMA foreign_keys').get();
      assert.equal(fkRow.foreign_keys, 1);

      const objects = db
        .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'index', 'trigger')")
        .all();
      const names = new Set(objects.map((row) => row.name));

      assert.equal(names.has('schema_migrations'), true);
      assert.equal(names.has('guild_settings'), true);
      assert.equal(names.has('trg_guild_settings_single_row'), true);
      assert.equal(names.has('azan_members'), true);
      assert.equal(names.has('idx_azan_members_guild'), true);
      assert.equal(names.has('prayer_times_cache'), true);

      const applied = db
        .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
        .all();
      assert.deepEqual(
        applied.map((r) => ({ version: Number(r.version), name: r.name })),
        [
          { version: 1, name: '001_initial_schema' },
          { version: 2, name: '002_single_row_guild_settings' },
        ],
      );

      db.prepare("INSERT INTO guild_settings (guild_id) VALUES ('only-guild')").run();
      assert.throws(
        () => db.prepare("INSERT INTO guild_settings (guild_id) VALUES ('second-guild')").run(),
        /only one row/,
      );
    } finally {
      db.close();
    }
  });

  it('opens file-backed database in nested temp dir with WAL mode and cleans up cleanly', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azan-bot-storage-'));
    const dbPath = path.join(tempDir, 'nested', 'azan-bot-test.db');

    let db;
    try {
      const opened = openDatabase(dbPath);
      db = opened.db;
      assert.equal(opened.schemaVersion, 2);
      assert.equal(fs.existsSync(dbPath), true);

      const journalRow = db.prepare('PRAGMA journal_mode').get();
      assert.equal(String(journalRow.journal_mode).toLowerCase(), 'wal');

      const fkRow = db.prepare('PRAGMA foreign_keys').get();
      assert.equal(fkRow.foreign_keys, 1);
    } finally {
      if (db && db.isOpen !== false) {
        db.close();
      }
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('runMigrations(db) is idempotent and preserves existing rows', () => {
    const { db } = openDatabase(':memory:');
    try {
      db.prepare(
        "INSERT INTO guild_settings (guild_id, audio_mode, timezone) VALUES ('g-1', 'short', 'UTC')",
      ).run();

      const versionAgain = runMigrations(db);
      assert.equal(versionAgain, 2);

      const migrationCount = db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get();
      assert.equal(Number(migrationCount.count), 2);

      const row = db.prepare("SELECT * FROM guild_settings WHERE guild_id = 'g-1'").get();
      assert.equal(row.audio_mode, 'short');
      assert.equal(row.timezone, 'UTC');
    } finally {
      db.close();
    }
  });

  it('rolls back faulty migrations cleanly without recording partial versions or mutating MIGRATIONS', () => {
    const { db } = openDatabase(':memory:');
    const initialMigrationCount = MIGRATIONS.length;
    try {
      const customMigrations = [
        ...MIGRATIONS,
        {
          version: 3,
          name: '003_faulty_migration',
          up(txDb) {
            txDb.exec('CREATE TABLE should_not_exist (id INTEGER PRIMARY KEY);');
            txDb.exec('THIS IS INVALID SQL SYNTAX;');
          },
        },
      ];

      assert.throws(() => runMigrations(db, customMigrations));

      const maxRow = db
        .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
        .get();
      assert.equal(Number(maxRow.version), 2);

      const tableRow = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_not_exist'",
        )
        .get();
      assert.equal(tableRow, undefined);
      assert.equal(MIGRATIONS.length, initialMigrationCount);
    } finally {
      db.close();
    }
  });
});
