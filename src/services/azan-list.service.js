const SNOWFLAKE_REGEX = /^\d{17,20}$/;

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
function assertSnowflake(value, fieldName) {
  if (typeof value !== 'string') {
    throw new Error(`[Azan List Error] Invalid ${fieldName}: expected a Discord Snowflake string.`);
  }
  const trimmed = value.trim();
  if (!SNOWFLAKE_REGEX.test(trimmed)) {
    throw new Error(`[Azan List Error] Invalid ${fieldName}: must be a 17-20 digit Discord Snowflake.`);
  }
  return trimmed;
}

/**
 * @param {Record<string, any> | undefined} deps
 */
function assertRepo(deps) {
  const repo = deps?.repo;
  if (
    !repo ||
    typeof repo.add !== 'function' ||
    typeof repo.remove !== 'function' ||
    typeof repo.listByGuild !== 'function' ||
    typeof repo.has !== 'function'
  ) {
    throw new Error('[Azan List Error] Valid azan members repository is required.');
  }
  return repo;
}

/**
 * Creates a Discord-agnostic service for managing guild Azan notification member lists.
 * @param {{ repo: ReturnType<typeof import('../storage/azan-members.repo.js').createAzanMembersRepo> }} options
 */
export function createAzanListService(options) {
  const repo = assertRepo(options);

  return {
    /**
     * Enrolls a member into a guild's Azan list.
     * @param {{ guildId: string, userId: string, addedBy?: string | null }} params
     * @returns {{ guildId: string, userId: string, added: boolean, alreadyExists: boolean }}
     */
    enrollMember({ guildId, userId, addedBy = null } = {}) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      const cleanUserId = assertSnowflake(userId, 'userId');
      const cleanAddedBy =
        addedBy === null || addedBy === undefined ? null : assertSnowflake(addedBy, 'addedBy');

      const result = repo.add(cleanGuildId, cleanUserId, cleanAddedBy);
      return {
        guildId: cleanGuildId,
        userId: cleanUserId,
        added: Boolean(result.added),
        alreadyExists: Boolean(result.alreadyExists),
      };
    },

    /**
     * Unenrolls a member from a guild's Azan list.
     * @param {{ guildId: string, userId: string }} params
     * @returns {{ guildId: string, userId: string, removed: boolean }}
     */
    unenrollMember({ guildId, userId } = {}) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      const cleanUserId = assertSnowflake(userId, 'userId');

      const result = repo.remove(cleanGuildId, cleanUserId);
      return {
        guildId: cleanGuildId,
        userId: cleanUserId,
        removed: Boolean(result.removed),
      };
    },

    /**
     * Lists all enrolled members for a guild.
     * @param {string} guildId
     * @returns {Array<{ guildId: string, userId: string, addedBy: string | null, createdAt: string }>}
     */
    getEnrolledMembers(guildId) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      return repo.listByGuild(cleanGuildId);
    },

    /**
     * Checks whether a user is enrolled in a guild's Azan list.
     * @param {{ guildId: string, userId: string }} params
     * @returns {boolean}
     */
    isMemberEnrolled({ guildId, userId } = {}) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      const cleanUserId = assertSnowflake(userId, 'userId');
      return Boolean(repo.has(cleanGuildId, cleanUserId));
    },
  };
}
