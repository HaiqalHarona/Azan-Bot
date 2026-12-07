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
import { playTestAudio } from '../../services/voice.service.js';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

export default {
  data: new SlashCommandBuilder()
    .setName('test')
    .setDescription('Developer test command: join a voice channel by ID and play test audio')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
      option.setName('vc-id').setDescription('Voice channel ID to join').setRequired(true),
    ),

  /**
   * @param {import('discord.js').ChatInputCommandInteraction} interaction
   */
  async execute(interaction) {
    const moderatorIds = resolveModeratorIds(interaction.client);

    if (!interaction.guild) {
      await interaction.reply(
        buildErrorReplyPayload('This command can only be used inside a server.', moderatorIds),
      );
      return;
    }

    const vcId = interaction.options.getString('vc-id', true).trim();
    if (!SNOWFLAKE_REGEX.test(vcId)) {
      await interaction.reply(
        buildErrorReplyPayload(
          'Invalid voice channel ID format. Expected a 17-20 digit Discord ID.',
          moderatorIds,
        ),
      );
      return;
    }

    const channel =
      interaction.guild.channels.cache.get(vcId) ??
      (await interaction.guild.channels.fetch(vcId).catch(() => null));

    if (!channel || !channel.isVoiceBased()) {
      await interaction.reply(
        buildErrorReplyPayload(
          `Could not find a voice channel with ID \`${vcId}\` in this server.`,
          moderatorIds,
        ),
      );
      return;
    }

    const botMember = interaction.guild.members.me;
    if (botMember) {
      const perms = channel.permissionsFor(botMember);
      if (
        !perms?.has(PermissionFlagsBits.Connect) ||
        !perms?.has(PermissionFlagsBits.Speak)
      ) {
        await interaction.reply(
          buildErrorReplyPayload(
            `I lack **Connect** or **Speak** permissions in **${channel.name}**.`,
            moderatorIds,
          ),
        );
        return;
      }
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const getAudioVolume = interaction.client?.services?.getAudioVolume;
    const volume =
      typeof getAudioVolume === 'function'
        ? getAudioVolume()
        : interaction.client?.services?.audioVolume;

    const { sourceLabel } = await playTestAudio({
      guildId: interaction.guild.id,
      channelId: channel.id,
      adapterCreator: interaction.guild.voiceAdapterCreator,
      volume,
    });

    await interaction.editReply(
      `Joined **${channel.name}** (\`${channel.id}\`) and playing test audio (\`${sourceLabel}\`). I will disconnect automatically once playback finishes.`,
    );
  },
};
