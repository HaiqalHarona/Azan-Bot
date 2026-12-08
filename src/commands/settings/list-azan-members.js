import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import {
  buildErrorReplyPayload,
  resolveModeratorIds,
} from '../../services/moderator-alert.service.js';

const EMBED_COLOR = 0x1abc9c;
const MAX_DESCRIPTION_LENGTH = 4096;

/**
 * Formats enrolled member entries within Discord's 4096-character embed description limit.
 * @param {Array<{ userId: string }>} members
 * @returns {string}
 */
function formatMembersDescription(members) {
  if (!Array.isArray(members) || members.length === 0) {
    return 'No members are currently enrolled in the Azan list. Use `/manage-member` to add members.';
  }

  const lines = [];
  let currentLength = 0;

  for (let i = 0; i < members.length; i += 1) {
    const line = `${i + 1}. <@${members[i].userId}>`;
    const suffixReserve = 40;
    const nextLength = currentLength + (lines.length > 0 ? 1 : 0) + line.length;

    if (nextLength + suffixReserve > MAX_DESCRIPTION_LENGTH) {
      const remaining = members.length - i;
      lines.push(`...and ${remaining} more member(s).`);
      break;
    }

    lines.push(line);
    currentLength = nextLength;
  }

  return lines.join('\n');
}

export default {
  data: new SlashCommandBuilder()
    .setName('list-azan-members')
    .setDescription('List all members currently enrolled in the Azan list')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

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

    const members = azanListService.getEnrolledMembers(interaction.guildId);
    const embed = new EmbedBuilder()
      .setTitle(`Enrolled Azan Members (${members.length})`)
      .setDescription(formatMembersDescription(members))
      .setColor(EMBED_COLOR)
      .setTimestamp();

    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
      allowedMentions: { users: [] },
    });
  },
};
