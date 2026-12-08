# Bot Commands Reference

[← Back to README](../README.md)

## Slash Commands

| Command | Folder | Permissions | Description |
| :--- | :--- | :--- | :--- |
| `/status` | `src/commands/utility/status.js` | Everyone | Health check for bot, database, and prayer API |
| `/shahada` | `src/commands/utility/shahada.js` | Everyone | Step-by-step guide for taking the Shahada |
| `/list-azan-timings` | `src/commands/prayer/list-azan-timings.js` | Everyone | List all prayer timings for the day |
| `/current-prayer` | `src/commands/prayer/current-prayer.js` | Everyone | List current prayer time (start, end, time left) |
| `/manage-member <add\|remove> <user>` | `src/commands/settings/manage-member.js` | `ManageGuild` | Add or remove a member from the guild's Azan list |
| `/list-azan-members` | `src/commands/settings/list-azan-members.js` | `ManageGuild` | List all members currently enrolled in the guild's Azan list |
| `/mode <short\|long\|chime>` | `src/commands/settings/mode.js` | `ManageGuild` | Choose `long` Azan, `short` Azan, or `chime` playback mode |
| `/manage-reminder <enabled\|disabled> [minutes]` | `src/commands/settings/manage-reminder.js` | `ManageGuild` | Enable/disable pre-prayer reminders and set lead time (`1–120` minutes, default `15`) |
| `/manage-azan <activate\|deactivate> [channel]` | `src/commands/settings/manage-azan.js` | `ManageGuild` | Enable or disable Azan notifications and optionally set the announcement text channel |
| `/test <vc-id>` | `src/commands/dev/test.js` | `Administrator` | Developer command: join VC and play test audio |

## Settings & Configuration Notes

- **Permissions**: `/manage-member`, `/list-azan-members`, `/mode`, `/manage-reminder`, and `/manage-azan` are guild-only commands requiring `ManageGuild` (`PermissionFlagsBits.ManageGuild`).
- **Announcement Channel & `.env` `ANNOUNCEMENT_CHANNEL_ID` Pinning**:
  - When `ANNOUNCEMENT_CHANNEL_ID` is **unset** in `.env`, `/manage-azan` can optionally update the guild's `announcement_channel_id` via the `channel` option (`GuildText` or `GuildAnnouncement`).
  - When `ANNOUNCEMENT_CHANNEL_ID` is **pinned** in `.env`, `/manage-azan` rejects conflicting `channel` values to prevent `.env != DB` mismatches. Either update `.env` and run `npm run db:override`, or unset `ANNOUNCEMENT_CHANNEL_ID` in `.env` to manage it dynamically in Discord.
  - At dispatch time, the Azan dispatcher resolves the text channel as `guild_settings.announcement_channel_id ?? env.ANNOUNCEMENT_CHANNEL_ID`.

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
