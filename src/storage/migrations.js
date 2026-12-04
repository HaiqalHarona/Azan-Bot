export const MIGRATIONS = [
  {
    version: 1,
    name: '001_initial_schema',
    /** @param {import('node:sqlite').DatabaseSync} db */
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS guild_settings (
          guild_id TEXT PRIMARY KEY,
          azan_enabled INTEGER NOT NULL DEFAULT 1,
          audio_mode TEXT NOT NULL DEFAULT 'long' CHECK (audio_mode IN ('long', 'short', 'chime')),
          announcement_channel_id TEXT,
          reminder_enabled INTEGER NOT NULL DEFAULT 0,
          reminder_minutes_before INTEGER NOT NULL DEFAULT 15,
          timezone TEXT NOT NULL DEFAULT 'Asia/Singapore',
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS azan_members (
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          added_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (guild_id, user_id)
        );

        CREATE INDEX IF NOT EXISTS idx_azan_members_guild ON azan_members (guild_id);

        CREATE TABLE IF NOT EXISTS prayer_times_cache (
          date_sg TEXT PRIMARY KEY,
          hijri_date TEXT,
          source TEXT NOT NULL,
          timings_json TEXT NOT NULL,
          fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    },
  },
  {
    version: 2,
    name: '002_single_row_guild_settings',
    /** @param {import('node:sqlite').DatabaseSync} db */
    up(db) {
      db.exec(`
        DELETE FROM guild_settings
        WHERE ROWID NOT IN (SELECT MIN(ROWID) FROM guild_settings);

        CREATE TRIGGER IF NOT EXISTS trg_guild_settings_single_row
        BEFORE INSERT ON guild_settings
        WHEN (SELECT COUNT(*) FROM guild_settings) >= 1
        BEGIN
          SELECT RAISE(ABORT, 'guild_settings allows only one row');
        END;
      `);
    },
  },
];

/**
 * Applies all unapplied SQLite migrations in ascending version order inside explicit transactions.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Array<{ version: number, name: string, up: (db: import('node:sqlite').DatabaseSync) => void }>} [migrations]
 * @returns {number}
 */
export function runMigrations(db, migrations = MIGRATIONS) {
  if (!db || db.isOpen === false || typeof db.exec !== 'function' || typeof db.prepare !== 'function') {
    throw new Error('[Storage Error] Open database handle is required.');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const appliedVersions = new Set(appliedRows.map((row) => Number(row.version)));
  const insertMigration = db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)');

  const sortedMigrations = [...migrations].sort((a, b) => a.version - b.version);

  for (const migration of sortedMigrations) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    db.exec('BEGIN;');
    try {
      migration.up(db);
      insertMigration.run(migration.version, migration.name);
      db.exec('COMMIT;');
      appliedVersions.add(migration.version);
    } catch (error) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore if no active transaction
      }
      throw error;
    }
  }

  const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get();
  return Number(row?.version ?? 0);
}
