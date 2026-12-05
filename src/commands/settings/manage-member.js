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
    .setName('manage-member')
    .setDescription('Remove or add a member to the Azan list')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Add or remove member')
        .setRequired(true)
        .addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }),
    )
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to add or remove').setRequired(true),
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

    const azanListService = interaction.client?.services?.azanListService;
    if (!azanListService) {
      await interaction.reply(
        buildErrorReplyPayload('Azan list service is unavailable.', moderatorIds),
      );
      return;
    }

    const action = interaction.options.getString('action', true);
    const targetUser = interaction.options.getUser('user', true);

    if (!targetUser || !targetUser.id) {
      await interaction.reply(
        buildErrorReplyPayload('Target user could not be resolved.', moderatorIds),
      );
      return;
    }

    if (targetUser.bot === true) {
      await interaction.reply({
        content: 'Bot accounts cannot be added to or managed in the Azan list.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (action === 'add') {
      const result = azanListService.enrollMember({
        guildId: interaction.guildId,
        userId: targetUser.id,
        addedBy: interaction.user?.id ?? null,
      });

      const content = result.alreadyExists
        ? `<@${targetUser.id}> is already enrolled in the Azan list.`
        : `Added <@${targetUser.id}> to the Azan list.`;

      await interaction.reply({
        content,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { users: [] },
      });
      return;
    }

    if (action === 'remove') {
      const result = azanListService.unenrollMember({
        guildId: interaction.guildId,
        userId: targetUser.id,
      });

      const content = result.removed
        ? `Removed <@${targetUser.id}> from the Azan list.`
        : `<@${targetUser.id}> is not currently enrolled in the Azan list.`;

      await interaction.reply({
        content,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { users: [] },
      });
      return;
    }

    await interaction.reply(buildErrorReplyPayload('Unsupported action requested.', moderatorIds));
  },
};
