import {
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
    .setName('manage-reminder')
    .setDescription('Reminder for upcoming prayer time and time left for current prayer')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName('status')
        .setDescription('Enable or disable pre-prayer reminders')
        .setRequired(true)
        .addChoices(
          { name: 'Enabled', value: 'enabled' },
          { name: 'Disabled', value: 'disabled' },
        ),
    )
    .addIntegerOption((option) =>
      option
        .setName('minutes')
        .setDescription('Minutes before prayer time to send reminder (1-120)')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(120),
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

    const status = interaction.options.getString('status', true);
    const minutes = interaction.options.getInteger('minutes');

    const existing = guildSettingsService.getSettings(interaction.guildId);
    const minutesBefore =
      minutes ??
      (existing?.reminderMinutesBefore >= 1 && existing.reminderMinutesBefore <= 120
        ? existing.reminderMinutesBefore
        : 15);

    const updated = guildSettingsService.setReminderSettings(interaction.guildId, {
      enabled: status === 'enabled',
      minutesBefore,
    });

    await interaction.client?.services?.schedulerService?.refreshGuildReminders?.(
      interaction.guildId,
    );

    const statusLabel = updated.reminderEnabled ? 'enabled' : 'disabled';
    await interaction.reply({
      content: `Pre-prayer reminders are now **${statusLabel}** (${updated.reminderMinutesBefore} minute(s) before prayer time).`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
