# Azan Bot 1.0 — Future-Proof Implementation Milestones (No MCP)

Reference: [AzanBot-Workflow.png](AzanBot-Workflow.png)

This roadmap defines the implementation order for **Azan Bot 1.0** (excluding MCP), designed for **long-term maintainability**, **zero provider lock-in**, **multi-guild scalability**, and **clean separation** so an MCP server (`src/mcp/`) can be layered on in v2.0 without refactoring core logic.

---

## Future-Proofing Architecture Principles

Follow these rules across every milestone so v1.0 remains resilient and v2.0 (MCP / multi-region) requires minimal changes:

1. **Transport vs. Domain Separation**: Keep `src/commands/` and `src/events/` as thin Discord adapters. Put all business logic in `src/services/` accepting plain objects (e.g. `{ guildId, userId }`) and returning plain data—never pass `discord.js` `Interaction` objects into `src/services/`.
2. **Provider-Agnostic Prayer Contract**: Isolate your chosen prayer dataset/API behind a single interface in `src/providers/` (`fetchByDate(dateKey) -> { date, hijriDate?, source, times: { subuh, syuruk, zohor, asar, maghrib, isyak } }`). Swapping APIs or moving to a local JSON/CSV dataset later touches only `src/providers/`.
3. **Multi-Guild & Multi-Region Ready Data Model**: Key every setting and member record by `guild_id`, and include a `timezone` column (default `Asia/Singapore`) and `region`/`method` fields in `guild_settings` so expanding beyond Singapore later requires no destructive migration.
4. **Versioned Database Migrations**: Track applied SQLite schema versions in a `schema_migrations` table so future columns/tables upgrade safely without losing guild data.
5. **Runtime Boundary Validation & Resilience**: Validate `.env` on startup, validate external API payloads before caching, handle Discord voice reconnects/DAVE E2EE cleanly, and clean up connections on `SIGINT`/`SIGTERM`.

---

## Prayer Timings Datasets & APIs (Options for Singapore)

No prayer API is wired into the codebase yet so you can choose your preferred source. Every option below fits behind the same `src/providers/` interface:

| Source | Type | Key Endpoints / Access | Pros | Cons / Notes |
| :--- | :--- | :--- | :--- | :--- |
| **1. `data.gov.sg` (Official MUIS)** | Government Open Data REST API / CSV | `https://data.gov.sg/api/action/datastore_search?resource_id=<id>` (or annual dataset download) | Official Singapore MUIS timetable; high uptime; bulk archival access | Resource IDs can rotate by year unless using consolidated dataset; tabular field normalization needed (`Subuh`..`Isyak`) |
| **2. `api.prayertimes.sg`** | Dedicated Singapore JSON REST API | `/api/v1/prayer-times/today`, `/api/v1/prayer-times?date=YYYY-MM-DD`, `/month/:y/:m`, `/year/:y`, `/health.json` | Clean 24h JSON + Hijri date synced to MUIS; includes `/health.json` | Third-party community wrapper; Singapore-only |
| **3. AlAdhan API (`method=11`)** | Global Islamic Prayer Times REST API | `https://api.aladhan.com/v1/timingsByCity?city=Singapore&country=Singapore&method=11` | Built-in MUIS method (`11`); works for any date; supports global cities if expanding beyond Singapore | Computed astronomical times may differ by ±1 min from published MUIS table on edge days; strips ` (+08)` suffix |
| **4. Local Static Dataset (`data/`)** | Offline JSON / CSV exported from MUIS / `data.gov.sg` | Read directly from `data/muis-timings.json` | Zero network latency, zero API downtime, zero rate limits | Requires refreshing the local dataset file once per year |

### Recommended Provider Interface (`src/providers/`)
Regardless of which dataset/API you select, normalize its output to this contract before passing to `src/services/`:

```js
// Normalized shape returned by any provider in src/providers/
{
  date: '2026-11-26',        // YYYY-MM-DD
  hijriDate: '...',          // optional string
  source: 'custom-provider', // label shown in /status and embed footer
  times: {
    subuh: '05:30',          // 24-hour HH:mm
    syuruk: '06:51',
    zohor: '12:53',
    asar: '16:16',
    maghrib: '18:54',
    isyak: '20:07',
  },
}
```

---

## Milestone 1: Config Validation, Versioned SQLite Storage & `/status`

**Description:** Establish fail-fast environment configuration, versioned SQLite persistence, graceful shutdown, and the `/status` health-check command.

