import { Cron } from 'croner';
import {
  assertValidTimeZone,
  getNextMonth,
  getZonedDateParts,
  parseHhmmToMinutes,
  shiftIsoDate,
} from '../utils/time.js';

const AZAN_PRAYERS = [
  { key: 'subuh', label: 'Subuh' },
  { key: 'zohor', label: 'Zohor' },
  { key: 'asar', label: 'Asar' },
  { key: 'maghrib', label: 'Maghrib' },
  { key: 'isyak', label: 'Isyak' },
];

const DEFAULT_RETENTION_DAYS = 7;

function assertSchedulerDeps(deps) {
  if (
    !deps?.prayerTimesService ||
    typeof deps.prayerTimesService.getTodayTimings !== 'function' ||
    typeof deps.prayerTimesService.ensureMonthCached !== 'function'
  ) {
    throw new Error('[Scheduler Error] Valid prayerTimesService is required.');
  }

  if (!deps?.prayerCacheRepo || typeof deps.prayerCacheRepo.pruneOlderThan !== 'function') {
    throw new Error('[Scheduler Error] Valid prayerCacheRepo with pruneOlderThan is required.');
  }

  if (
    !deps?.guildSettingsService ||
    typeof deps.guildSettingsService.listActiveGuilds !== 'function' ||
    typeof deps.guildSettingsService.getSettings !== 'function'
  ) {
    throw new Error('[Scheduler Error] Valid guildSettingsService is required.');
  }

  if (
    !deps?.azanDispatcherService ||
    typeof deps.azanDispatcherService.dispatchPrayer !== 'function' ||
    typeof deps.azanDispatcherService.dispatchReminder !== 'function'
  ) {
    throw new Error('[Scheduler Error] Valid azanDispatcherService is required.');
  }
}

function stopCronHandle(handle) {
  if (handle && typeof handle.stop === 'function') {
    try {
      handle.stop();
    } catch {
      // ignore errors while stopping cron handles
    }
  }
}

function safeNextRunIso(handle) {
  if (!handle || typeof handle.nextRun !== 'function') {
    return null;
  }
  try {
    const next = handle.nextRun();
    if (next instanceof Date && !Number.isNaN(next.getTime())) {
      return next.toISOString();
    }
    return next ? String(next) : null;
  } catch {
    return null;
  }
}

