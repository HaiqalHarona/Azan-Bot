# Scripts, Database & Member Migration Guide

[← Back to README](../README.md)

Complete reference for every script in [`package.json`](../package.json) and [`scripts/`](../scripts), plus step-by-step instructions for exporting and bulk-importing `azan_members` with automatic `guild_id` override.

---

## 1. All Project Script Commands

### Bot Runtime & Command Registration
| Command | Underlying File | Description |
| :--- | :--- | :--- |
| `npm start` | `src/index.js` | Validates `.env`, opens SQLite, runs migrations, runs startup drop-in member import (if present), warms prayer cache, and starts Discord bot + scheduler |
| `npm run dev` | `nodemon` (`src/index.js`) | Runs the bot in watch mode, restarting on edits to `src/` or `.env` |
| `npm run deploy` | `src/deploy-commands.js` | Registers all 10 slash commands to your dev server (`GUILD_ID`) instantly |
| `npm run deploy -- --global` | `src/deploy-commands.js` | Registers all 10 slash commands globally across servers |

### Quality, Testing & Container Health
| Command | Underlying File | Description |
| :--- | :--- | :--- |
| `npm test` | `tests/**/*.test.js` | Runs all automated unit and integration tests using `node --test` |
| `npm run lint` | `eslint src tests scripts` | Runs standard ESLint checks across source, tests, and scripts |
| `npm run lint:ci` | `scripts/lint-gate.js` | Runs the CI ESLint gate (requires `>= 70%` confidence and `0` fatal errors) |
| `npm run test:aladhan` | `scripts/test-aladhan-live.js` | Live-tests AlAdhan `timingsByCity` and `calendarByCity` using local `.env` *(not run in CI)* |
| `node scripts/healthcheck.js` | `scripts/healthcheck.js` | Verifies runtime env (`PRAYER_PROVIDER`, `AUDIO_VOLUME`, `DATABASE_PATH`) and read-only SQLite `SELECT 1` for Docker `HEALTHCHECK` |

### Database Maintenance & Migration Scripts
| Command | Underlying File | Flags / Options | Description |
| :--- | :--- | :--- | :--- |
| `npm run db:override` | `scripts/db-override.js` | `-- --dry-run` | Forces `guild_settings` to match `.env` and migrates `azan_members` composite PKs to `.env` `GUILD_ID` |
| `npm run db:clean` | `scripts/db-clean.js` | `-- --table <name>` | Deletes data rows while keeping schema/`schema_migrations` (`guild_settings`, `azan_members`, `prayer_times_cache`) |
| `npm run db:export-members` | `scripts/db-export-members.js` | `-- --out <path>` | Exports `azan_members` rows to JSON (defaults to `azan-members-import.json` next to `DATABASE_PATH`) |
| `npm run db:import-members` | `scripts/db-import-members.js` | `-- --file <path>`, `-- --dry-run` | Bulk-imports `azan_members` from JSON while overriding `guild_id` from `guild_settings` |

---

## 2. How `azan_members` Import & `guild_id` Override Rules Work

Implemented in [`src/storage/azan-members-transfer.js`](../src/storage/azan-members-transfer.js):

1. **Target `guild_id` comes strictly from `guild_settings`**:
   - On import, the bot queries `SELECT guild_id FROM guild_settings ORDER BY ROWID ASC LIMIT 1`.
   - Every imported member's `guild_id` from the JSON file is **ignored and overridden** with that `guild_settings.guild_id`.
   - If `guild_settings` is empty, import aborts with `[Members Import Error]` (start the bot once or run `npm run db:override` with `GUILD_ID` in `.env` first).
2. **Input validation & atomic safety**:
   - Accepts either `{ members: [...] }` (output of `db:export-members`) or a raw JSON array `[...]`.
   - Accepts snake_case (`user_id`, `added_by`, `created_at`) or camelCase (`userId`, `addedBy`, `createdAt`).
   - Validates every `user_id` (and non-null `added_by`) as a 17–20 digit Discord Snowflake inside a single atomic transaction — if any entry is invalid, zero rows are written.
3. **Deduplication & existing-row safety**:
   - Deduplicates repeated `user_id` values in the JSON payload.
   - Inserts via `INSERT OR IGNORE`, preserving original `added_by` / `created_at` values and safely skipping users already enrolled in the target guild.

---

## 3. Step-by-Step: Exporting & Bulk-Importing `azan_members`

### Step A: Export from Your Existing Database
1. Ensure `.env` points `DATABASE_PATH` to your source database (e.g. `data/azan-bot.db`).
2. Run:
   ```bash
   npm run db:export-members
   ```
   By default this writes `data/azan-members-import.json`. To write elsewhere:
   ```bash
   npm run db:export-members -- --out ./backup/members.json
   ```

Example exported JSON structure:
```json
{
  "version": 1,
  "exportedAt": "2026-12-08T03:30:00.000Z",
  "sourceGuildId": "111111111111111111",
  "count": 2,
  "members": [
    {
      "guild_id": "111111111111111111",
      "user_id": "333333333333333333",
      "added_by": "222222222222222222",
      "created_at": "2026-12-01 08:00:00"
    }
  ]
}
```

### Step B: Import into the Target Database

#### Option 1 — Zero-CLI Drop-In Import *(Recommended for Portainer / Docker)*
1. Ensure the target environment has `GUILD_ID` set (so startup `syncEnvToDatabase` populates `guild_settings` first).
2. Place `azan-members-import.json` inside the target `data/` folder next to `azan-bot.db` (e.g., `/app/data/azan-members-import.json` in Portainer's `azan_data` volume).
3. Start or restart the bot container.
4. On startup, [`src/index.js`](../src/index.js) automatically:
   - Syncs `guild_settings` from `.env` / environment variables,
   - Imports all members with `guild_id` overridden to `guild_settings.guild_id`, and
   - Renames `azan-members-import.json` → `azan-members-import.done.json` so it runs once.

#### Option 2 — CLI Import *(Local Workstation / Server Console)*
1. Ensure `guild_settings` already has a row (`npm run db:override` or start the bot once).
2. Preview changes without modifying SQLite (`--dry-run`):
   ```bash
   npm run db:import-members -- --dry-run
   ```
   Or with a custom file path:
   ```bash
   npm run db:import-members -- --file ./backup/members.json --dry-run
   ```
3. Run the import:
   ```bash
   npm run db:import-members
   ```
   *(Or `-- --file ./backup/members.json`.)*