- **Future-Proofing:** Uses a `schema_migrations` table for non-destructive schema upgrades, attaches services cleanly via a single dependency container, and registers `SIGINT`/`SIGTERM` handlers for safe shutdown.
- **What to Change:**
  - `src/index.js` — Validate env on boot, initialize SQLite & service container, attach services to `client`, and handle `SIGINT`/`SIGTERM`.
  - `src/commands/utility/status.js` — Replace `TODO` stub with health-check embed (`bot ping`, `uptime`, `DB status`, `provider status`).
  - `.env.example` — Add `DATABASE_PATH=./data/azan-bot.db`, `TIMEZONE=Asia/Singapore`, and `BOT_OWNER_ID=`.
- **Specifics of What Will Be Added:**
  - `src/config/env.js` — Validates `DISCORD_TOKEN`, `CLIENT_ID`, and optional `GUILD_ID` / `BOT_OWNER_ID`.
  - `src/storage/database.js` — Opens SQLite (`WAL` mode + `PRAGMA foreign_keys = ON`) inside `data/` (gitignored).
  - `src/storage/migrations.js` — Versioned migrations creating `schema_migrations`, `guild_settings` (with `timezone` column), `azan_members`, and `prayer_times_cache`.
  - `src/services/status.service.js` — Pure health snapshot builder.
- **Libraries Affected:**
  - `node:sqlite` (built-in Node.js `v22.5+`; swap only `database.js` if targeting `better-sqlite3`)
  - `discord.js` (`EmbedBuilder`, `InteractionContextType`, `MessageFlags.Ephemeral`)
  - `dotenv`
  - Optional: `zod` (recommended for strict env & future MCP schema validation)
- **Manual Testing:**
  1. Remove `DISCORD_TOKEN` temporarily and run `npm start` -> verify fail-fast error without leaking secrets.
  2. Restore `.env`, run `npm run deploy` and `npm run dev`.
  3. Run `/status` in Discord -> confirm ping, uptime, and `Database: Connected` show cleanly.
  4. Verify `data/azan-bot.db` is created and ignored by `git status`.

---

## Milestone 2: Provider-Agnostic Prayer Data Layer & `/list-azan-timings`

**Description:** Integrate your chosen Singapore prayer dataset/API behind a swappable provider adapter, cache daily timings in SQLite, and implement `/list-azan-timings`.

- **Future-Proofing:** Caches daily timetables in SQLite (`prayer_times_cache`) so repeated commands never spam external APIs and the bot stays operational during brief API outages. Supports an ordered array of providers (`[primaryProvider, fallbackProvider]`) if you ever add a backup source.
- **What to Change:**
  - `src/commands/prayer/list-azan-timings.js` — Replace `TODO` stub with daily timetable embed (`Subuh`, `Syuruk`, `Zohor`, `Asar`, `Maghrib`, `Isyak`).
  - `src/index.js` — Instantiate chosen provider(s) and `prayerTimesService`.
- **Specifics of What Will Be Added:**
  - `src/providers/<your-chosen-provider>.js` — Implements `fetchByDate(dateKey)` returning normalized `HH:mm` timings.
  - `src/storage/prayer-cache.repo.js` — `getByDate(dateKey)` and `save(timings)` prepared statements.
  - `src/services/prayer-times.service.js` — Cache-first lookup + provider fallback orchestration.
- **Libraries Affected:**
  - Native `fetch` (Node.js with `AbortSignal.timeout`) — or `node:fs` if using a local static dataset
  - `node:sqlite`
  - `discord.js` (`EmbedBuilder`)
  - Optional: `zod` (to validate API response payload before caching)
- **Manual Testing:**
  1. Run `/list-azan-timings` in Discord -> verify all 6 timings match your chosen Singapore dataset for today.
  2. Run `/list-azan-timings` a second time -> verify it returns immediately from `prayer_times_cache` without an outbound HTTP request.
  3. Temporarily break the network/URL -> verify cached days still succeed and uncached errors return a graceful message.

---

## Milestone 3: Timezone-Aware Prayer Window Engine & `/current-prayer`

**Description:** Calculate the active prayer window (Start time, End time, Time left, and Next prayer) accurately in `Asia/Singapore` (or per-guild timezone).

- **Future-Proofing:** Uses `Intl.DateTimeFormat` with explicit IANA timezone (`Asia/Singapore`) rather than host OS local clock—preventing bugs when deploying to UTC cloud servers (Docker, Railway, Fly.io, AWS).
- **What to Change:**
  - `src/commands/prayer/current-prayer.js` — Replace `TODO` stub with current prayer embed (Start time, End time, Time left, Next prayer).
  - `src/services/prayer-times.service.js` — Add `getCurrentPrayerWindow(now, timeZone)`.
- **Specifics of What Will Be Added:**
  - `src/utils/time.js` — Pure timezone conversion (`getZonedDateParts`), `HH:mm` parsing, duration formatting (`1h 20m`), and midnight boundary handling (`Isyak -> next day's Subuh`).
