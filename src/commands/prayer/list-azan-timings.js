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

const EMBED_COLOR = 0x1abc9c;

export default {
  data: new SlashCommandBuilder()
    .setName('list-azan-timings')
    .setDescription('List all Azan timings for today')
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

    const record = await prayerTimesService.getTodayTimings();
    const subtitle = record.hijriDate
      ? `${record.dateHeader} (${record.hijriDate})`
      : record.dateHeader;

    const embed = new EmbedBuilder()
      .setTitle("Today's Azan Timings")
      .setDescription(subtitle)
      .setColor(EMBED_COLOR)
      .addFields(
        { name: 'Subuh', value: record.times.subuh, inline: true },
        { name: 'Syuruk', value: record.times.syuruk, inline: true },
        { name: 'Zohor', value: record.times.zohor, inline: true },
        { name: 'Asar', value: record.times.asar, inline: true },
        { name: 'Maghrib', value: record.times.maghrib, inline: true },
        { name: 'Isyak', value: record.times.isyak, inline: true },
      )
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
