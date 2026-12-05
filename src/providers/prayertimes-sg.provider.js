import {
  PrayerTimesSgDaySchema,
  PrayerTimesSgMonthResponseSchema,
} from '../schemas/prayertimes-sg.schema.js';

const FETCH_TIMEOUT_MS = 5_000;
const DD_MM_YYYY_REGEX = /^(\d{2})-(\d{2})-(\d{4})$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalizes either DD-MM-YYYY or YYYY-MM-DD to YYYY-MM-DD for ?date= queries.
 * @param {string} dateInput
 * @returns {string}
 */
function normalizeDateParam(dateInput) {
  const trimmed = String(dateInput).trim();
  if (ISO_DATE_REGEX.test(trimmed)) {
    return trimmed;
  }
  const match = trimmed.match(DD_MM_YYYY_REGEX);
  if (match) {
    return `${match[3]}-${match[2]}-${match[1]}`;
  }
  throw new Error(`[PrayerTimesSg Provider Error] Invalid date format: ${trimmed}`);
}

/**
 * Formats Zod validation issues into a concise boundary error message.
 * @param {string} endpointName
 * @param {import('zod').ZodError} zodError
 * @returns {Error}
 */
function formatSchemaError(endpointName, zodError) {
  const issues = zodError.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    .join('; ');
  return new Error(`[PrayerTimesSg Schema Error] ${endpointName} response invalid: ${issues}`);
}

/**
 * Creates the official Singapore MUIS-synced PrayerTimes.sg API provider.
 * @param {{ baseUrl: string, timezone?: string }} config
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export function createPrayerTimesSgProvider(config, options = {}) {
  if (!config || !config.baseUrl) {
    throw new Error('[PrayerTimesSg Provider Error] Valid baseUrl is required.');
  }

  const baseUrl = String(config.baseUrl).replace(/\/+$/, '');
  const timezone = config.timezone ?? 'Asia/Singapore';
  const fetchImpl = options.fetchImpl ?? fetch;

  /**
   * @param {import('zod').infer<typeof PrayerTimesSgDaySchema>} entry
   */
  function normalizeEntry(entry) {
    return {
      date: entry.date,
      readableDate: entry.friendly_date,
      weekday: entry.day,
      hijriDate: entry.hijri_date,
      methodName: 'Majlis Ugama Islam Singapura (PrayerTimes.sg)',
      timezone,
      times: {
        subuh: entry.times.subuh,
        syuruk: entry.times.syuruk,
        zohor: entry.times.zohor,
        asar: entry.times.asar,
        maghrib: entry.times.maghrib,
        isyak: entry.times.isyak,
      },
    };
  }

  async function requestJson(url, endpointName) {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`[PrayerTimesSg HTTP Error] ${endpointName} returned HTTP ${response.status}`);
    }

    return response.json();
  }

  return {
    name: 'prayertimes_sg',

    /**
     * Fetches and validates a full month's data[] array from /api/v1/prayer-times/month/{year}/{month}.
     * @param {number} year
     * @param {number} month 1-12
     */
    async fetchCalendarByMonth(year, month) {
      const url = `${baseUrl}/api/v1/prayer-times/month/${year}/${month}`;
      const payload = await requestJson(url, 'month');

      const parsed = PrayerTimesSgMonthResponseSchema.safeParse(payload);
      if (!parsed.success) {
        throw formatSchemaError('month', parsed.error);
      }

      return parsed.data.data.map(normalizeEntry);
    },

    /**
     * Fetches and validates a single day's timings from /api/v1/prayer-times.
     * @param {string} [dateInput] Optional YYYY-MM-DD or DD-MM-YYYY date
     */
    async fetchTimingsByDate(dateInput) {
      const endpointName = dateInput ? 'byDate' : 'today';
      const url = dateInput
        ? `${baseUrl}/api/v1/prayer-times?date=${encodeURIComponent(normalizeDateParam(dateInput))}`
        : `${baseUrl}/api/v1/prayer-times/today`;

      const payload = await requestJson(url, endpointName);
      const parsed = PrayerTimesSgDaySchema.safeParse(payload);
      if (!parsed.success) {
        throw formatSchemaError(endpointName, parsed.error);
      }

      return normalizeEntry(parsed.data);
    },
  };
}
