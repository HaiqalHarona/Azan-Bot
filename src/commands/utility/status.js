import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('Health check for the Azan bot'),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /status health check.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
