/**
 * @param {unknown} db
 */
function assertOpenDatabase(db) {
  if (!db || db.isOpen === false || typeof db.prepare !== 'function') {
    throw new Error('[Storage Error] Open database handle is required.');
  }
}

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
function assertNonEmptyId(value, fieldName) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`[Storage Error] ${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

/**
 * Creates a SQLite repository for `azan_members`.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createAzanMembersRepo(db) {
  assertOpenDatabase(db);

  return {
    /**
     * Enrolls a user in a guild's Azan notification list.
     * @param {string} guildId
     * @param {string} userId
     * @param {string | null} [addedBy]
     * @returns {{ added: boolean, alreadyExists: boolean }}
     */
    add(guildId, userId, addedBy = null) {
      assertOpenDatabase(db);
      const cleanGuildId = assertNonEmptyId(guildId, 'guildId');
      const cleanUserId = assertNonEmptyId(userId, 'userId');
      const cleanAddedBy =
        addedBy === null || addedBy === undefined ? null : assertNonEmptyId(addedBy, 'addedBy');

      const result = db
        .prepare('INSERT OR IGNORE INTO azan_members (guild_id, user_id, added_by) VALUES (?, ?, ?)')
        .run(cleanGuildId, cleanUserId, cleanAddedBy);

      const changes = Number(result.changes ?? 0);
      return {
        added: changes > 0,
        alreadyExists: changes === 0,
      };
    },

    /**
     * Removes a user from a guild's Azan notification list.
     * @param {string} guildId
     * @param {string} userId
     * @returns {{ removed: boolean }}
     */
    remove(guildId, userId) {
      assertOpenDatabase(db);
      const cleanGuildId = assertNonEmptyId(guildId, 'guildId');
      const cleanUserId = assertNonEmptyId(userId, 'userId');

      const result = db
        .prepare('DELETE FROM azan_members WHERE guild_id = ? AND user_id = ?')
        .run(cleanGuildId, cleanUserId);

      return {
        removed: Number(result.changes ?? 0) > 0,
      };
    },

    /**
     * Lists all enrolled members for a guild in deterministic creation order.
     * @param {string} guildId
     * @returns {Array<{ guildId: string, userId: string, addedBy: string | null, createdAt: string }>}
     */
    listByGuild(guildId) {
      assertOpenDatabase(db);
      const cleanGuildId = assertNonEmptyId(guildId, 'guildId');

      const rows = db
        .prepare(
          'SELECT guild_id, user_id, added_by, created_at FROM azan_members WHERE guild_id = ? ORDER BY created_at ASC, user_id ASC',
        )
        .all(cleanGuildId);

      return rows.map((row) => ({
        guildId: row.guild_id,
        userId: row.user_id,
        addedBy: row.added_by ?? null,
        createdAt: row.created_at,
      }));
    },

    /**
     * Checks whether a user is enrolled in a guild's Azan notification list.
     * @param {string} guildId
     * @param {string} userId
     * @returns {boolean}
     */
    has(guildId, userId) {
      assertOpenDatabase(db);
      const cleanGuildId = assertNonEmptyId(guildId, 'guildId');
      const cleanUserId = assertNonEmptyId(userId, 'userId');

      const row = db
        .prepare('SELECT 1 AS found FROM azan_members WHERE guild_id = ? AND user_id = ? LIMIT 1')
        .get(cleanGuildId, cleanUserId);

      return Boolean(row);
    },
  };
}
