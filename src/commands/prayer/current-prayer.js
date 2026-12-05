import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import {
  buildErrorReplyPayload,
  resolveModeratorIds,
} from '../../services/moderator-alert.service.js';

const COLOR_ACTIVE_PRAYER = 0x2ecc71;
const COLOR_BETWEEN_PRAYERS = 0x95a5a6;

export default {
  data: new SlashCommandBuilder()
    .setName('current-prayer')
    .setDescription('List current prayer time (start time, end time, time left)')
    .setContexts(InteractionContextType.Guild),

  /**
   * @param {import('discord.js').ChatInputCommandInteraction} interaction
   */
  async execute(interaction) {
    const moderatorIds = resolveModeratorIds(interaction.client);
    const prayerTimesService = interaction.client?.services?.prayerTimesService;
    if (!prayerTimesService) {
      await interaction.reply(
        buildErrorReplyPayload('Prayer times service is unavailable.', moderatorIds),
      );
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const window = await prayerTimesService.getCurrentPrayerWindow();
    const subtitle = window.hijriDate
      ? `${window.dateHeader} (${window.hijriDate})`
      : window.dateHeader;

    const embed = new EmbedBuilder()
      .setTitle('Current Prayer Window')
      .setDescription(subtitle)
      .setColor(window.isPrayerActive ? COLOR_ACTIVE_PRAYER : COLOR_BETWEEN_PRAYERS)
      .addFields(
        { name: 'Current Prayer', value: window.currentPrayer, inline: false },
        { name: 'Start Time', value: window.startTime, inline: true },
        { name: 'End Time', value: window.endTime, inline: true },
        { name: 'Time Left', value: window.timeLeftFormatted, inline: true },
        {
          name: 'Next Prayer',
          value: `${window.nextPrayer} (${window.nextPrayerTime})`,
          inline: false,
        },
      )
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
