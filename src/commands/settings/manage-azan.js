import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import {
  buildErrorReplyPayload,
  resolveModeratorIds,
} from '../../services/moderator-alert.service.js';

export default {
  data: new SlashCommandBuilder()
    .setName('manage-azan')
    .setDescription('Activate or deactivate Azan bot notifications')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Activate or deactivate notifications')
        .setRequired(true)
        .addChoices(
          { name: 'Activate', value: 'activate' },
          { name: 'Deactivate', value: 'deactivate' },
        ),
    )
    .addChannelOption((option) =>
      option
        .setName('channel')
        .setDescription('Optional text channel for Azan announcements')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
    ),

  /**
   * @param {import('discord.js').ChatInputCommandInteraction} interaction
   */
  async execute(interaction) {
    const moderatorIds = resolveModeratorIds(interaction.client);

    if (!interaction.guildId) {
      await interaction.reply(
        buildErrorReplyPayload('This command can only be used inside a server.', moderatorIds),
      );
      return;
    }

    const guildSettingsService = interaction.client?.services?.guildSettingsService;
    if (!guildSettingsService) {
      await interaction.reply(
        buildErrorReplyPayload('Guild settings service is unavailable.', moderatorIds),
      );
      return;
    }

    const action = interaction.options.getString('action', true);
    const channel = interaction.options.getChannel('channel');

    const getPinned = interaction.client?.services?.getPinnedAnnouncementChannelId;
    const pinnedChannelId =
      typeof getPinned === 'function'
        ? getPinned()
        : (process.env.ANNOUNCEMENT_CHANNEL_ID?.trim() || null);

    if (channel && pinnedChannelId !== null && channel.id !== pinnedChannelId) {
      await interaction.reply(
        buildErrorReplyPayload(
          'Announcement channel is pinned by ANNOUNCEMENT_CHANNEL_ID in .env and cannot be changed via /manage-azan. Update ANNOUNCEMENT_CHANNEL_ID in .env and run "npm run db:override", or unset ANNOUNCEMENT_CHANNEL_ID in .env to manage it via /manage-azan.',
          moderatorIds,
        ),
      );
      return;
    }

    const enabled = action === 'activate';
    const updated = guildSettingsService.setAzanEnabled(
      interaction.guildId,
      enabled,
      channel ? channel.id : undefined,
    );

    await interaction.client?.services?.schedulerService?.refreshGuildReminders?.(
      interaction.guildId,
    );

    const statusText = updated.azanEnabled ? 'activated' : 'deactivated';
    const channelSuffix = updated.announcementChannelId
      ? ` Announcement channel: <#${updated.announcementChannelId}>.`
      : '';

    await interaction.reply({
      content: `Azan notifications have been **${statusText}**.${channelSuffix}`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
