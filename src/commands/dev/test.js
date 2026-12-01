import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('test')
    .setDescription('Developer test command: join a voice channel and play the Azan')
    .addStringOption((option) =>
      option.setName('vc-id').setDescription('Voice channel ID to join').setRequired(true),
    ),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /test voice playback.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
