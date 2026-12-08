# Testing & Verification Reference

[← Back to README](../README.md)

## Quick Command Summary

| Command | Scope | Runs in CI? | Description |
| :--- | :--- | :--- | :--- |
| `npm test` | All unit & structure suites (`tests/**/*.test.js`) | Yes | Runs all automated tests using Node's built-in test runner |
| `npm run lint` | `src/`, `tests/`, `scripts/` | No *(used locally)* | Standard ESLint check |
| `npm run lint:ci` | `src/`, `tests/`, `scripts/` | Yes | ESLint gate requiring `>= 70%` confidence and `0` fatal errors |
| `npm run test:aladhan` | Live AlAdhan API (`scripts/test-aladhan-live.js`) | **No** | Tests live `timingsByCity` and `calendarByCity` using `.env` values |
| `node scripts/healthcheck.js` | Env & SQLite (`scripts/healthcheck.js`) | **No** | Verifies env config & read-only SQLite `SELECT 1` (used by Docker `HEALTHCHECK`) |
| `npm run db:override` | Local SQLite (`scripts/db-override.js`) | **No** | Overwrites `guild_settings` & migrates `azan_members` to `.env` (supports `-- --dry-run`) |
| `npm run db:clean` | Local SQLite (`scripts/db-clean.js`) | **No** | Clears runtime rows in `guild_settings`, `azan_members`, `prayer_times_cache` (supports `-- --table <name>`) |
| `npm run db:export-members` | Local SQLite (`scripts/db-export-members.js`) | **No** | Exports `azan_members` rows to JSON (`-- --out <path>`) |
| `npm run db:import-members` | Local SQLite (`scripts/db-import-members.js`) | **No** | Bulk-imports `azan_members`, overriding `guild_id` from `guild_settings` (`-- --file`, `-- --dry-run`) |
| `/test vc-id:<id>` | Discord Voice Channel *(in Discord)* | No | Joins VC by ID with DAVE E2EE and plays test audio |

See [Scripts, Database & Member Migration Guide](scripts-and-db.md) for full script usage and Portainer drop-in migration steps.

---

## Automated Unit & Structure Test Cases (`npm test`)

Run the full suite:
```bash
npm test
```

Run an individual test file:
- **AlAdhan API Provider & Strict `.env` Tests** ([tests/aladhan.provider.test.js](../tests/aladhan.provider.test.js)):
  ```bash
  node --test tests/aladhan.provider.test.js
  ```
  Covers:
  - Failing fast (`[Startup Config Error]`) when any `ALADHAN_*` variable is missing or empty (no fallback defaults)
  - Rejecting non-integer `ALADHAN_METHOD` / `ALADHAN_SCHOOL` values
  - Stripping timezone suffixes via `extractHhmm()`
  - Validating `calendarByCity` `data[]` arrays and `timingsByCity` responses for the **current date & time** (mocked HTTP)
  - Throwing `[AlAdhan Schema Error]` on malformed API payloads

- **Discord Commands & Events Structure Tests** ([tests/commands.test.js](../tests/commands.test.js)):
  ```bash
  node --test tests/commands.test.js
  ```
  Covers:
  - Validating all 9 slash commands export `data` (`SlashCommandBuilder`) and `execute`
  - Validating `clientReady` and `interactionCreate` use `discord.js` `Events` enums

- **Lint Confidence Gate Tests** ([tests/lint-gate.test.js](../tests/lint-gate.test.js)):
  ```bash
  node --test tests/lint-gate.test.js
  ```
  Covers:
  - `100%` pass at `0` issues, `70%` pass boundary (`6` errors), `65%` fail (`7` errors), and immediate fail on fatal syntax errors

- **Voice Audio Helper Tests** ([tests/voice.service.test.js](../tests/voice.service.test.js)):
  ```bash
  node --test tests/voice.service.test.js
  ```
  Covers:
  - `buildChimePcmBuffer()` generating valid 48kHz stereo 16-bit PCM audio
  - `resolveTestAudioResource()` resolving the test audio file in `assets/audio/`

---

## Live AlAdhan Endpoint Test (Local `.env` Only)

Tests real `https://api.aladhan.com/v1` endpoints (`timingsByCity` and `calendarByCity`) for the current date and month using your local `.env` parameters. Excluded from CI so `.env` is never needed in GitHub Actions:

```bash
npm run test:aladhan
```

---

## Startup Fail-Fast Check

Verify the bot refuses to start when any `ALADHAN_*` key is missing from `.env`:

```bash
npm start
```

---

## Discord Voice Test Command

1. Deploy commands: `npm run deploy`
2. Start the bot: `npm run dev`
3. Join a voice channel and run `/test vc-id:<your-vc-id>` in Discord.
