# Bot Control Flow & Scheduling

[← Back to README](../README.md)

## Selected Scheduling Architecture (`croner`)

Azan-Bot uses **`croner`** (zero-dependency, native ESM, built-in IANA timezone support) with a **Cache-Ahead + Event-Driven Cron** architecture rather than a 15-second poll loop or `node-cron`:

- **Zero idle polling**: Unlike `node-cron` (1s internal loop) or a 15s tick loop, `croner` sleeps until exact scheduled timestamps via `setTimeout`.
- **Exact `:00` precision**: Azan triggers at the exact second prayer time begins in `ALADHAN_TIMEZONE` (`Asia/Singapore`).
- **1 GET request per month**: `fetchCalendarByMonth` caches all `28–31` days in SQLite, so normal daily operations and scheduling make **zero** API calls.

---

## 1. Startup & Monthly Cache-Ahead Lifecycle

```text
Bot Start (src/index.js)
  ├── 1. parseAladhanEnv(process.env)  ──(missing/invalid)──▶ Log error & exit(1)
  ├── 2. Open SQLite (WAL mode) & run migrations
  ├── 3. Ensure current month (and next month if <= 3 days remain) is cached via fetchCalendarByMonth
  └── 4. On Events.ClientReady:
           ├── Start Monthly Prefetch Cron ("0 1 28 * *" in ALADHAN_TIMEZONE)
           ├── Start Daily Midnight Cron ("0 0 * * *" in ALADHAN_TIMEZONE)
           └── Arm today's 5 Azan jobs + active guild reminder jobs from SQLite
```

---

## 2. Daily Scheduling & Live Settings Sync

- **Daily Midnight Cron (`0 0 * * *`)**: Clears finished jobs from the previous day, reads today's timings from SQLite (`0` network calls), and schedules:
  - **5 Azan Jobs** (`Subuh`, `Zohor`, `Asar`, `Maghrib`, `Isyak`) — `Syuruk` is displayed in `/list-azan-timings` and used as the end boundary of `Subuh`, but does **not** trigger an Azan call.
  - **Per-Guild Reminder Jobs**: Scheduled at `prayerTime - reminderMinutesBefore` for guilds with `azanEnabled = 1` and `reminderEnabled = 1`.
- **Live Command Sync**: When `/manage-reminder` or `/manage-azan` updates a guild's settings, the command calls `schedulerService.refreshGuildReminders(guildId)` to re-arm only that guild's reminder jobs immediately.
- **`.env` vs. Database Mismatch Guard**: On every slash command in `src/events/interactionCreate.js`, if live `.env` values differ from `guild_settings` (`envCrosscheck.status === 'mismatch'`), **every command except `/test` and `/status` is blocked** with an ephemeral mismatch error and suggested fix (`npm run db:override` or revert `.env`). `/status` displays the same mismatch error and suggested fix in `databaseStatus`.

---

## 3. "When Azan Hits" Dispatch Flow

Based on [AzanBot-Workflow.png](../AzanBot-Workflow.png):

```mermaid
flowchart TD
    Trigger["Exact Azan Cron Job Fires (Subuh/Zohor/Asar/Maghrib/Isyak)"]
    Active{"Guild azanEnabled?"}
    List["Query azan_members for guild"]
    ScanVCs["Scan all guild Voice Channels for enrolled users"]
    Branch{"Enrolled users in VC?"}
    JoinVC["Join VC with most enrolled users (DAVE E2EE) & play /mode audio"]
    Announce["Send Azan announcement embed to configured text channel"]
    Skip["Skip guild"]

    Trigger --> Active
    Active -- No --> Skip
    Active -- Yes --> List --> ScanVCs --> Branch
    Branch -- "If Have Users" --> JoinVC
    Branch -- "If No Users" --> Announce
```

- **Fallback safety**: If joining a VC fails or errors, the dispatcher falls back to sending the text announcement so the prayer alert is never silently lost.
- **Voice cleanup**: The bot disconnects automatically on `AudioPlayerStatus.Idle` or via `Events.VoiceStateUpdate` if all human listeners leave the VC.

---

## 4. Graceful Shutdown (`SIGINT` / `SIGTERM`)

1. Stop all active `croner` jobs (`monthlyJob`, `midnightJob`, and armed daily/reminder jobs).
2. Destroy any active `@discordjs/voice` connections.
3. Destroy the `discord.js` client and close SQLite cleanly.
