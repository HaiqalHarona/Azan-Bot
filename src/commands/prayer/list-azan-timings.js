import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('list-azan-timings')
    .setDescription('List all Azan timings for today'),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /list-azan-timings.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
