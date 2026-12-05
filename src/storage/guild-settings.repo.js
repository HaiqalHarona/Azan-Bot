const VALID_AUDIO_MODES = new Set(['long', 'short', 'chime']);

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
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
function assertNonEmptyString(value, fieldName) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`[Storage Error] ${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {0 | 1}
 */
function normalizeBooleanInt(value, fieldName) {
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (value === 0 || value === 1) {
    return value;
  }
  throw new Error(`[Storage Error] ${fieldName} must be a boolean or 0/1.`);
}

/**
 * @param {unknown} value
 * @returns {'long' | 'short' | 'chime'}
 */
function normalizeAudioMode(value) {
  if (typeof value !== 'string') {
    throw new Error("[Storage Error] audioMode must be one of 'long', 'short', or 'chime'.");
  }
  const normalized = value.trim().toLowerCase();
  if (!VALID_AUDIO_MODES.has(normalized)) {
    throw new Error("[Storage Error] audioMode must be one of 'long', 'short', or 'chime'.");
  }
  return /** @type {'long' | 'short' | 'chime'} */ (normalized);
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function normalizeAnnouncementChannelId(value) {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('[Storage Error] announcementChannelId must be null or a non-empty string.');
  }
  return value.trim();
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function normalizeReminderMinutesBefore(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 180) {
    throw new Error(
      '[Storage Error] reminderMinutesBefore must be a safe integer between 0 and 180.',
    );
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function normalizeTimeZone(value) {
  const trimmed = assertNonEmptyString(value, 'timezone');
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
  } catch {
    throw new Error(`[Storage Error] Invalid IANA timezone: ${trimmed}`);
  }
  return trimmed;
}

/**
 * @param {Record<string, unknown>} patch
 * @returns {Record<string, string | number | null>}
 */
function normalizePatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('[Storage Error] Settings patch must be a plain object.');
  }

  /** @type {Record<string, string | number | null>} */
  const columns = {};

  if (Object.hasOwn(patch, 'azanEnabled') && patch.azanEnabled !== undefined) {
    columns.azan_enabled = normalizeBooleanInt(patch.azanEnabled, 'azanEnabled');
  }
  if (Object.hasOwn(patch, 'audioMode') && patch.audioMode !== undefined) {
    columns.audio_mode = normalizeAudioMode(patch.audioMode);
  }
  if (Object.hasOwn(patch, 'announcementChannelId') && patch.announcementChannelId !== undefined) {
    columns.announcement_channel_id = normalizeAnnouncementChannelId(patch.announcementChannelId);
  }
  if (Object.hasOwn(patch, 'reminderEnabled') && patch.reminderEnabled !== undefined) {
    columns.reminder_enabled = normalizeBooleanInt(patch.reminderEnabled, 'reminderEnabled');
  }
  if (Object.hasOwn(patch, 'reminderMinutesBefore') && patch.reminderMinutesBefore !== undefined) {
    columns.reminder_minutes_before = normalizeReminderMinutesBefore(patch.reminderMinutesBefore);
  }
  if (Object.hasOwn(patch, 'timezone') && patch.timezone !== undefined) {
    columns.timezone = normalizeTimeZone(patch.timezone);
  }

  return columns;
}

/**
 * @param {{
 *   guild_id: string,
 *   azan_enabled: number,
 *   audio_mode: 'long' | 'short' | 'chime',
 *   announcement_channel_id: string | null,
 *   reminder_enabled: number,
 *   reminder_minutes_before: number,
 *   timezone: string,
 *   updated_at: string,
 * }} row
 */
function normalizeRow(row) {
  return {
    guildId: row.guild_id,
    azanEnabled: Boolean(row.azan_enabled),
    audioMode: row.audio_mode,
    announcementChannelId: row.announcement_channel_id ?? null,
    reminderEnabled: Boolean(row.reminder_enabled),
    reminderMinutesBefore: Number(row.reminder_minutes_before),
    timezone: row.timezone,
    updatedAt: row.updated_at,
  };
}

/**
 * Creates a SQLite repository for `guild_settings`, respecting `trg_guild_settings_single_row`.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createGuildSettingsRepo(db) {
  assertOpenDatabase(db);

  return {
    /**
     * Fetches settings for a specific guild, or null if not configured.
     * @param {string} guildId
     */
    getByGuildId(guildId) {
      assertOpenDatabase(db);
      const cleanGuildId = assertNonEmptyString(guildId, 'guildId');

      const row = db
        .prepare('SELECT * FROM guild_settings WHERE guild_id = ?')
        .get(cleanGuildId);

      return row ? normalizeRow(row) : null;
    },

    /**
     * Updates the guild's settings row when present, or inserts when `guild_settings` is empty.
     * Never uses `INSERT ... ON CONFLICT DO UPDATE` because `trg_guild_settings_single_row` fires
     * BEFORE INSERT conflict resolution.
     * @param {string} guildId
     * @param {Record<string, unknown>} [patch]
     */
    upsert(guildId, patch = {}) {
      assertOpenDatabase(db);
      const cleanGuildId = assertNonEmptyString(guildId, 'guildId');
      const columnValues = normalizePatch(patch);
      const entries = Object.entries(columnValues);

      db.exec('BEGIN;');
      try {
        const existingForGuild = db
          .prepare('SELECT * FROM guild_settings WHERE guild_id = ?')
          .get(cleanGuildId);

        if (existingForGuild) {
          if (entries.length > 0) {
            const setClauses = [
              ...entries.map(([column]) => `${column} = ?`),
              "updated_at = datetime('now')",
            ];
            const values = [...entries.map(([, value]) => value), cleanGuildId];
            db.prepare(`UPDATE guild_settings SET ${setClauses.join(', ')} WHERE guild_id = ?`).run(
              ...values,
            );
          }
        } else {
          const anyRow = db
            .prepare('SELECT guild_id FROM guild_settings ORDER BY ROWID ASC LIMIT 1')
            .get();

          if (anyRow) {
            throw new Error(
              '[Storage Error] guild_settings already has a row for another guild; run "npm run db:override" to switch guilds.',
            );
          }

          const insertColumns = ['guild_id', ...entries.map(([column]) => column)];
          const insertValues = [cleanGuildId, ...entries.map(([, value]) => value)];
          const placeholders = insertColumns.map(() => '?').join(', ');

          db.prepare(
            `INSERT INTO guild_settings (${insertColumns.join(', ')}) VALUES (${placeholders})`,
          ).run(...insertValues);
        }

        const savedRow = db
          .prepare('SELECT * FROM guild_settings WHERE guild_id = ?')
          .get(cleanGuildId);

        db.exec('COMMIT;');
        return normalizeRow(savedRow);
      } catch (error) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore if transaction already rolled back
        }
        throw error;
      }
    },

    /**
     * Lists all active guilds where `azan_enabled = 1`.
     */
    listActiveGuilds() {
      assertOpenDatabase(db);

      const rows = db
        .prepare('SELECT * FROM guild_settings WHERE azan_enabled = 1 ORDER BY ROWID ASC')
        .all();

      return rows.map((row) => normalizeRow(row));
    },
  };
}
