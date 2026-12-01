import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('shahada')
    .setDescription('Step-by-step guide for taking the Shahada'),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /shahada guide.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
