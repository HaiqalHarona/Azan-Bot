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
   | `FILEBROWSER_PORT` | Compose default | Host port for the FileBrowser web uploader (`47291` default) |
   | `ALADHAN_*` | Only if `aladhan` | Required only when `PRAYER_PROVIDER=aladhan` |

4. Click **Deploy the stack**. Portainer builds `azan-bot`, starts the `azan-bot-files` FileBrowser web UI, creates persistent volumes (`azan_data`, `azan_audio`, `azan_filebrowser_db`, `azan_filebrowser_config`), and monitors health via `HEALTHCHECK`.

---

## 2. Uploading Audio Clips & Import Files via FileBrowser Web UI

The stack includes **`azan-bot-files`** (`filebrowser/filebrowser`) mapped to port **`47291`** (customizable via `FILEBROWSER_PORT`) with `PUID=1000` / `PGID=1000` matching the `azan-bot` user:

1. In Portainer → **Containers → `azan-bot-files` → Logs**, copy the auto-generated first-time `admin` password.
2. Open `http://<your-homelab-ip>:47291` in your browser, log in as `admin`, and change the password under **Settings**.
3. Drag-and-drop your files into the mounted folders:
   - **`/audio`** (`azan_audio` volume → `/app/assets/audio`):
     - `azan-long.mp3` (used by `/mode type:long`)
     - `azan-short.mp3` (used by `/mode type:short`)
     - `chime.mp3` (used by `/mode type:chime`; falls back to synthesized PCM chime if omitted)
   - **`/data`** (`azan_data` volume → `/app/data`):
     - `azan-members-import.json` (for zero-CLI `azan_members` import)

---

## 3. Migrating `azan_members` Without Homelab CLI

1. On your local machine, export your enrolled list:
   ```bash
   npm run db:export-members
   ```
   This creates `data/azan-members-import.json`.
2. Open FileBrowser (`http://<your-homelab-ip>:47291`), upload `azan-members-import.json` into **`/data`**, and **Restart** `azan-bot` in Portainer.
3. On startup, the bot automatically seeds `guild_settings` from `GUILD_ID`, overrides every imported row's `guild_id` to match `guild_settings.guild_id`, inserts all members cleanly via `INSERT OR IGNORE`, and renames the file to `azan-members-import.done.json`.

See [Scripts, Database & Member Migration Guide](scripts-and-db.md) for full CLI options (`--dry-run`, custom paths) and all database scripts.

---

## 4. Registering Slash Commands

Slash commands live on Discord's servers (not inside SQLite). If you have already run `npm run deploy` from your PC once, no action is needed unless command definitions change. To register commands later from Portainer UI, open the `azan-bot` container → **Console** (`>_`) and run:

```bash
npm run deploy
```
