import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('manage-member')
    .setDescription('Remove or add a member to the Azan list')
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Add or remove member')
        .setRequired(true)
        .addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }),
    )
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to add or remove').setRequired(true),
    ),
  async execute(interaction) {
    await interaction.reply({
      content: 'TODO: Implement /manage-member.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
