import { assertValidTimeZone } from '../utils/time.js';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;
const VALID_AUDIO_MODES = new Set(['long', 'short', 'chime']);
const DEFAULT_REMINDER_MINUTES = 15;

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
function assertSnowflake(value, fieldName) {
  if (typeof value !== 'string') {
    throw new Error(
      `[Guild Settings Error] Invalid ${fieldName}: expected a Discord Snowflake string.`,
    );
  }
  const trimmed = value.trim();
  if (!SNOWFLAKE_REGEX.test(trimmed)) {
    throw new Error(
      `[Guild Settings Error] Invalid ${fieldName}: must be a 17-20 digit Discord Snowflake.`,
    );
  }
  return trimmed;
}

/**
 * @param {Record<string, any> | undefined} options
 */
function assertRepo(options) {
  const repo = options?.repo;
  if (
    !repo ||
    typeof repo.getByGuildId !== 'function' ||
    typeof repo.upsert !== 'function' ||
    typeof repo.listActiveGuilds !== 'function'
  ) {
    throw new Error('[Guild Settings Error] Valid guild settings repository is required.');
  }
  return repo;
}

/**
 * @param {unknown} mode
 * @returns {'long' | 'short' | 'chime'}
 */
function assertAudioMode(mode) {
  if (typeof mode !== 'string') {
    throw new Error(
      "[Guild Settings Error] Invalid audio mode: must be 'long', 'short', or 'chime'.",
    );
  }
  const normalized = mode.trim().toLowerCase();
  if (!VALID_AUDIO_MODES.has(normalized)) {
    throw new Error(
      "[Guild Settings Error] Invalid audio mode: must be 'long', 'short', or 'chime'.",
    );
  }
  return /** @type {'long' | 'short' | 'chime'} */ (normalized);
}

/**
 * Creates a Discord-agnostic service for persistent per-guild Azan & reminder settings.
 * @param {{
 *   repo: ReturnType<typeof import('../storage/guild-settings.repo.js').createGuildSettingsRepo>,
 *   defaultTimeZone?: string,
 * }} options
 */
export function createGuildSettingsService(options) {
  const repo = assertRepo(options);
  const defaultTimeZone = assertValidTimeZone(options?.defaultTimeZone ?? 'Asia/Singapore');

  return {
    /**
     * Reads current settings for a guild, or null if not yet configured.
     * @param {string} guildId
     */
    getSettings(guildId) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      return repo.getByGuildId(cleanGuildId);
    },

    /**
     * Persists the guild's Azan audio playback mode (`long` | `short` | `chime`).
     * @param {string} guildId
     * @param {'long' | 'short' | 'chime'} mode
     */
    setAudioMode(guildId, mode) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      const cleanMode = assertAudioMode(mode);
      const existing = repo.getByGuildId(cleanGuildId);

      return repo.upsert(cleanGuildId, {
        audioMode: cleanMode,
        ...(!existing ? { timezone: defaultTimeZone } : {}),
      });
    },

    /**
     * Enables or disables Azan notifications for a guild, optionally updating announcementChannelId.
     * @param {string} guildId
     * @param {boolean} enabled
     * @param {string | null} [announcementChannelId]
     */
    setAzanEnabled(guildId, enabled, announcementChannelId) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      if (typeof enabled !== 'boolean') {
        throw new Error('[Guild Settings Error] enabled must be a boolean.');
      }

      let cleanChannelId;
      if (announcementChannelId !== undefined) {
        cleanChannelId =
          announcementChannelId === null
            ? null
            : assertSnowflake(announcementChannelId, 'announcementChannelId');
      }

      const existing = repo.getByGuildId(cleanGuildId);

      return repo.upsert(cleanGuildId, {
        azanEnabled: enabled,
        ...(announcementChannelId !== undefined ? { announcementChannelId: cleanChannelId } : {}),
        ...(!existing ? { timezone: defaultTimeZone } : {}),
      });
    },

    /**
     * Persists pre-prayer reminder status and lead time (1..120 minutes).
     * @param {string} guildId
     * @param {{ enabled: boolean, minutesBefore?: number }} params
     */
    setReminderSettings(guildId, { enabled, minutesBefore } = {}) {
      const cleanGuildId = assertSnowflake(guildId, 'guildId');
      if (typeof enabled !== 'boolean') {
        throw new Error('[Guild Settings Error] enabled must be a boolean.');
      }

      if (minutesBefore !== undefined) {
        if (!Number.isSafeInteger(minutesBefore) || minutesBefore < 1 || minutesBefore > 120) {
          throw new Error(
            '[Guild Settings Error] minutesBefore must be an integer between 1 and 120.',
          );
        }
      }

      const existing = repo.getByGuildId(cleanGuildId);

      return repo.upsert(cleanGuildId, {
        reminderEnabled: enabled,
        ...(minutesBefore !== undefined
          ? { reminderMinutesBefore: minutesBefore }
          : !existing
            ? { reminderMinutesBefore: DEFAULT_REMINDER_MINUTES }
            : {}),
        ...(!existing ? { timezone: defaultTimeZone } : {}),
      });
    },

    /**
     * Lists all active guilds where Azan notifications are enabled.
     */
    listActiveGuilds() {
      return repo.listActiveGuilds();
    },
  };
}
