import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('current-prayer')
    .setDescription('List current prayer time (start time, end time, time left)'),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /current-prayer.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
