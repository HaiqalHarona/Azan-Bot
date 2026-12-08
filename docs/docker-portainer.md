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
   | `ALADHAN_*` | Only if `aladhan` | Required only when `PRAYER_PROVIDER=aladhan` |

4. Click **Deploy the stack**. Portainer builds the image, creates the `azan_data` and `azan_audio` persistent volumes, and monitors health automatically via `HEALTHCHECK`.

---

## 2. Audio Clips (`azan_audio` Volume)

Custom `.mp3` clips are gitignored and live outside the container image inside the **`azan_audio`** volume (`/app/assets/audio`):

- `azan-long.mp3` (used by `/mode type:long`)
- `azan-short.mp3` (used by `/mode type:short`)
- `chime.mp3` (used by `/mode type:chime`; falls back to synthesized PCM chime if omitted)

Upload or mount them into the `/app/assets/audio` volume (via Portainer volume browser, SMB/SFTP share, or a host bind mount if you swap `azan_audio` in Compose).

---

## 3. Migrating `azan_members` Without Homelab CLI

1. On your local machine, export your enrolled list:
   ```bash
   npm run db:export-members
   ```
   This creates `data/azan-members-import.json`.
2. Copy `azan-members-import.json` into your Portainer `azan_data` volume (`/app/data/azan-members-import.json`) and restart/redeploy the container.
3. On startup, the bot automatically seeds `guild_settings` from `GUILD_ID`, overrides every imported row's `guild_id` to match `guild_settings.guild_id`, inserts all members cleanly via `INSERT OR IGNORE`, and renames the file to `azan-members-import.done.json`.

See [Scripts, Database & Member Migration Guide](scripts-and-db.md) for full CLI options (`--dry-run`, custom paths) and all database scripts.

---

## 4. Registering Slash Commands

Slash commands live on Discord's servers (not inside SQLite). If you have already run `npm run deploy` from your PC once, no action is needed unless command definitions change. To register commands later from Portainer UI, open the `azan-bot` container → **Console** (`>_`) and run:

```bash
npm run deploy
```
