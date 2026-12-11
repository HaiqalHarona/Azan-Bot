import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getShahadaGuide } from '../../services/shahada.service.js';

const EMBED_COLOR = 0x1f6fae;

/**
 * Formats the scraped Allah's Word Shahada & Convert to Islam guide into a Discord embed.
 * @param {ReturnType<typeof getShahadaGuide>} guide
 */
export function buildShahadaEmbed(guide = getShahadaGuide()) {
  const stepsValue = guide.steps
    .map((item) => `**${item.step}. ${item.title}**\n${item.description}`)
    .join('\n\n');

  const afterLinks = guide.afterConverting.links
    .map((item) => `• [${item.label}](${item.url})`)
    .join('\n');

  const concernsValue = guide.commonConcerns
    .map((item) => `• [${item.title}](${item.url}) — ${item.summary}`)
    .join('\n');

  const learningValue = [
    ...guide.learningPath.map((item) => `• [${item.label}](${item.url})`),
    `• Videos: ${guide.videos.map((v) => `[${v.title}](${v.url})`).join(' | ')}`,
  ].join('\n');

  const faqValue = guide.faq
    .map((item) => `**${item.question}**\n${item.answer}`)
    .join('\n\n');

  return new EmbedBuilder()
    .setTitle(guide.title)
    .setURL(guide.sourceUrl)
    .setColor(EMBED_COLOR)
    .setDescription(
      [
        guide.lead,
        '',
        '**The Simple Answer**',
        guide.simpleAnswer,
        `> *${guide.sincerityNote}*`,
        '',
        `Source: [${guide.sourceName} — Convert to Islam](${guide.sourceUrl})`,
      ].join('\n'),
    )
    .addFields(
      {
        name: 'The Shahada',
        value: [
          guide.shahada.intro,
          `**English meaning:** ${guide.shahada.englishMeaning}`,
          `**Arabic transliteration:** *${guide.shahada.arabicTransliteration}*`,
          guide.shahada.languageNote,
          `[Listen to the Shahada Audio (MP3)](${guide.shahada.audioUrl})`,
        ].join('\n'),
        inline: false,
      },
      {
        name: 'How to Convert to Islam Step by Step',
        value: stepsValue,
        inline: false,
      },
      {
        name: 'What Happens After You Convert?',
        value: `${guide.afterConverting.summary}\n${afterLinks}`,
        inline: false,
      },
      {
        name: 'Common Concerns Before Converting',
        value: concernsValue,
        inline: false,
      },
      {
        name: 'A Gentle Learning Path & Videos',
        value: learningValue,
        inline: false,
      },
      {
        name: 'Convert to Islam FAQ',
        value: faqValue,
        inline: false,
      },
      {
        name: 'Full Guide Reference',
        value: guide.sourceUrl,
        inline: false,
      },
    )
    .setFooter({ text: `Source: ${guide.sourceName} (${guide.sourceUrl})` })
    .setTimestamp();
}

export default {
  data: new SlashCommandBuilder()
    .setName('shahada')
    .setDescription('Step-by-step guide for taking the Shahada'),

  /**
   * @param {import('discord.js').ChatInputCommandInteraction} interaction
   */
  async execute(interaction) {
    const embed = buildShahadaEmbed();

    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    });
  },
};
