import {
  assertValidTimeZone,
  formatDateHeader,
  formatDurationMinutes,
  formatReadableDate,
  getNextMonth,
  getZonedDateParts,
  parseHhmmToMinutes,
  parseIsoDateParts,
  shiftIsoDate,
} from '../utils/time.js';

const DEFAULT_PREFETCH_THRESHOLD_DAYS = 3;
const MINUTES_PER_DAY = 1440;

/**
 * Validates required dependencies for createPrayerTimesService.
 * @param {Record<string, any>} deps
 */
function assertServiceDeps(deps) {
  if (
    !deps?.repo ||
    typeof deps.repo.getByDate !== 'function' ||
    typeof deps.repo.saveMonth !== 'function' ||
    typeof deps.repo.countRemainingCachedDays !== 'function'
  ) {
    throw new Error('[Prayer Times Error] Valid prayer cache repository is required.');
  }

  if (!deps?.provider || typeof deps.provider.fetchCalendarByMonth !== 'function') {
    throw new Error('[Prayer Times Error] Valid prayer provider with fetchCalendarByMonth is required.');
  }
}

/**
 * Creates the Discord-agnostic prayer cache and timezone-aware window service.
 * @param {{
 *   repo: ReturnType<typeof import('../storage/prayer-cache.repo.js').createPrayerCacheRepo>,
 *   provider: { name?: string, fetchCalendarByMonth: (year: number, month: number) => Promise<any[]> },
 *   timeZone: string,
 *   source?: string,
 *   prefetchThresholdDays?: number,
 * }} options
 */
