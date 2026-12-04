import { Events, MessageFlags } from 'discord.js';
import { evaluateCommandEnvGuard } from '../services/status.service.js';

export default {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);

    if (!command) {
      console.error(`No command matching ${interaction.commandName} was found.`);
      return;
    }

    const guard = evaluateCommandEnvGuard(
      interaction.client?.services?.statusService,
      interaction.commandName,
    );
    if (!guard.allowed) {
      await interaction.reply({
        content: guard.message,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(error);
      const response = {
        content: 'There was an error while executing this command!',
        flags: MessageFlags.Ephemeral,
      };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(response);
      } else {
        await interaction.reply(response);
      }
    }
  },
};
