const VALID_AUDIO_MODES = new Set(['long', 'short', 'chime']);

export const ENV_MISMATCH_REMEDIATION =
  'Run "npm run db:override" to update the database to match .env, or update .env to match the database.';

/**
 * @param {unknown} db
 */
function assertOpenDatabase(db) {
  if (!db || db.isOpen === false || typeof db.prepare !== 'function') {
    throw new Error('[Storage Error] Open database handle is required.');
  }
}

/**
 * @param {Record<string, string | undefined> | undefined} rawEnv
 * @param {string} key
 * @returns {string | null}
 */
function readTrimmedEnv(rawEnv, key) {
  const raw = rawEnv?.[key];
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * @param {string} value
 * @returns {0 | 1 | null}
 */
function parseBooleanInt(value) {
  const normalized = value.toLowerCase();
  if (normalized === '1' || normalized === 'true') {
    return 1;
  }
  if (normalized === '0' || normalized === 'false') {
    return 0;
  }
  return null;
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isValidIanaTimeZone(value) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses present `.env` values mapped to `guild_settings` columns without exposing raw values in errors.
 * @param {Record<string, string | undefined>} [rawEnv]
 */
function parseGuildSettingsEnv(rawEnv = process.env) {
  const guildId = readTrimmedEnv(rawEnv, 'GUILD_ID');
  /** @type {Array<{ column: string, envKey: string, value: string | number }>} */
  const validEntries = [];
  /** @type {Array<{ column: string, envKey: string, reason: string }>} */
  const invalidEnvKeys = [];

  const azanEnabledRaw = readTrimmedEnv(rawEnv, 'AZAN_ENABLED');
  if (azanEnabledRaw !== null) {
    const parsed = parseBooleanInt(azanEnabledRaw);
    if (parsed !== null) {
      validEntries.push({ column: 'azan_enabled', envKey: 'AZAN_ENABLED', value: parsed });
    } else {
      invalidEnvKeys.push({
        column: 'azan_enabled',
        envKey: 'AZAN_ENABLED',
        reason: 'must be 0, 1, true, or false',
      });
    }
  }

  const audioModeRaw = readTrimmedEnv(rawEnv, 'AUDIO_MODE');
  if (audioModeRaw !== null) {
    const normalized = audioModeRaw.toLowerCase();
    if (VALID_AUDIO_MODES.has(normalized)) {
      validEntries.push({ column: 'audio_mode', envKey: 'AUDIO_MODE', value: normalized });
    } else {
      invalidEnvKeys.push({
        column: 'audio_mode',
        envKey: 'AUDIO_MODE',
        reason: "must be one of 'long', 'short', 'chime'",
      });
    }
  }

  const announcementChannelRaw = readTrimmedEnv(rawEnv, 'ANNOUNCEMENT_CHANNEL_ID');
  if (announcementChannelRaw !== null) {
    validEntries.push({
      column: 'announcement_channel_id',
      envKey: 'ANNOUNCEMENT_CHANNEL_ID',
      value: announcementChannelRaw,
    });
  }

  const reminderEnabledRaw = readTrimmedEnv(rawEnv, 'REMINDER_ENABLED');
  if (reminderEnabledRaw !== null) {
    const parsed = parseBooleanInt(reminderEnabledRaw);
    if (parsed !== null) {
      validEntries.push({ column: 'reminder_enabled', envKey: 'REMINDER_ENABLED', value: parsed });
    } else {
      invalidEnvKeys.push({
        column: 'reminder_enabled',
        envKey: 'REMINDER_ENABLED',
        reason: 'must be 0, 1, true, or false',
      });
    }
  }

  const reminderMinutesRaw = readTrimmedEnv(rawEnv, 'REMINDER_MINUTES_BEFORE');
  if (reminderMinutesRaw !== null) {
    const parsed = /^\d+$/.test(reminderMinutesRaw)
      ? Number.parseInt(reminderMinutesRaw, 10)
      : Number.NaN;
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      validEntries.push({
        column: 'reminder_minutes_before',
        envKey: 'REMINDER_MINUTES_BEFORE',
        value: parsed,
      });
    } else {
      invalidEnvKeys.push({
        column: 'reminder_minutes_before',
        envKey: 'REMINDER_MINUTES_BEFORE',
        reason: 'must be a non-negative safe integer',
      });
    }
  }

  const explicitTimezone = readTrimmedEnv(rawEnv, 'TIMEZONE');
  const aladhanTimezone = readTrimmedEnv(rawEnv, 'ALADHAN_TIMEZONE');
  const timezoneCandidate =
    explicitTimezone !== null
      ? { envKey: 'TIMEZONE', rawValue: explicitTimezone }
      : aladhanTimezone !== null
        ? { envKey: 'ALADHAN_TIMEZONE', rawValue: aladhanTimezone }
        : null;

  if (timezoneCandidate !== null) {
    if (isValidIanaTimeZone(timezoneCandidate.rawValue)) {
      validEntries.push({
        column: 'timezone',
        envKey: timezoneCandidate.envKey,
        value: timezoneCandidate.rawValue,
      });
    } else {
      invalidEnvKeys.push({
        column: 'timezone',
        envKey: timezoneCandidate.envKey,
        reason: 'must be a valid IANA timezone',
      });
    }
  }

  return { guildId, validEntries, invalidEnvKeys };
}

/**
 * @param {Array<{ column: string, envKey: string, reason: string }>} invalidEnvKeys
 * @returns {string}
 */
function formatInvalidKeys(invalidEnvKeys) {
  return invalidEnvKeys.map((k) => `${k.envKey} (${k.reason})`).join(', ');
}

/**
 * Performs a read-only crosscheck between present `.env` keys and the `guild_settings` table.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function crosscheckEnvWithDatabase(db, rawEnv = process.env) {
  assertOpenDatabase(db);

  const { guildId, validEntries, invalidEnvKeys } = parseGuildSettingsEnv(rawEnv);
  const invalidKeysSuffix =
    invalidEnvKeys.length > 0 ? ` Invalid .env keys ignored: ${formatInvalidKeys(invalidEnvKeys)}.` : '';

  if (!guildId) {
    return {
      status: 'skipped',
      inSync: false,
      guildId: null,
      rowExists: false,
      checkedColumns: [],
      matchedColumns: [],
      mismatches: [],
      invalidEnvKeys,
      summary: `Skipped .env crosscheck (GUILD_ID is not set in .env).${invalidKeysSuffix}`,
    };
  }

  const row = db.prepare('SELECT * FROM guild_settings ORDER BY ROWID ASC LIMIT 1').get();
  const checkedColumns = ['guild_id', ...validEntries.map((entry) => entry.column)];

  if (!row) {
    const mismatches = [
      {
        column: 'guild_id',
        envKey: 'GUILD_ID',
        dbValue: null,
        envValue: guildId,
      },
    ];

    return {
      status: 'mismatch',
      inSync: false,
      guildId,
      rowExists: false,
      checkedColumns,
      matchedColumns: [],
      mismatches,
      invalidEnvKeys,
      summary: `No guild_settings row found in database for GUILD_ID ${guildId}.${invalidKeysSuffix}`,
    };
  }

  const matchedColumns = [];
  const mismatches = [];

  if (row.guild_id === guildId) {
    matchedColumns.push('guild_id');
  } else {
    mismatches.push({
      column: 'guild_id',
      envKey: 'GUILD_ID',
      dbValue: row.guild_id ?? null,
      envValue: guildId,
    });
  }

  for (const entry of validEntries) {
    const dbValue = row[entry.column] ?? null;
    if (dbValue === entry.value) {
      matchedColumns.push(entry.column);
    } else {
      mismatches.push({
        column: entry.column,
        envKey: entry.envKey,
        dbValue,
        envValue: entry.value,
      });
    }
  }

  const inSync = mismatches.length === 0 && invalidEnvKeys.length === 0;
  const status = inSync ? 'synced' : 'mismatch';

  let summary;
  if (inSync) {
    summary = `Database values match and are up to date with .env (guild ${row.guild_id}; checked: ${matchedColumns.join(', ')}).`;
  } else {
    const parts = [];
    if (mismatches.length > 0) {
      const mismatchDetails = mismatches
        .map(
          (m) =>
            `${m.column} [db=${JSON.stringify(m.dbValue)}, env(${m.envKey})=${JSON.stringify(m.envValue)}]`,
        )
        .join('; ');
      parts.push(`Mismatches for guild ${row.guild_id}: ${mismatchDetails}`);
    }
    if (invalidEnvKeys.length > 0) {
      parts.push(`Invalid .env keys ignored: ${formatInvalidKeys(invalidEnvKeys)}`);
    }
    summary = `${parts.join('. ')}.`;
  }

  return {
    status,
    inSync,
    guildId,
    rowExists: true,
    checkedColumns,
    matchedColumns,
    mismatches,
    invalidEnvKeys,
    summary,
  };
}

/**
 * Syncs eligible `.env` values into `guild_settings` when missing without overwriting existing DB values,
 * then returns the action alongside the full read-only crosscheck result.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function syncEnvToDatabase(db, rawEnv = process.env) {
  assertOpenDatabase(db);

  const { guildId, validEntries } = parseGuildSettingsEnv(rawEnv);

  if (!guildId) {
    const crosscheck = crosscheckEnvWithDatabase(db, rawEnv);
    return {
      action: 'skipped',
      pushedColumns: [],
      ...crosscheck,
    };
  }

  let action = 'unchanged';
  /** @type {string[]} */
  let pushedColumns = [];

  db.exec('BEGIN;');
  try {
    const existingRow = db.prepare('SELECT * FROM guild_settings ORDER BY ROWID ASC LIMIT 1').get();

    if (!existingRow) {
      const insertColumns = ['guild_id', ...validEntries.map((entry) => entry.column)];
      const insertValues = [guildId, ...validEntries.map((entry) => entry.value)];
      const placeholders = insertColumns.map(() => '?').join(', ');

      db.prepare(`INSERT INTO guild_settings (${insertColumns.join(', ')}) VALUES (${placeholders})`).run(
        ...insertValues,
      );

      action = 'inserted';
      pushedColumns = insertColumns;
    } else if (existingRow.guild_id === guildId) {
      const announcementEntry = validEntries.find(
        (entry) => entry.column === 'announcement_channel_id',
      );
      if (existingRow.announcement_channel_id === null && announcementEntry) {
        db.prepare(
          "UPDATE guild_settings SET announcement_channel_id = ?, updated_at = datetime('now') WHERE guild_id = ?",
        ).run(announcementEntry.value, guildId);

        action = 'updated_missing';
        pushedColumns = ['announcement_channel_id'];
      }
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

  const crosscheck = crosscheckEnvWithDatabase(db, rawEnv);
  return {
    action,
    pushedColumns,
    ...crosscheck,
  };
}

/**
 * Forcefully reconciles the single `guild_settings` row and migrates all `azan_members`
 * composite keys (`guild_id, user_id`) to match `.env` inside a single atomic transaction.
 * Rejects missing `GUILD_ID` or invalid `.env` values without mutating the database.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Record<string, string | undefined>} [rawEnv]
 * @param {{ dryRun?: boolean }} [options]
 */
export function overrideDatabaseWithEnv(db, rawEnv = process.env, { dryRun = false } = {}) {
  assertOpenDatabase(db);

  const { guildId, validEntries, invalidEnvKeys } = parseGuildSettingsEnv(rawEnv);

  if (!guildId) {
    throw new Error('[DB Override Error] GUILD_ID is missing or empty in .env.');
  }

  if (invalidEnvKeys.length > 0) {
    throw new Error(
      `[DB Override Error] Invalid .env values cannot be written to database: ${formatInvalidKeys(invalidEnvKeys)}.`,
    );
  }

  const existingRow = db.prepare('SELECT * FROM guild_settings ORDER BY ROWID ASC LIMIT 1').get();
  const previousGuildId = existingRow ? String(existingRow.guild_id) : null;
  const membersToMigrateRow = db
    .prepare('SELECT COUNT(*) AS count FROM azan_members WHERE guild_id != ?')
    .get(guildId);
  const membersToMigrate = Number(membersToMigrateRow?.count ?? 0);
  const updatedColumns = ['guild_id', ...validEntries.map((entry) => entry.column)];

  if (dryRun) {
    const crosscheck = crosscheckEnvWithDatabase(db, rawEnv);
    return {
      action: 'dry_run',
      dryRun: true,
      previousGuildId,
      targetGuildId: guildId,
      updatedColumns,
      migratedMembersCount: membersToMigrate,
      ...crosscheck,
    };
  }

  let action = 'updated';

  db.exec('BEGIN;');
  try {
    if (!existingRow) {
      const insertColumns = ['guild_id', ...validEntries.map((entry) => entry.column)];
      const insertValues = [guildId, ...validEntries.map((entry) => entry.value)];
      const placeholders = insertColumns.map(() => '?').join(', ');

      db.prepare(
        `INSERT INTO guild_settings (${insertColumns.join(', ')}) VALUES (${placeholders})`,
      ).run(...insertValues);
      action = 'inserted';
    } else {
      const setClauses = ['guild_id = ?', ...validEntries.map((entry) => `${entry.column} = ?`), "updated_at = datetime('now')"];
      const updateValues = [guildId, ...validEntries.map((entry) => entry.value), existingRow.guild_id];

      db.prepare(`UPDATE guild_settings SET ${setClauses.join(', ')} WHERE guild_id = ?`).run(
        ...updateValues,
      );
    }

    if (membersToMigrate > 0) {
      db.prepare(
        `INSERT OR IGNORE INTO azan_members (guild_id, user_id, added_by, created_at)
         SELECT ?, user_id, added_by, created_at
         FROM azan_members
         WHERE guild_id != ?`,
      ).run(guildId, guildId);

      db.prepare('DELETE FROM azan_members WHERE guild_id != ?').run(guildId);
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

  const crosscheck = crosscheckEnvWithDatabase(db, rawEnv);
  return {
    action,
    dryRun: false,
    previousGuildId,
    targetGuildId: guildId,
    updatedColumns,
    migratedMembersCount: membersToMigrate,
    ...crosscheck,
  };
}
