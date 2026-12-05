import {
  AladhanCalendarResponseSchema,
  AladhanTimingsResponseSchema,
} from '../schemas/aladhan.schema.js';

const FETCH_TIMEOUT_MS = 5_000;

/**
 * Extracts normalized "HH:mm" from AlAdhan time strings like "05:25" or "05:25 (+08)".
 * @param {string} raw
 * @returns {string}
 */
export function extractHhmm(raw) {
  const match = String(raw).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) {
    throw new Error(`Invalid AlAdhan time string: ${raw}`);
  }
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

/**
 * Converts "DD-MM-YYYY" to "YYYY-MM-DD".
 * @param {string} ddMmYyyy
 * @returns {string}
 */
function toIsoDate(ddMmYyyy) {
  const [dd, mm, yyyy] = ddMmYyyy.split('-');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Maps a validated AlAdhan day entry to the normalized Azan-Bot prayer record.
 * @param {import('zod').infer<typeof import('../schemas/aladhan.schema.js').AladhanDayEntrySchema>} entry
 */
function normalizeEntry(entry) {
  const { timings, date, meta } = entry;
  return {
    date: toIsoDate(date.gregorian.date),
    readableDate: date.readable,
    weekday: date.gregorian.weekday.en,
    hijriDate: `${date.hijri.day} ${date.hijri.month.en} ${date.hijri.year}H`,
    methodName: meta.method.name,
    timezone: meta.timezone,
    times: {
      subuh: extractHhmm(timings.Fajr),
      syuruk: extractHhmm(timings.Sunrise),
      zohor: extractHhmm(timings.Dhuhr),
      asar: extractHhmm(timings.Asr),
      maghrib: extractHhmm(timings.Maghrib),
      isyak: extractHhmm(timings.Isha),
    },
  };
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
  return new Error(`[AlAdhan Schema Error] ${endpointName} response invalid: ${issues}`);
}

/**
 * Creates the AlAdhan API client using strictly validated .env config (zero fallbacks).
 * @param {ReturnType<typeof import('../config/env.js').parseAladhanEnv>} config
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export function createAladhanProvider(config, options = {}) {
  if (!config || !config.baseUrl || !config.city || !config.country || !config.timezone) {
    throw new Error('[AlAdhan Provider Error] Valid AlAdhan config is required (no fallbacks).');
  }
  if (!Number.isInteger(config.method) || !Number.isInteger(config.school)) {
    throw new Error('[AlAdhan Provider Error] Valid integer method and school are required.');
  }

  const fetchImpl = options.fetchImpl ?? fetch;

  function buildSearchParams() {
    return new URLSearchParams({
      city: config.city,
      country: config.country,
      method: String(config.method),
      school: String(config.school),
      timezonestring: config.timezone,
    });
  }

  async function requestJson(url, endpointName) {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`[AlAdhan HTTP Error] ${endpointName} returned HTTP ${response.status}`);
    }

    return response.json();
  }

  return {
    name: 'aladhan',

    /**
     * Fetches and validates a full month's data[] array from /calendarByCity/{year}/{month}.
     * @param {number} year
     * @param {number} month 1-12
     */
    async fetchCalendarByMonth(year, month) {
      const params = buildSearchParams();
      const url = `${config.baseUrl}/calendarByCity/${year}/${month}?${params.toString()}`;
      const payload = await requestJson(url, 'calendarByCity');

      const parsed = AladhanCalendarResponseSchema.safeParse(payload);
      if (!parsed.success) {
        throw formatSchemaError('calendarByCity', parsed.error);
      }

      return parsed.data.data.map(normalizeEntry);
    },

    /**
     * Fetches and validates a single day's timings from /timingsByCity.
     * @param {string} [ddMmYyyy] Optional DD-MM-YYYY date
     */
    async fetchTimingsByDate(ddMmYyyy) {
      const params = buildSearchParams();
      if (ddMmYyyy) {
        params.set('date', ddMmYyyy);
      }
      const url = `${config.baseUrl}/timingsByCity?${params.toString()}`;
      const payload = await requestJson(url, 'timingsByCity');

      const parsed = AladhanTimingsResponseSchema.safeParse(payload);
      if (!parsed.success) {
        throw formatSchemaError('timingsByCity', parsed.error);
      }

      return normalizeEntry(parsed.data.data);
    },
  };
}
