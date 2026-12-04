import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import {
  buildErrorReplyPayload,
  formatModeratorMentions,
  resolveModeratorIds,
} from '../../services/moderator-alert.service.js';

const MAX_FIELD_VALUE_LENGTH = 1024;
const COLOR_HEALTHY = 0x2ecc71;
const COLOR_MISMATCH = 0xf39c12;
const COLOR_UNHEALTHY = 0xe74c3c;

/**
 * Safely truncates an embed field value to Discord's 1024-character limit.
 * @param {unknown} value
 * @returns {string}
 */
function truncateFieldValue(value) {
  const str = String(value ?? '');
  if (str.length === 0) {
    return 'N/A';
  }
  if (str.length <= MAX_FIELD_VALUE_LENGTH) {
    return str;
  }
  return `${str.slice(0, MAX_FIELD_VALUE_LENGTH - 3)}...`;
}

/**
 * Formats uptime seconds into a concise human-readable duration.
 * @param {number} totalSeconds
 * @returns {string}
 */
function formatUptime(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds ?? 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${secs}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${secs}s`;
  }
  return `${secs}s`;
}

export default {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('Health check for the Azan bot')
    .setContexts(InteractionContextType.Guild),

  /**
   * @param {import('discord.js').ChatInputCommandInteraction} interaction
   */
  async execute(interaction) {
    const moderatorIds = resolveModeratorIds(interaction.client);
    const statusService = interaction.client?.services?.statusService;
    if (!statusService) {
      await interaction.reply(buildErrorReplyPayload('Status service is unavailable.', moderatorIds));
      return;
    }

    const snapshot = statusService.getHealthSnapshot();
    const isMismatch = snapshot.envCrosscheck?.status === 'mismatch';
    const hasProblem = !snapshot.healthy || isMismatch;
    const color = !snapshot.healthy
      ? COLOR_UNHEALTHY
      : isMismatch
        ? COLOR_MISMATCH
        : COLOR_HEALTHY;
    const botStatusText = !snapshot.healthy
      ? 'Degraded'
      : isMismatch
        ? 'Mismatch (.env != DB)'
        : 'Online';

    const embed = new EmbedBuilder()
      .setTitle('Azan Bot Health Status')
      .setColor(color)
      .addFields(
        {
          name: 'Bot Status',
          value: truncateFieldValue(botStatusText),
          inline: true,
        },
        {
          name: 'Schema Version',
          value: truncateFieldValue(`v${snapshot.schemaVersion}`),
          inline: true,
        },
        {
          name: 'WebSocket Ping',
          value: truncateFieldValue(snapshot.wsPingMs !== null ? `${snapshot.wsPingMs} ms` : 'N/A'),
          inline: true,
        },
        {
          name: 'Uptime',
          value: truncateFieldValue(formatUptime(snapshot.uptimeSeconds)),
          inline: true,
        },
        {
          name: 'Prayer Provider',
          value: truncateFieldValue(snapshot.prayerProviderSummary),
          inline: false,
        },
        {
          name: 'Database',
          value: truncateFieldValue(snapshot.databaseStatus),
          inline: false,
        },
      )
      .setTimestamp();

    const mentions = hasProblem ? formatModeratorMentions(moderatorIds) : '';
    await interaction.reply({
      ...(mentions
        ? {
            content: `Attention ${mentions}`,
            allowedMentions: { users: [...moderatorIds] },
          }
        : {}),
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    });
  },
};
