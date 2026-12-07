import fs from 'node:fs';
import path from 'node:path';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;
export const DROPIN_IMPORT_FILENAME = 'azan-members-import.json';
export const DROPIN_DONE_FILENAME = 'azan-members-import.done.json';

/**
 * @param {unknown} db
 */
function assertOpenDatabase(db) {
  if (
    !db ||
    db.isOpen === false ||
    typeof db.prepare !== 'function' ||
    typeof db.exec !== 'function'
  ) {
    throw new Error('[Storage Error] Open database handle is required.');
  }
}

/**
 * Normalizes and validates raw import payload records without mutating SQLite.
 * Accepts `{ members: [...] }` or `[...]` and overrides any prior `guild_id` on import.
 * @param {unknown} payload
 * @returns {Array<{ userId: string, addedBy: string | null, createdAt: string | null }>}
 */
function normalizeImportMembers(payload) {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray(payload.members)
      ? payload.members
      : null;

  if (!rawList) {
    throw new Error(
      '[Members Import Error] Payload must be an array or an object containing a "members" array.',
    );
  }

  /** @type {Map<string, { userId: string, addedBy: string | null, createdAt: string | null }>} */
  const deduped = new Map();

  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') {
      throw new Error(`[Members Import Error] Entry at index ${i} must be an object.`);
    }

    const rawUserId = item.user_id ?? item.userId;
    const userId = typeof rawUserId === 'string' ? rawUserId.trim() : '';
    if (!SNOWFLAKE_REGEX.test(userId)) {
      throw new Error(
        `[Members Import Error] Entry at index ${i} has invalid Discord user_id (expected 17-20 digits).`,
      );
    }

    const rawAddedBy = item.added_by ?? item.addedBy;
    let addedBy = null;
    if (rawAddedBy !== null && rawAddedBy !== undefined && String(rawAddedBy).trim().length > 0) {
      const cleaned = String(rawAddedBy).trim();
      if (!SNOWFLAKE_REGEX.test(cleaned)) {
        throw new Error(
          `[Members Import Error] Entry at index ${i} has invalid added_by Discord ID.`,
        );
      }
      addedBy = cleaned;
    }

    const rawCreatedAt = item.created_at ?? item.createdAt;
    let createdAt = null;
    if (
      rawCreatedAt !== null &&
      rawCreatedAt !== undefined &&
      String(rawCreatedAt).trim().length > 0
    ) {
      const cleanedDate = String(rawCreatedAt).trim();
      if (cleanedDate.length > 64) {
        throw new Error(`[Members Import Error] Entry at index ${i} has invalid created_at.`);
      }
      createdAt = cleanedDate;
    }

    if (!deduped.has(userId)) {
      deduped.set(userId, { userId, addedBy, createdAt });
    }
  }

  return [...deduped.values()];
}

/**
 * Exports all rows from `azan_members` as a portable JSON-serializable bundle.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function exportAzanMembers(db) {
  assertOpenDatabase(db);

  const settingsRow = db.prepare('SELECT guild_id FROM guild_settings ORDER BY ROWID ASC LIMIT 1').get();
  const rows = db
    .prepare(
      'SELECT guild_id, user_id, added_by, created_at FROM azan_members ORDER BY created_at ASC, user_id ASC',
    )
    .all();

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    sourceGuildId: settingsRow?.guild_id ? String(settingsRow.guild_id) : null,
    count: rows.length,
    members: rows.map((row) => ({
      guild_id: String(row.guild_id),
      user_id: String(row.user_id),
      added_by: row.added_by ? String(row.added_by) : null,
      created_at: row.created_at ? String(row.created_at) : null,
    })),
  };
}

/**
 * Bulk-imports `azan_members`, overriding every row's `guild_id` with the active
 * `guild_id` stored in `guild_settings` inside an atomic SQLite transaction.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {unknown} payload
 * @param {{ dryRun?: boolean }} [options]
 */
export function importAzanMembers(db, payload, { dryRun = false } = {}) {
  assertOpenDatabase(db);

  const settingsRow = db.prepare('SELECT guild_id FROM guild_settings ORDER BY ROWID ASC LIMIT 1').get();
  if (!settingsRow?.guild_id) {
    throw new Error(
      '[Members Import Error] Cannot determine target guild_id because guild_settings is empty. Start the bot once or run "npm run db:override" with GUILD_ID set in .env first.',
    );
  }

  const targetGuildId = String(settingsRow.guild_id);
  const members = normalizeImportMembers(payload);
  const totalCount = members.length;

  if (dryRun) {
    const existingRows = db
      .prepare('SELECT user_id FROM azan_members WHERE guild_id = ?')
      .all(targetGuildId);
    const existingSet = new Set(existingRows.map((r) => String(r.user_id)));

    let insertedCount = 0;
    for (const member of members) {
      if (!existingSet.has(member.userId)) {
        insertedCount += 1;
      }
    }

    return {
      action: 'dry_run',
      dryRun: true,
      targetGuildId,
      totalCount,
      insertedCount,
      skippedExistingCount: totalCount - insertedCount,
    };
  }

  let insertedCount = 0;
  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO azan_members (guild_id, user_id, added_by, created_at)
     VALUES (?, ?, ?, COALESCE(?, datetime('now')))`,
  );

  db.exec('BEGIN;');
  try {
    for (const member of members) {
      const result = insertStmt.run(
        targetGuildId,
        member.userId,
        member.addedBy,
        member.createdAt,
      );
      insertedCount += Number(result.changes ?? 0);
    }
    db.exec('COMMIT;');
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore if already rolled back
    }
    throw error;
  }

  return {
    action: 'imported',
    dryRun: false,
    targetGuildId,
    totalCount,
    insertedCount,
    skippedExistingCount: totalCount - insertedCount,
  };
}

/**
 * Checks for a drop-in `azan-members-import.json` next to `databasePath` (e.g. in Portainer `/app/data`),
 * imports members overriding `guild_id` from `guild_settings`, and renames the file to `.done.json`.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} databasePath
 */
export function processDropInMembersImport(db, databasePath) {
  assertOpenDatabase(db);
  if (typeof databasePath !== 'string' || databasePath.trim() === ':memory:') {
    return null;
  }

  const dataDir = path.dirname(path.resolve(databasePath));
  const importPath = path.join(dataDir, DROPIN_IMPORT_FILENAME);
  if (!fs.existsSync(importPath)) {
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(importPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `[Members Import Error] Failed to parse ${DROPIN_IMPORT_FILENAME}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const result = importAzanMembers(db, payload);
  const donePath = path.join(dataDir, DROPIN_DONE_FILENAME);
  fs.renameSync(importPath, donePath);

  return {
    ...result,
    importPath,
    donePath,
  };
}
