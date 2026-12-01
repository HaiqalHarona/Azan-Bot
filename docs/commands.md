# Bot Commands Reference

[← Back to README](../README.md)

## Planned Slash Commands

| Command | Folder | Description |
| :--- | :--- | :--- |
| `/status` | `src/commands/utility/status.js` | Health check for bot, database, and prayer API |
| `/shahada` | `src/commands/utility/shahada.js` | Step-by-step guide for taking the Shahada |
| `/list-azan-timings` | `src/commands/prayer/list-azan-timings.js` | List all Singapore Azan timings for the day |
| `/current-prayer` | `src/commands/prayer/current-prayer.js` | List current prayer time (start, end, time left) |
| `/manage-member <add\|remove> <user>` | `src/commands/settings/manage-member.js` | Add or remove a member from the Azan list |
| `/mode <short\|long\|chime>` | `src/commands/settings/mode.js` | Choose long Azan, short Azan, or chime |
| `/manage-reminder` | `src/commands/settings/manage-reminder.js` | Configure reminder for upcoming prayer & time left |
| `/manage-azan <activate\|deactivate>` | `src/commands/settings/manage-azan.js` | Enable or disable Azan bot notifications |
| `/test <vc-id>` | `src/commands/dev/test.js` | Developer command: join VC and play Azan |

## Command Module Format (`discordjs.guide` ESM)

Every command file in `src/commands/<category>/<name>.js` must export `data` and `execute`:

```js
import { MessageFlags, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('example')
    .setDescription('Example command'),
  async execute(interaction) {
    await interaction.reply({
      content: 'Example response',
      flags: MessageFlags.Ephemeral,
    });
  },
};
```

## Deploying Commands

- **Development Guild (instant)**:
  ```bash
  npm run deploy
  ```
- **Global (all servers)**:
  ```bash
  npm run deploy -- --global
  ```
