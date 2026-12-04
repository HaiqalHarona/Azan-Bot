import { Events } from 'discord.js';
import {
  buildErrorReplyPayload,
  resolveModeratorIds,
} from '../services/moderator-alert.service.js';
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

    const moderatorIds = resolveModeratorIds(interaction.client);
    const guard = evaluateCommandEnvGuard(
      interaction.client?.services?.statusService,
      interaction.commandName,
      moderatorIds,
    );
    if (!guard.allowed) {
      await interaction.reply(guard.payload);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(error);
      const response = buildErrorReplyPayload(
        'There was an error while executing this command!',
        moderatorIds,
      );
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(response);
      } else {
        await interaction.reply(response);
      }
    }
  },
};