- **Libraries Affected:**
  - Native `Intl.DateTimeFormat` (zero external date library needed)
  - `discord.js` (`EmbedBuilder`)
- **Manual Testing:**
  1. Run `/current-prayer` in Discord -> verify Start Time, End Time, and Time Left match Singapore time.
  2. Test boundary behavior (via unit test or simulated `Date`): before `Subuh`, `Subuh -> Syuruk`, `Syuruk -> Zohor` (sunrise gap), and `Isyak -> tomorrow's Subuh`.

---

## Milestone 4: Multi-Guild Azan List (`/manage-member`)

**Description:** Add and remove Discord user IDs in a guild's Azan notification list via `/manage-member <add|remove> <user>`.

- **Future-Proofing:** Scoped strictly by `(guild_id, user_id)` composite key so multiple servers stay isolated. Uses `.addUserOption` (which supports `@mention` and raw `<user-id>` paste) without needing the privileged `GuildMembers` intent.
- **What to Change:**
  - `src/commands/settings/manage-member.js` — Replace `TODO` stub; enforce `.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)` and `.setContexts(InteractionContextType.Guild)`.
- **Specifics of What Will Be Added:**
  - `src/storage/azan-members.repo.js` — `add(guildId, userId, addedBy)`, `remove(guildId, userId)`, `listByGuild(guildId)`, `has(guildId, userId)`.
  - `src/services/azan-list.service.js` — Validates Snowflake IDs and handles idempotent add/remove operations.
- **Libraries Affected:**
  - `node:sqlite`
  - `discord.js` (`PermissionFlagsBits.ManageGuild`, `InteractionContextType.Guild`, `MessageFlags.Ephemeral`)
- **Manual Testing:**
  1. Run `/manage-member action:Add user:@You` -> verify confirmation and total count.
  2. Repeat add on the same user -> verify no duplicate error and accurate response.
  3. Run `/manage-member action:Remove user:@You` -> verify removal.
  4. Restart the bot and re-check -> verify persistence in SQLite.

---

## Milestone 5: Guild Settings (`/mode`, `/manage-azan`, `/manage-reminder`)

**Description:** Configure playback audio mode (`short`, `long`, `chime`), enable/disable Azan notifications (`activate`/`deactivate`) + announcement channel, and configure pre-prayer reminders.

- **Future-Proofing:** Stores guild preferences in one normalized `guild_settings` table with safe defaults (`azan_enabled = 1`, `audio_mode = 'long'`, `timezone = 'Asia/Singapore'`) so new guilds work immediately without manual setup commands.
- **What to Change:**
  - `src/commands/settings/mode.js` — Persist `audioMode` (`long` | `short` | `chime`).
  - `src/commands/settings/manage-azan.js` — Persist `azanEnabled` and optional `channel` option (`ChannelType.GuildText`, `ChannelType.GuildAnnouncement`).
  - `src/commands/settings/manage-reminder.js` — Add `enabled` (boolean), optional `minutes_before` (integer 1–60), and optional `channel` options; display current prayer remaining time.
- **Specifics of What Will Be Added:**
  - `src/storage/guild-settings.repo.js` — `getByGuildId()`, `upsert()`, `listActiveGuilds()`.
  - `src/services/guild-settings.service.js` — Pure guild configuration service.
- **Libraries Affected:**
  - `node:sqlite`
  - `discord.js` (`ChannelType.GuildText`, `ChannelType.GuildAnnouncement`, `PermissionFlagsBits.ManageGuild`)
- **Manual Testing:**
  1. Run `/mode type:Chime` -> confirm mode updates.
  2. Run `/manage-azan action:Activate` with a text channel -> confirm channel saved.
  3. Run `/manage-reminder` -> confirm reminder toggle, lead minutes, and remaining prayer time output.
  4. Restart the bot -> verify all settings persist.

---

## Milestone 6: DAVE-Compliant Voice Service & `/test <vc-id>`

**Description:** Join Discord voice channels with mandatory **DAVE E2EE** support, stream local audio clips (`azan-long.mp3`, `azan-short.mp3`, `chime.mp3`), and wire the `/test <vc-id>` developer command.

- **Future-Proofing:** Implements full `@discordjs/voice` connection lifecycle (`entersState(Ready)`, reconnect handling on `VoiceConnectionStatus.Disconnected`, auto-disconnect on `AudioPlayerStatus.Idle`, and leaving early via `Events.VoiceStateUpdate` if all humans leave the VC). Keeps audio filenames configurable by `/mode`.
- **What to Change:**
  - `package.json` — Install voice, Opus, FFmpeg, and DAVE encryption packages.
  - `src/commands/dev/test.js` — Replace `TODO` stub; restrict to `BOT_OWNER_ID` or `PermissionFlagsBits.Administrator`, accept `vc-id` (or optional `vc` channel picker), and trigger voice playback.
