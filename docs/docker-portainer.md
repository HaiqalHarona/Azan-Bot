# Docker & Portainer Deployment Guide

[← Back to README](../README.md)

Azan-Bot includes a multi-stage [`Dockerfile`](../Dockerfile) (`node:22-slim`), [`.dockerignore`](../.dockerignore), container health check ([`scripts/healthcheck.js`](../scripts/healthcheck.js)), and [`docker-compose.yml`](../docker-compose.yml) designed for **Portainer Stacks** with zero homelab CLI usage.

---

## 1. Deploy in Portainer (Git Repository Stack)

1. Open Portainer → **Stacks** → **Add stack**.
2. Choose **Repository** build method:
   - **Repository URL**: `https://github.com/HaiqalHarona/Azan-Bot`
   - **Repository reference**: `refs/heads/main`
   - **Compose path**: `docker-compose.yml`
3. Under **Environment variables** in Portainer, add your values (do not commit `.env` to Git):

   | Variable | Required | Example / Notes |
   | :--- | :--- | :--- |
   | `DISCORD_TOKEN` | Yes | Bot token from Discord Developer Portal |
   | `CLIENT_ID` | Yes | Discord Application ID (used if deploying commands) |
   | `GUILD_ID` | Yes | Target Discord server ID |
   | `AUDIO_VOLUME` | Yes | Playback multiplier, e.g. `2.5` (no fallback) |
   | `PRAYER_PROVIDER` | Compose default | `prayertimes_sg` *(default)* or `aladhan` |
   | `PRAYERTIMES_SG_BASE_URL` | When `prayertimes_sg` | `https://api.prayertimes.sg` *(Compose default)* |
   | `TIMEZONE` / `TZ` | Compose default | `Asia/Singapore` *(Compose default)* |
   | `DATABASE_PATH` | Compose default | `/app/data/azan-bot.db` *(mounted on `azan_data`)* |
   | `ANNOUNCEMENT_CHANNEL_ID` | Optional | Fixed text channel ID (leave blank to set via `/manage-azan`) |
   | `MODERATOR_IDS` | Optional | Comma-separated Discord user IDs to ping on errors |
   | `DATA_VOLUME_PATH` | Optional | Host path on server for `/app/data` (defaults to `azan_data` named volume) |
   | `AUDIO_VOLUME_PATH` | Optional | Host path on server for `/app/assets/audio` (defaults to `azan_audio` named volume) |
   | `ALADHAN_*` | Only if `aladhan` | Required only when `PRAYER_PROVIDER=aladhan` |

4. Click **Deploy the stack**. Portainer builds `azan-bot`, creates persistent volumes (`azan_data`, `azan_audio`), and monitors health via `HEALTHCHECK`.

---

## 2. Managing Data & Audio Clips (Existing Server FileBrowser / Host Bind Mounts)

If you already run **FileBrowser** on your homelab with a Git-backed Portainer Stack, set these two variables under **Environment variables** in Portainer (using the server folders owned by UID/GID `1000:1000` to match `USER node`):

- `DATA_VOLUME_PATH=/path/on/server/azan-bot/data`
- `AUDIO_VOLUME_PATH=/path/on/server/azan-bot/audio`

*(If omitted, Docker falls back to the named volumes `azan_data` and `azan_audio`.)*

- **Audio folder (`/app/assets/audio`)**:
  - `azan-long.mp3` (used by `/mode type:long`)
  - `azan-short.mp3` (used by `/mode type:short`)
  - `chime.mp3` (used by `/mode type:chime`; falls back to synthesized PCM chime if omitted)
- **Data folder (`/app/data`)**:
  - `azan-bot.db` (created automatically)
  - `azan-members-import.json` (optional drop-in import file)

---

## 3. Migrating `azan_members` Without Homelab CLI

1. On your local machine, export your enrolled list:
   ```bash
   npm run db:export-members
   ```
   This creates `data/azan-members-import.json`.
2. Upload `azan-members-import.json` into your mapped `/app/data` folder via your server's FileBrowser or SSH, and **Restart** `azan-bot` in Portainer.
3. On startup, the bot automatically seeds `guild_settings` from `GUILD_ID`, overrides every imported row's `guild_id` to match `guild_settings.guild_id`, inserts all members cleanly via `INSERT OR IGNORE`, and renames the file to `azan-members-import.done.json`.

See [Scripts, Database & Member Migration Guide](scripts-and-db.md) for full CLI options (`--dry-run`, custom paths) and all database scripts.

---

## 4. Registering Slash Commands

Slash commands live on Discord's servers (not inside SQLite). If you have already run `npm run deploy` from your PC once, no action is needed unless command definitions change. To register commands later from Portainer UI, open the `azan-bot` container → **Console** (`>_`) and run:

```bash
npm run deploy
```
