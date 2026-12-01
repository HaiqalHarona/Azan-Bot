# Architecture & Project Structure

[← Back to README](../README.md)

## Folder Layout

This project follows the official **`discord.js` Guide (`discordjs.guide`)** structure using **JavaScript + ESM**, with separated placeholder directories (`services/`, `storage/`, `providers/`, `mcp/`) so business logic stays independent from Discord transport for future MCP support.

```text
Azan-Bot/
├── .env                    # Local secrets (gitignored, never committed)
├── .env.example            # Safe template with blank keys
├── .gitignore              # Protects secrets, databases, logs, and audio binaries
├── package.json            # "type": "module", minimal dependencies
├── README.md               # Entry documentation linking to docs/
├── assets/
│   └── audio/              # Local audio clips (azan-long, azan-short, chime) - gitignored
├── data/                   # Local SQLite database directory - gitignored
├── docs/                   # Developer documentation
└── src/
    ├── index.js            # Client bootstrap: loads commands & events, logs in
    ├── deploy-commands.js  # Registers slash commands via Discord REST & Routes
    ├── commands/           # Official discordjs.guide subfolder command layout
    │   ├── utility/        # /status, /shahada
    │   ├── prayer/         # /list-azan-timings, /current-prayer
    │   ├── settings/       # /manage-member, /mode, /manage-reminder, /manage-azan
    │   └── dev/            # /test
    ├── events/             # Official discordjs.guide modular gateway events
    │   ├── clientReady.js
    │   └── interactionCreate.js
    ├── services/           # Pure domain & workflow logic (Discord-agnostic)
    ├── storage/            # Persistence layer (planned: local SQLite)
    ├── providers/          # Singapore prayer times API clients
    └── mcp/                # Reserved for v2.0 MCP server
```

## Planned Workflow ("When Azan Hits")

Based on `AzanBot-Workflow.png`:

1. Fetch/read daily Singapore prayer timings (`Subuh`, `Syuruk`, `Zohor`, `Asar`, `Maghrib`, `Isyak`) from the prayer provider (`api.prayertimes.sg` primary, `data.gov.sg` / `AlAdhan method=11` fallback).
2. When an Azan time hits (and guild notifications are activated):
   - Query the guild's enrolled **Azan List**.
   - Scan all guild Voice Channels (VCs) for enrolled users.
   - **If enrolled users are in VC**: Bot joins the VC and plays the configured audio (`long`, `short`, or `chime`).
   - **If no enrolled users are in VC**: Bot sends an Azan announcement to the guild's text channel.

## Dependencies to Add During Implementation

- **Voice & DAVE E2EE** (when implementing `src/services/voice` & `/test`):
  ```bash
  npm install @discordjs/voice @snazzah/davey @discordjs/opus ffmpeg-static libsodium-wrappers
  ```
- **SQLite**: Node.js `v22.5+` provides built-in `node:sqlite` (`DatabaseSync`), or `better-sqlite3` can be installed if targeting older Node LTS versions.