- **Specifics of What Will Be Added:**
  - `src/services/voice.service.js` — Voice connection pool per guild, audio file existence validation, `createAudioPlayer` / `createAudioResource`, `stopAll()` on shutdown.
  - `src/events/voiceStateUpdate.js` — Listens to `Events.VoiceStateUpdate` to auto-disconnect if the VC becomes empty.
  - Local clips in `assets/audio/` (`azan-long.mp3`, `azan-short.mp3`, `chime.mp3` — gitignored).
- **Libraries Affected:**
  - `@discordjs/voice` (`>=0.19.0`)
  - `@snazzah/davey` (mandatory for Discord DAVE E2EE; prevents close code `4017`)
  - `@discordjs/opus` (native encoder; fallback `opusscript` if prebuilds unavailable)
  - `ffmpeg-static`
  - `libsodium-wrappers`
  - `discord.js` (`Events.VoiceStateUpdate`, `PermissionFlagsBits.Administrator`)
- **Manual Testing:**
  1. Join a Voice Channel and copy its ID.
  2. Run `/test vc-id:<vc-id>` as admin/owner -> confirm bot joins, stays connected (no `4017` disconnect), plays audio, and leaves cleanly on completion.
  3. Test with a non-admin account -> confirm access is denied.
  4. Leave the VC mid-playback -> confirm bot disconnects cleanly when no human listeners remain.

---

## Milestone 7: Automated "When Azan Hits" Scheduler & Dispatcher

**Description:** Implement the automated workflow from [AzanBot-Workflow.png](AzanBot-Workflow.png): when Azan hits, check enrolled users in the Azan list -> scan all VCs for enrolled users -> join VC & play Azan (`If Have Users`) or send a text announcement (`If No Users`), plus upcoming prayer reminders.

- **Future-Proofing:** Uses a deduplication key set (`YYYY-MM-DD:azan:guildId:prayer`) so clock drift or polling intervals never trigger a prayer twice, avoids polling overlap with a lock flag, and abstracts guild VC/channel access behind a lightweight adapter so the dispatcher can be unit-tested without a live Discord socket.
- **What to Change:**
  - `src/events/clientReady.js` — Pre-warm today's prayer timings and start the scheduler on `Events.ClientReady`.
  - `src/index.js` — Stop scheduler cleanly on `SIGINT`/`SIGTERM`.
- **Specifics of What Will Be Added:**
  - `src/services/azan-dispatcher.service.js` — Decision logic:
    - If enrolled users are found across multiple VCs, joins the VC with the **highest count of enrolled users** (with fallback to text announcement if VC join fails).
    - If no enrolled users are in VC, sends announcement embed to `announcementChannelId` (falling back to `guild.systemChannelId`).
  - `src/services/scheduler.service.js` — 15-second tick loop evaluating each guild's timezone, active prayer times, and pre-prayer reminder offset.
- **Libraries Affected:**
  - `discord.js` (`Events.ClientReady`, `ChannelType.GuildVoice`, `ChannelType.GuildStageVoice`, `EmbedBuilder`)
  - `@discordjs/voice`
- **Manual Testing:**
  1. **VC Branch (`If Have Users`):** Add yourself via `/manage-member`, join a VC, set a test prayer time 1–2 minutes ahead -> confirm bot joins your VC and plays the configured `/mode` audio.
  2. **Announcement Branch (`If No Users`):** Leave all VCs (or have only unenrolled users in VC) -> confirm bot posts the Azan embed in the announcement text channel without joining VC.
  3. **Reminder Test:** Enable `/manage-reminder` -> confirm pre-prayer reminder fires once at `prayerTime - minutesBefore`.
  4. **Deactivated Test:** Run `/manage-azan action:Deactivate` -> confirm nothing fires when Azan hits.

---

## Milestone 8: Shahada Guide (`/shahada`)

**Description:** Deliver a clear, well-structured step-by-step guide for taking the Shahada.

- **Future-Proofing:** Store guide content in `src/services/shahada.service.js` as structured JSON data so both Discord embeds and future MCP tools (`get_shahada_guide`) can return the same content.
- **What to Change:**
  - `src/commands/utility/shahada.js` — Replace `TODO` stub with formatted `EmbedBuilder` response.
- **Specifics of What Will Be Added:**
  - `src/services/shahada.service.js` — Returns structured steps (Intention, Arabic script, Transliteration, English translation, Next steps).
- **Libraries Affected:**
  - `discord.js` (`EmbedBuilder`)
- **Manual Testing:**
  1. Run `/shahada` in Discord.
  2. Verify Arabic text, transliteration, spacing, and readability on both desktop and mobile Discord clients.