function formatMinutesAsHhmm(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Creates the event-driven `croner` scheduler service.
 * Schedules only the 5 Azan prayers (excluding Syuruk), plus active guild reminders,
 * daily midnight re-arming (`0 0 * * *`), monthly prefetch (`0 1 28 * *`), and 7-day rolling cache pruning.
 */
export function createSchedulerService(options) {
  assertSchedulerDeps(options);

  const {
    prayerTimesService,
    prayerCacheRepo,
    guildSettingsService,
    azanDispatcherService,
    CronClass = Cron,
    nowProvider = () => new Date(),
    retentionDays = DEFAULT_RETENTION_DAYS,
  } = options;

  const validTimeZone = assertValidTimeZone(options.timeZone);

  if (typeof CronClass !== 'function') {
    throw new Error('[Scheduler Error] CronClass must be a constructor function.');
  }
  if (typeof nowProvider !== 'function') {
    throw new Error('[Scheduler Error] nowProvider must be a function.');
  }
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error('[Scheduler Error] retentionDays must be a positive integer.');
  }

  let started = false;
  let lifecycleEpoch = 0;
  let armGeneration = 0;
  let monthlyJob = null;
  let midnightJob = null;
  let cachedToday = null;

  /** @type {Map<string, number>} */
  const guildRefreshGeneration = new Map();

  /** @type {Map<string, { key: string, prayerName: string, prayerTime: string, pattern: string, job: any }>} */
  const dailyAzanJobs = new Map();

  /** @type {Map<string, { key: string, guildId: string, prayerName: string, prayerTime: string, reminderTime: string, minutesBefore: number, pattern: string, job: any }>} */
  const reminderJobs = new Map();

  function pruneOldCache(now = nowProvider()) {
    const zoned = getZonedDateParts(now, validTimeZone);
    const cutoffDate = shiftIsoDate(zoned.dateStr, -retentionDays);
    return prayerCacheRepo.pruneOlderThan(cutoffDate);
  }

  function clearDailyAzanJobs() {
    for (const entry of dailyAzanJobs.values()) {
      stopCronHandle(entry.job);
    }
    dailyAzanJobs.clear();
  }

  function clearAllReminderJobs() {
    for (const entry of reminderJobs.values()) {
      stopCronHandle(entry.job);
    }
    reminderJobs.clear();
  }

  function clearGuildReminderJobs(guildId) {
    for (const [key, entry] of reminderJobs.entries()) {
      if (entry.guildId === guildId) {
        stopCronHandle(entry.job);
        reminderJobs.delete(key);
      }
    }
  }

  function armGuildRemindersForDay(settings, todayRecord, zoned, expectedEpoch = lifecycleEpoch) {
    if (
      expectedEpoch !== lifecycleEpoch ||
      !settings?.azanEnabled ||
      !settings?.reminderEnabled ||
      !Number.isInteger(settings.reminderMinutesBefore) ||
      settings.reminderMinutesBefore < 1
    ) {
      return 0;
    }

    const minutesBefore = settings.reminderMinutesBefore;
    const nowSeconds = zoned.hour * 3600 + zoned.minute * 60 + zoned.second;
    let armedCount = 0;

    for (const prayer of AZAN_PRAYERS) {
      const prayerTime = todayRecord.times?.[prayer.key];
      if (!prayerTime) {
        continue;
      }

      const prayerMinutes = parseHhmmToMinutes(prayerTime);
      const reminderMinutes = prayerMinutes - minutesBefore;
      if (reminderMinutes < 0 || reminderMinutes * 60 <= nowSeconds) {
        continue;
      }

      const remHour = Math.floor(reminderMinutes / 60);
      const remMinute = reminderMinutes % 60;
      const reminderTime = formatMinutesAsHhmm(reminderMinutes);
      const pattern = `0 ${remMinute} ${remHour} ${zoned.day} ${zoned.month} *`;
      const jobKey = `${settings.guildId}:${todayRecord.date}:${prayer.key}`;
      const fireEpoch = expectedEpoch;

      const job = new CronClass(
        pattern,
        { timezone: validTimeZone, maxRuns: 1 },
        async () => {
          if (fireEpoch !== lifecycleEpoch) {
            return;
          }
          try {
            await azanDispatcherService.dispatchReminder({
              guildId: settings.guildId,
              prayerName: prayer.label,
              prayerTime,
              minutesBefore,
            });
          } catch (error) {
            console.error(
              `[Scheduler] Failed to dispatch ${prayer.label} reminder for guild ${settings.guildId}:`,
              error,
            );
          }
        },
      );

      reminderJobs.set(jobKey, {
        key: jobKey,
        guildId: settings.guildId,
        prayerName: prayer.label,
        prayerTime,
        reminderTime,
        minutesBefore,
        pattern,
        job,
      });
      armedCount += 1;
    }

    return armedCount;
  }

  async function armTodayJobs(
    now = nowProvider(),
    expectedEpoch = lifecycleEpoch,
    requireStarted = false,
  ) {
    if (expectedEpoch !== lifecycleEpoch || (requireStarted && !started)) {
      return {
        date: null,
        azanJobsCount: 0,
        reminderJobsCount: 0,
      };
    }

    const generation = ++armGeneration;
    clearDailyAzanJobs();
    clearAllReminderJobs();

    const zoned = getZonedDateParts(now, validTimeZone);

    try {
      pruneOldCache(now);
    } catch (error) {
      console.warn(
        '[Scheduler] Non-fatal cache pruning warning:',
        error instanceof Error ? error.message : String(error),
      );
    }

    const todayRecord = await prayerTimesService.getTodayTimings(now);

    if (
      expectedEpoch !== lifecycleEpoch ||
      generation !== armGeneration ||
      (requireStarted && !started)
    ) {
      return {
        date: null,
        azanJobsCount: 0,
        reminderJobsCount: 0,
      };
    }

    clearDailyAzanJobs();
    clearAllReminderJobs();
    cachedToday = todayRecord;

    const nowSeconds = zoned.hour * 3600 + zoned.minute * 60 + zoned.second;

    for (const prayer of AZAN_PRAYERS) {
      const prayerTime = todayRecord.times?.[prayer.key];
      if (!prayerTime) {
        continue;
      }

      const prayerMinutes = parseHhmmToMinutes(prayerTime);
      if (prayerMinutes * 60 <= nowSeconds) {
        continue;
      }

      const hour = Math.floor(prayerMinutes / 60);
      const minute = prayerMinutes % 60;
      const pattern = `0 ${minute} ${hour} ${zoned.day} ${zoned.month} *`;
      const jobKey = `${todayRecord.date}:${prayer.key}`;
      const fireEpoch = expectedEpoch;

      const job = new CronClass(
        pattern,
        { timezone: validTimeZone, maxRuns: 1 },
        async () => {
          if (fireEpoch !== lifecycleEpoch) {
            return;
          }

          let activeGuilds;
          try {
            activeGuilds = guildSettingsService.listActiveGuilds() ?? [];
          } catch (error) {
            console.error('[Scheduler] Failed to read active guilds on Azan trigger:', error);
            return;
          }

          for (const guild of activeGuilds) {
            if (fireEpoch !== lifecycleEpoch) {
              return;
            }
            try {
              await azanDispatcherService.dispatchPrayer({
                guildId: guild.guildId,
                prayerName: prayer.label,
                prayerTime,
                hijriDate: todayRecord.hijriDate ?? null,
              });
            } catch (error) {
              console.error(
                `[Scheduler] Failed to dispatch ${prayer.label} Azan for guild ${guild.guildId}:`,
                error,
              );
            }
          }
        },
      );

      dailyAzanJobs.set(jobKey, {
        key: jobKey,
        prayerName: prayer.label,
        prayerTime,
        pattern,
        job,
      });
    }

    let reminderJobsCount = 0;
    const activeGuilds = guildSettingsService.listActiveGuilds() ?? [];
    for (const settings of activeGuilds) {
      reminderJobsCount += armGuildRemindersForDay(settings, todayRecord, zoned, expectedEpoch);
    }

    return {
      date: todayRecord.date,
      azanJobsCount: dailyAzanJobs.size,
      reminderJobsCount,
    };
  }

  async function refreshGuildReminders(guildId, now = nowProvider()) {
    const epoch = lifecycleEpoch;
    const refreshGen = (guildRefreshGeneration.get(guildId) ?? 0) + 1;
    guildRefreshGeneration.set(guildId, refreshGen);

    clearGuildReminderJobs(guildId);

    if (!started || epoch !== lifecycleEpoch) {
      return { guildId, armedCount: 0 };
    }

    const settings = guildSettingsService.getSettings(guildId);
    if (
      !settings?.azanEnabled ||
      !settings?.reminderEnabled ||
      !Number.isInteger(settings.reminderMinutesBefore) ||
      settings.reminderMinutesBefore < 1
    ) {
      return { guildId, armedCount: 0 };
    }

    const zoned = getZonedDateParts(now, validTimeZone);
    let todayRecord;
    if (cachedToday && cachedToday.date === zoned.dateStr) {
      todayRecord = cachedToday;
    } else {
      const fetched = await prayerTimesService.getTodayTimings(now);
      if (
        !started ||
        epoch !== lifecycleEpoch ||
        guildRefreshGeneration.get(guildId) !== refreshGen
      ) {
        return { guildId, armedCount: 0 };
      }
      cachedToday = fetched;
      todayRecord = fetched;
    }

    clearGuildReminderJobs(guildId);
    const armedCount = armGuildRemindersForDay(settings, todayRecord, zoned, epoch);
    return { guildId, armedCount };
  }

  function getArmedJobs() {
    return {
      started,
      timeZone: validTimeZone,
      monthlyPrefetchActive: Boolean(monthlyJob),
      midnightCronActive: Boolean(midnightJob),
      azanJobs: Array.from(dailyAzanJobs.values()).map(
        ({ key, prayerName, prayerTime, pattern, job }) => ({
          key,
          prayerName,
          prayerTime,
          pattern,
          nextRun: safeNextRunIso(job),
        }),
      ),
      reminderJobs: Array.from(reminderJobs.values()).map(
        ({ key, guildId, prayerName, prayerTime, reminderTime, minutesBefore, pattern, job }) => ({
          key,
          guildId,
          prayerName,
          prayerTime,
          reminderTime,
          minutesBefore,
          pattern,
          nextRun: safeNextRunIso(job),
        }),
      ),
    };
  }

  async function start() {
    if (started) {
      return getArmedJobs();
    }

    const epoch = lifecycleEpoch;

    monthlyJob = new CronClass('0 1 28 * *', { timezone: validTimeZone }, async () => {
      const cbEpoch = lifecycleEpoch;
      if (!started || cbEpoch !== epoch) {
        return;
      }

      try {
        const now = nowProvider();
        const zoned = getZonedDateParts(now, validTimeZone);
        const next = getNextMonth(zoned.year, zoned.month);
        await prayerTimesService.ensureMonthCached(next.year, next.month);
      } catch (error) {
        console.warn(
          '[Scheduler] Non-fatal monthly prefetch error:',
          error instanceof Error ? error.message : String(error),
        );
      }

      if (!started || cbEpoch !== lifecycleEpoch) {
        return;
      }

      try {
        pruneOldCache(nowProvider());
      } catch (error) {
        console.warn(
          '[Scheduler] Non-fatal monthly cache pruning error:',
          error instanceof Error ? error.message : String(error),
        );
      }
    });

    midnightJob = new CronClass('0 0 * * *', { timezone: validTimeZone }, async () => {
      const cbEpoch = lifecycleEpoch;
      if (!started || cbEpoch !== epoch) {
        return;
      }

      try {
        await armTodayJobs(nowProvider(), cbEpoch, true);
      } catch (error) {
        console.error(
          '[Scheduler] Daily midnight job arming failed:',
          error instanceof Error ? error.message : String(error),
        );
      }
    });

    started = true;

    try {
      if (started && epoch === lifecycleEpoch) {
        await armTodayJobs(nowProvider(), epoch, true);
      }
    } catch (error) {
      console.warn(
        '[Scheduler] Initial daily job arming failed (recurring crons remain active):',
        error instanceof Error ? error.message : String(error),
      );
    }

    return getArmedJobs();
  }

  function stopAll() {
    lifecycleEpoch += 1;
    started = false;

    stopCronHandle(monthlyJob);
    monthlyJob = null;

    stopCronHandle(midnightJob);
    midnightJob = null;

    clearDailyAzanJobs();
    clearAllReminderJobs();
    guildRefreshGeneration.clear();
    cachedToday = null;
  }

  return {
    start,
    armTodayJobs,
    refreshGuildReminders,
    getArmedJobs,
    stopAll,
  };
}
