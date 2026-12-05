# Azan Bot 1.0 — Future-Proof Implementation Milestones (No MCP)

Reference: [AzanBot-Workflow.png](AzanBot-Workflow.png)

This roadmap defines the implementation order for **Azan Bot 1.0** (excluding MCP), designed for **long-term maintainability**, **zero provider lock-in**, **multi-guild scalability**, and **clean separation** so an MCP server (`src/mcp/`) can be layered on in v2.0 without refactoring core logic.

---

## Feature Progress Checklist

- [x] **CI Pipeline & Lint Confidence Gate** (`.github/workflows/ci.yml`, `scripts/lint-gate.js`, `tests/`)
- [x] **Milestone 1: AlAdhan Prayer Times API Integration & Strict `.env` Validation** (`src/config/env.js`, `src/schemas/aladhan.schema.js`, `src/providers/aladhan.provider.js`, `scripts/test-aladhan-live.js`)
- [x] **Milestone 2: Versioned SQLite Storage & `/status` Health Check** (`src/config/env.js`, `src/storage/`, `src/services/status.service.js`, `src/commands/utility/status.js`, `src/index.js`)
- [x] **Milestone 3: Prayer Cache Layer & `/list-azan-timings`** (`src/storage/prayer-cache.repo.js`, `src/services/prayer-times.service.js`, `src/commands/prayer/list-azan-timings.js`)
- [x] **Milestone 4: Timezone-Aware Prayer Window Engine & `/current-prayer`** (`src/utils/time.js`, `src/services/prayer-times.service.js`, `src/commands/prayer/current-prayer.js`)
- [x] **Milestone 5: Multi-Guild Azan List (`/manage-member`)**
- [x] **Milestone 6: Guild Settings (`/mode`, `/manage-azan`, `/manage-reminder`)**
- [x] **Milestone 7 (Part A): DAVE Voice Service & `/test <vc-id>` Playback** (`src/services/voice.service.js`, `src/commands/dev/test.js`, `Thunder_Sound_effect.wav`)
- [x] **Milestone 7 (Part B): Multi-Mode Audio Switching & Auto-Leave on Empty VC** (`src/services/voice.service.js`, `src/events/voiceStateUpdate.js`)
- [x] **Milestone 8: Automated "When Azan Hits" Scheduler & Dispatcher** (`croner`, `src/services/scheduler.service.js`, `src/services/azan-dispatcher.service.js`, `src/storage/prayer-cache.repo.js`)
- [ ] **Milestone 9: Shahada Guide (`/shahada`)**

---

## Future-Proofing Architecture Principles

Follow these rules across every milestone so v1.0 remains resilient and v2.0 (MCP / multi-region) requires minimal changes:

1. **Transport vs. Domain Separation**: Keep `src/commands/` and `src/events/` as thin Discord adapters. Put all business logic in `src/services/` accepting plain objects (e.g. `{ guildId, userId }`) and returning plain data—never pass `discord.js` `Interaction` objects into `src/services/`.
2. **Provider-Agnostic Prayer Contract**: Isolate your chosen prayer dataset/API behind a single interface in `src/providers/`. Swapping APIs or adding fallbacks later touches only `src/providers/`.
3. **Multi-Guild & Multi-Region Ready Data Model**: Key every setting and member record by `guild_id`, and include a `timezone` column (default `Asia/Singapore`) and `region`/`method` fields in `guild_settings` so expanding beyond Singapore later requires no destructive migration.
4. **Versioned Database Migrations**: Track applied SQLite schema versions in a `schema_migrations` table so future columns/tables upgrade safely without losing guild data.
5. **Runtime Boundary Validation & Resilience**: Validate `.env` on startup (fail-fast with zero fallbacks), validate external API payloads before caching, handle Discord voice reconnects/DAVE E2EE cleanly, and clean up connections on `SIGINT`/`SIGTERM`.

---

## Prayer Timings Datasets & APIs (Options for Singapore)

**Current Integration:** **AlAdhan API** (`src/providers/aladhan.provider.js`), configured strictly via `.env`. Alternative sources remain compatible behind the same provider shape:

