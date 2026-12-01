import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('manage-reminder')
    .setDescription('Reminder for upcoming prayer time and time left for current prayer'),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /manage-reminder.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
