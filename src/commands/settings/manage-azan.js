import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('manage-azan')
    .setDescription('Activate or deactivate Azan bot notifications')
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Activate or deactivate notifications')
        .setRequired(true)
        .addChoices(
          { name: 'Activate', value: 'activate' },
          { name: 'Deactivate', value: 'deactivate' },
        ),
    ),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /manage-azan.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
