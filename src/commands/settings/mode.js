import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('mode')
    .setDescription('Play long Azan, short Azan, or notification chime')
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
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /mode.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