export function createPrayerTimesService(options) {
  assertServiceDeps(options);

  const { repo, provider } = options;
  const configuredTimeZone = assertValidTimeZone(options.timeZone);
  const source =
    typeof options.source === 'string' && options.source.trim()
      ? options.source.trim()
      : typeof provider.name === 'string' && provider.name.trim()
        ? provider.name.trim()
        : 'aladhan';
  const prefetchThresholdDays = Number.isInteger(options.prefetchThresholdDays)
    ? options.prefetchThresholdDays
    : DEFAULT_PREFETCH_THRESHOLD_DAYS;

  /** @type {Map<string, Promise<number>>} */
  const inFlightMonths = new Map();

  /**
   * Fetches and atomically caches an entire month, deduplicating concurrent calls.
   * @param {number} year
   * @param {number} month
   * @returns {Promise<number>}
   */
  async function ensureMonthCached(year, month) {
    const cacheKey = `${year}-${String(month).padStart(2, '0')}`;
    const existingPromise = inFlightMonths.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }

    const fetchPromise = (async () => {
      const entries = await provider.fetchCalendarByMonth(year, month);
      return repo.saveMonth(entries, source);
    })().finally(() => {
      inFlightMonths.delete(cacheKey);
    });

    inFlightMonths.set(cacheKey, fetchPromise);
    return fetchPromise;
  }

  /**
   * Prefetches next month into SQLite when <= `prefetchThresholdDays` remain cached.
   * Failures are logged as non-fatal warnings so already-cached current lookups succeed.
   * @param {string} fromDateStr
   * @returns {Promise<boolean>}
   */
  async function prefetchNextMonthIfNeeded(fromDateStr) {
    const remaining = repo.countRemainingCachedDays(fromDateStr, source);
    if (remaining > prefetchThresholdDays) {
      return false;
    }

    const { year, month } = parseIsoDateParts(fromDateStr);
    const next = getNextMonth(year, month);
    const nextFirstDay = `${String(next.year).padStart(4, '0')}-${String(next.month).padStart(2, '0')}-01`;

    if (repo.getByDate(nextFirstDay, source)) {
      return false;
    }

    try {
      await ensureMonthCached(next.year, next.month);
      return true;
    } catch (error) {
      console.warn(
        `[PrayerCache] Non-fatal next-month prefetch warning (${next.year}-${String(next.month).padStart(2, '0')}):`,
        error instanceof Error ? error.message : String(error),
      );
      return false;
    }
  }

  /**
   * Cache-first lookup for a YYYY-MM-DD date, fetching the full month on miss.
   * @param {string} dateStr
   */
  async function getTimingsByDate(dateStr) {
    let record = repo.getByDate(dateStr, source);
    const cacheHit = Boolean(record);

    if (!record) {
      const { year, month } = parseIsoDateParts(dateStr);
      await ensureMonthCached(year, month);
      record = repo.getByDate(dateStr, source);
      if (!record) {
        throw new Error(`[Prayer Times Error] No prayer timings available for ${dateStr}.`);
      }
    }

    await prefetchNextMonthIfNeeded(dateStr);

    return {
      ...record,
      cacheHit,
      readableDate: formatReadableDate(record.date),
      dateHeader: formatDateHeader(record.date),
    };
  }

  /**
   * Resolves today's cached (or fetched) prayer timings in the configured timezone.
   * @param {Date} [now]
   */
  async function getTodayTimings(now = new Date()) {
    const zoned = getZonedDateParts(now, configuredTimeZone);
    return getTimingsByDate(zoned.dateStr);
  }

  /**
   * Ensures startup cache has current month (and next month if <= 3 days remain).
   * @param {Date} [now]
   */
  async function ensureStartupCache(now = new Date()) {
    return getTodayTimings(now);
  }

  /**
   * Computes the active prayer window (Start, End, Time Left, Next Prayer) in `timeZone`.
   * Handles Syuruk -> Zohor gap and overnight Isyak -> Subuh across midnight/month boundaries.
   * @param {Date} [now]
   * @param {string} [overrideTimeZone]
   */
  async function getCurrentPrayerWindow(now = new Date(), overrideTimeZone = configuredTimeZone) {
    const activeTz = assertValidTimeZone(overrideTimeZone);
    const zoned = getZonedDateParts(now, activeTz);
    const todayRecord = await getTimingsByDate(zoned.dateStr);
    const { times } = todayRecord;
    const nowMinutes = zoned.minutesSinceMidnight;

    const subuhMin = parseHhmmToMinutes(times.subuh);
    const syurukMin = parseHhmmToMinutes(times.syuruk);
    const zohorMin = parseHhmmToMinutes(times.zohor);
    const asarMin = parseHhmmToMinutes(times.asar);
    const maghribMin = parseHhmmToMinutes(times.maghrib);
    const isyakMin = parseHhmmToMinutes(times.isyak);

    const commonMeta = {
      date: todayRecord.date,
      readableDate: todayRecord.readableDate,
      dateHeader: todayRecord.dateHeader,
      hijriDate: todayRecord.hijriDate,
      currentTimeHhmm: zoned.hhmm,
    };

    if (nowMinutes < subuhMin) {
      const yesterdayStr = shiftIsoDate(zoned.dateStr, -1);
      const yesterdayRecord = await getTimingsByDate(yesterdayStr);
      const minutesRemaining = subuhMin - nowMinutes;

      return {
        ...commonMeta,
        currentPrayer: 'Isyak',
        isPrayerActive: true,
        startTime: yesterdayRecord.times.isyak,
        endTime: times.subuh,
        nextPrayer: 'Subuh',
        nextPrayerTime: times.subuh,
        minutesRemaining,
        timeLeftFormatted: formatDurationMinutes(minutesRemaining),
      };
    }

    const daytimeWindows = [
      {
        endMin: syurukMin,
        currentPrayer: 'Subuh',
        isPrayerActive: true,
        startTime: times.subuh,
        endTime: times.syuruk,
        nextPrayer: 'Zohor',
        nextPrayerTime: times.zohor,
      },
      {
        endMin: zohorMin,
        currentPrayer: 'Post-Syuruk (Waiting for Zohor)',
        isPrayerActive: false,
        startTime: times.syuruk,
        endTime: times.zohor,
        nextPrayer: 'Zohor',
        nextPrayerTime: times.zohor,
      },
      {
        endMin: asarMin,
        currentPrayer: 'Zohor',
        isPrayerActive: true,
        startTime: times.zohor,
        endTime: times.asar,
        nextPrayer: 'Asar',
        nextPrayerTime: times.asar,
      },
      {
        endMin: maghribMin,
        currentPrayer: 'Asar',
        isPrayerActive: true,
        startTime: times.asar,
        endTime: times.maghrib,
        nextPrayer: 'Maghrib',
        nextPrayerTime: times.maghrib,
      },
      {
        endMin: isyakMin,
        currentPrayer: 'Maghrib',
        isPrayerActive: true,
        startTime: times.maghrib,
        endTime: times.isyak,
        nextPrayer: 'Isyak',
        nextPrayerTime: times.isyak,
      },
    ];

    for (const window of daytimeWindows) {
      if (nowMinutes < window.endMin) {
        const minutesRemaining = window.endMin - nowMinutes;
        return {
          ...commonMeta,
          currentPrayer: window.currentPrayer,
          isPrayerActive: window.isPrayerActive,
          startTime: window.startTime,
          endTime: window.endTime,
          nextPrayer: window.nextPrayer,
          nextPrayerTime: window.nextPrayerTime,
          minutesRemaining,
          timeLeftFormatted: formatDurationMinutes(minutesRemaining),
        };
      }
    }

    const tomorrowStr = shiftIsoDate(zoned.dateStr, 1);
    const tomorrowRecord = await getTimingsByDate(tomorrowStr);
    const tomorrowSubuhMin = parseHhmmToMinutes(tomorrowRecord.times.subuh);
    const minutesRemaining = MINUTES_PER_DAY - nowMinutes + tomorrowSubuhMin;

    return {
      ...commonMeta,
      currentPrayer: 'Isyak',
      isPrayerActive: true,
      startTime: times.isyak,
      endTime: tomorrowRecord.times.subuh,
      nextPrayer: 'Subuh',
      nextPrayerTime: tomorrowRecord.times.subuh,
      minutesRemaining,
      timeLeftFormatted: formatDurationMinutes(minutesRemaining),
    };
  }

  return {
    ensureMonthCached,
    getTimingsByDate,
    getTodayTimings,
    ensureStartupCache,
    getCurrentPrayerWindow,
  };
}