| Source | Type | Key Endpoints / Access | Pros | Cons / Notes |
| :--- | :--- | :--- | :--- | :--- |
| **1. AlAdhan API (`method=11`)** *(Active)* | Global Islamic Prayer Times REST API | `https://api.aladhan.com/v1/calendarByCity` & `/timingsByCity` | Built-in MUIS method (`11`); works for any date; supports global cities if expanding beyond Singapore | Computed astronomical times may differ by ±1 min from published MUIS table on edge days; strips ` (+08)` suffix |
| **2. `data.gov.sg` (Official MUIS)** | Government Open Data REST API / CSV | `https://data.gov.sg/api/action/datastore_search?resource_id=<id>` | Official Singapore MUIS timetable; high uptime; bulk archival access | Resource IDs can rotate by year unless using consolidated dataset; tabular field normalization needed |
| **3. `api.prayertimes.sg`** | Dedicated Singapore JSON REST API | `/api/v1/prayer-times/today`, `?date=YYYY-MM-DD`, `/month/:y/:m`, `/year/:y` | Clean 24h JSON + Hijri date synced to MUIS; includes `/health.json` | Third-party community wrapper; Singapore-only |
| **4. Local Static Dataset (`data/`)** | Offline JSON / CSV exported from MUIS / `data.gov.sg` | Read directly from `data/muis-timings.json` | Zero network latency, zero API downtime, zero rate limits | Requires refreshing the local dataset file once per year |

---

## Milestone 1: AlAdhan Prayer Times API Integration & Strict `.env` Validation (Done)

**Description:** Integrate the AlAdhan REST API (`calendarByCity` and `timingsByCity`) with strict Zod schemas for both `data[]` array and single-day payloads, plus zero-fallback `.env` validation that aborts bot startup with an explicit error log if any API parameter is missing.

### Checklist
- [x] Install `zod` (`package.json`) and add `test:aladhan` script.
- [x] Add required `ALADHAN_*` keys to `.env.example` and populate `.env` locally (no fallback defaults).
- [x] Implement `parseAladhanEnv()` in `src/config/env.js` and fail-fast startup guard in `src/index.js`.
- [x] Implement Zod response & `data[]` array schemas in `src/schemas/aladhan.schema.js`.
- [x] Implement `createAladhanProvider()` (`fetchCalendarByMonth`, `fetchTimingsByDate`, `extractHhmm`) in `src/providers/aladhan.provider.js`.
- [x] Add mocked CI unit tests (`tests/aladhan.provider.test.js`) and standalone live test script (`scripts/test-aladhan-live.js`).

### Libraries Affected
- `zod`, `dotenv`, native `fetch` & `AbortSignal.timeout`

### Manual Testing
- [x] Verified `node src/index.js` without `ALADHAN_*` keys logs `[Startup Config Error]` and exits with code `1`.
- [x] Verified mocked `tests/aladhan.provider.test.js` (`npm test`) and `npm run lint:ci` (`100%`).
- [x] Verified live `calendarByCity` and `timingsByCity` responses via `npm run test:aladhan`.

---

## Milestone 2: Versioned SQLite Storage & `/status` Health Check (Done)

**Description:** Set up versioned SQLite persistence, startup `.env`-to-database sync and crosschecking, graceful `SIGINT`/`SIGTERM` shutdown, and the `/status` health-check command.

### Checklist
- [x] Add `DATABASE_PATH` to `src/config/env.js` and `.env.example`.
- [x] Create `src/storage/database.js` (`WAL` mode + `PRAGMA foreign_keys = ON`).
- [x] Create `src/storage/migrations.js` (`schema_migrations`, `guild_settings`, `azan_members`, `prayer_times_cache`).
- [x] Create `src/storage/env-sync.js` (non-overwriting startup `.env`-to-DB sync & crosscheck).
- [x] Create `src/services/status.service.js` and update `src/commands/utility/status.js` (`EmbedBuilder`, `MessageFlags.Ephemeral`).
- [x] Register `SIGINT`/`SIGTERM` cleanup in `src/index.js`.

### Libraries Affected
- `node:sqlite` (built-in Node.js `v22.5+`; swap only `database.js` if targeting `better-sqlite3`)
- `discord.js` (`EmbedBuilder`, `InteractionContextType`, `MessageFlags.Ephemeral`)

