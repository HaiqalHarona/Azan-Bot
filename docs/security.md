# Data & Security Standards

[← Back to README](../README.md)

## Never Commit Sensitive Data to GitHub

1. **Environment Variables Only (`.env`)**:
   - Copy `.env.example` to `.env` locally and store `DISCORD_TOKEN`, `CLIENT_ID`, and `GUILD_ID` there.
   - Never use `config.json` with real tokens or hardcode IDs/secrets in `src/`.
2. **`.gitignore` Protections**:
   - `.env` and `.env.*` (except `.env.example`) are ignored.
   - Local database files (`data/`, `*.db`, `*.sqlite`) are ignored so guild configurations and enrolled user IDs never leave the host environment.
   - Local audio files (`assets/audio/*.mp3`, `*.wav`, `*.ogg`, `*.opus`) and logs (`logs/`, `*.log`) are ignored.
3. **Least-Privilege Discord Intents**:
   - `src/index.js` requests only `GatewayIntentBits.Guilds` and `GatewayIntentBits.GuildVoiceStates`.
   - Privileged intents (`GuildMembers`, `MessageContent`, `GuildPresences`) are **not** required or enabled.
4. **Minimal Data Retention & Safe Logging**:
   - Store only Discord Snowflake IDs (`guild_id`, `user_id`, `channel_id`) and setting flags—no emails, usernames, or message contents.
   - Never log `process.env.DISCORD_TOKEN` or authorization headers.

## Pre-Push Checklist

Run before committing or pushing to GitHub:

```bash
git status
```

Verify `.env` and `data/*.db` do **not** appear in staged or untracked files.
