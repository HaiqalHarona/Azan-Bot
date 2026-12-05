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
    .setName('mode')
    .setDescription('Play long Azan, short Azan, or notification chime')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName('type')
        .setDescription('Audio playback mode')
        .setRequired(true)
        .addChoices(
          { name: 'Long', value: 'long' },
          { name: 'Short', value: 'short' },
          { name: 'Chime', value: 'chime' },
        ),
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

    const mode = interaction.options.getString('type', true);
    const updated = guildSettingsService.setAudioMode(interaction.guildId, mode);

    await interaction.reply({
      content: `Azan audio mode set to **${updated.audioMode}**. This will apply on the next scheduled Azan.`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