### Manual Testing
- [ ] Run `npm run deploy` and `npm run dev`.
- [ ] Run `/status` in Discord -> confirm ping, uptime, and `Database: Connected`.
- [ ] Verify `data/azan-bot.db` is created and ignored by `git status`.

---

## Milestone 3: Prayer Cache Layer & `/list-azan-timings` (Done)

**Description:** Cache monthly AlAdhan timings (`28–31` days per GET request) in SQLite (`prayer_times_cache`) so daily operations make zero API requests, prefetching next month when `<= 3` days remain, and implement `/list-azan-timings`.

### Checklist
- [x] Create `src/storage/prayer-cache.repo.js` (`getByDate`, `save`, `saveMonth`, `countRemainingCachedDays`).
- [x] Create `src/services/prayer-times.service.js` (cache-first lookup + monthly cache-ahead via `fetchCalendarByMonth`).
- [x] Update `src/commands/prayer/list-azan-timings.js` to display `Subuh`, `Syuruk`, `Zohor`, `Asar`, `Maghrib`, `Isyak`, Gregorian & Hijri date.

### Libraries Affected
- `node:sqlite`, `discord.js` (`EmbedBuilder`)

### Manual Testing
- [ ] Run `/list-azan-timings` in Discord -> verify all 6 timings match Singapore MUIS (`method=11`).
- [ ] Run `/list-azan-timings` a second time -> verify it serves from SQLite cache.

---

## Milestone 4: Timezone-Aware Prayer Window Engine & `/current-prayer` (Done)

**Description:** Calculate the active prayer window (Start time, End time, Time left, and Next prayer) accurately using the configured timezone (`ALADHAN_TIMEZONE`).

### Checklist
- [x] Create `src/utils/time.js` (`Intl.DateTimeFormat`, `HH:mm` math, duration formatting, overnight `Isyak -> Subuh` handling).
- [x] Add `getCurrentPrayerWindow(now, timeZone)` to `src/services/prayer-times.service.js`.
- [x] Update `src/commands/prayer/current-prayer.js` with formatted embed output.

### Libraries Affected
- Native `Intl.DateTimeFormat`, `discord.js` (`EmbedBuilder`)

### Manual Testing
- [ ] Run `/current-prayer` in Discord -> verify Start Time, End Time, and Time Left.
- [ ] Verify boundary cases in unit tests (before `Subuh`, `Subuh -> Syuruk`, `Syuruk -> Zohor`, and after `Isyak`).

---

## Milestone 5: Multi-Guild Azan List (`/manage-member`) (Done)

**Description:** Add and remove Discord user IDs in a guild's Azan notification list via `/manage-member <add|remove> <user>`.

### Checklist
- [x] Create `src/storage/azan-members.repo.js` (`add`, `remove`, `listByGuild`, `has`).
- [x] Create `src/services/azan-list.service.js`.
- [x] Update `src/commands/settings/manage-member.js` with `PermissionFlagsBits.ManageGuild` and `InteractionContextType.Guild`.

### Libraries Affected
- `node:sqlite`, `discord.js` (`PermissionFlagsBits.ManageGuild`, `InteractionContextType.Guild`, `MessageFlags.Ephemeral`)

### Manual Testing
- [ ] Run `/manage-member action:Add user:@You` and confirm duplicate add handling.
- [ ] Run `/manage-member action:Remove user:@You`.
- [ ] Restart the bot and verify persistence in SQLite.

---

## Milestone 6: Guild Settings (`/mode`, `/manage-azan`, `/manage-reminder`) (Done)

**Description:** Configure playback audio mode (`short`, `long`, `chime`), enable/disable Azan notifications (`activate`/`deactivate`) + announcement channel, and configure pre-prayer reminders.

### Checklist
- [x] Create `src/storage/guild-settings.repo.js` (`getByGuildId`, `upsert`, `listActiveGuilds`).
- [x] Create `src/services/guild-settings.service.js`.
- [x] Update `src/commands/settings/mode.js`, `src/commands/settings/manage-azan.js`, and `src/commands/settings/manage-reminder.js` (calling `schedulerService.refreshGuildReminders(guildId)` when settings change).

### Libraries Affected
- `node:sqlite`, `discord.js` (`ChannelType.GuildText`, `ChannelType.GuildAnnouncement`, `PermissionFlagsBits.ManageGuild`)

### Manual Testing
- [ ] Run `/mode`, `/manage-azan`, and `/manage-reminder`.
- [ ] Restart the bot and verify all guild settings persist.

---

## Milestone 7: DAVE-Compliant Voice Service & `/test <vc-id>` (Done)

**Description:** Join Discord voice channels with mandatory **DAVE E2EE** support, stream audio clips across modes, auto-leave empty VCs, and wire `/test <vc-id>`.

### Checklist — Part A: DAVE Voice Service & `/test <vc-id>` (Done)
- [x] Install `@discordjs/voice`, `@snazzah/davey`, `@discordjs/opus`, `ffmpeg-static`, `libsodium-wrappers`.
- [x] Implement `playTestAudio()` and `resolveTestAudioResource()` in `src/services/voice.service.js` with DAVE E2EE & auto-disconnect.
- [x] Implement `/test <vc-id>` in `src/commands/dev/test.js` using `assets/audio/Thunder_Sound_effect.wav`.

### Checklist — Part B: Multi-Mode Audio Switching & Auto-Leave on Empty VC (Done)
- [x] Add multi-mode clip selection (`azan-long.mp3`, `azan-short.mp3`, `chime.mp3`) with PCM fallback for `/mode` (`resolveAzanAudioResource`, `playAzanAudio`).
- [x] Add `src/events/voiceStateUpdate.js` to auto-disconnect if all human listeners leave the VC (`leaveGuildVoice`).

### Libraries Affected
- `@discordjs/voice`, `@snazzah/davey`, `@discordjs/opus`, `ffmpeg-static`, `libsodium-wrappers`, `discord.js`

### Manual Testing
- [ ] Join a Voice Channel and run `/test vc-id:<vc-id>` -> verify bot joins, plays `Thunder_Sound_effect.wav`, and leaves on completion.
- [ ] Test with a non-admin account -> verify access is denied.

---

## Milestone 8: Automated "When Azan Hits" Scheduler & Dispatcher (Done)

**Description:** Implement the event-driven `croner` scheduling control flow (see [docs/control-flow.md](docs/control-flow.md)) and the core workflow from [AzanBot-Workflow.png](AzanBot-Workflow.png): monthly prefetch cron (`0 1 28 * *`), daily midnight cron (`0 0 * * *`) arming exact Azan & reminder jobs from SQLite, 7-day rolling cache pruning (`pruneOlderThan`), and VC-vs-announcement dispatch.

### Checklist
- [x] Install `croner` (`npm install croner`).
- [x] Create `src/services/azan-dispatcher.service.js` (Option A majority-vote multi-VC tie-breaker, split-VC notice, and announcement channel fallback).
- [x] Create `src/services/scheduler.service.js` (`croner` monthly prefetch, midnight daily job arming in `ALADHAN_TIMEZONE`, 7-day cache retention, and `refreshGuildReminders(guildId)`).
- [x] Start scheduler in `src/events/clientReady.js` and stop all cron jobs & voice connections cleanly on shutdown in `src/index.js`.

### Libraries Affected
- `croner`
- `discord.js` (`Events.ClientReady`, `ChannelType.GuildVoice`, `ChannelType.GuildStageVoice`, `EmbedBuilder`), `@discordjs/voice`

### Manual Testing
- [ ] **VC Branch (`If Have Users`):** Enrolled user in VC -> bot joins VC and plays configured `/mode` audio.
- [ ] **Announcement Branch (`If No Users`):** No enrolled user in VC -> bot posts Azan embed in text channel without joining VC.
- [ ] **Reminder & Deactivated Tests:** Verify `/manage-reminder` lead time and `/manage-azan deactivate`.

---

## Milestone 9: Shahada Guide (`/shahada`)

**Description:** Deliver a clear, well-structured step-by-step guide for taking the Shahada.

### Checklist
- [ ] Create `src/services/shahada.service.js` (structured steps: Intention, Arabic script, Transliteration, Translation, Next steps).
- [ ] Update `src/commands/utility/shahada.js` with formatted `EmbedBuilder` response.

### Libraries Affected
- `discord.js` (`EmbedBuilder`)

### Manual Testing
- [ ] Run `/shahada` in Discord and verify Arabic text and formatting on desktop and mobile.
