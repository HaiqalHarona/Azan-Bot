const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM_REGEX = /^(\d{2}):(\d{2})$/;

/**
 * Validates an IANA timezone identifier using native Intl.DateTimeFormat.
 * @param {string} timeZone
 * @returns {string}
 */
export function assertValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.trim().length === 0) {
    throw new Error('[Time Error] IANA timeZone string is required.');
  }

  const trimmed = timeZone.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
  } catch {
    throw new Error(`[Time Error] Invalid IANA timeZone: ${trimmed}`);
  }
  return trimmed;
}

/**
 * Validates that `now` is a valid Date instance.
 * @param {Date} now
 * @returns {Date}
 */
function assertValidDate(now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('[Time Error] Valid Date instance is required.');
  }
  return now;
}

/**
 * Parses a strict YYYY-MM-DD calendar date string and verifies calendar validity.
 * @param {string} dateStr
 * @returns {{ year: number, month: number, day: number }}
 */
export function parseIsoDateParts(dateStr) {
  if (typeof dateStr !== 'string') {
    throw new Error(`[Time Error] Invalid ISO date string: ${String(dateStr)}`);
  }

  const match = dateStr.match(ISO_DATE_REGEX);
  if (!match) {
    throw new Error(`[Time Error] Invalid ISO date format (expected YYYY-MM-DD): ${dateStr}`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));

  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`[Time Error] Non-existent calendar date: ${dateStr}`);
  }

  return { year, month, day };
}

/**
 * Extracts date and clock parts for `now` in the specified IANA timezone.
 * @param {Date} [now]
 * @param {string} [timeZone]
 */
export function getZonedDateParts(now = new Date(), timeZone = 'Asia/Singapore') {
  const validDate = assertValidDate(now);
  const validTz = assertValidTimeZone(timeZone);

  const partsFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: validTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'long',
  });

  const partsMap = new Map(
    partsFormatter.formatToParts(validDate).map((part) => [part.type, part.value]),
  );

  const yearStr = partsMap.get('year');
  const monthStr = partsMap.get('month');
  const dayStr = partsMap.get('day');
  const rawHour = Number(partsMap.get('hour'));
  const hourNum = rawHour === 24 ? 0 : rawHour;
  const hourStr = String(hourNum).padStart(2, '0');
  const minuteStr = partsMap.get('minute');
  const secondStr = partsMap.get('second');
  const minuteNum = Number(minuteStr);
  const secondNum = Number(secondStr);

  const dateStr = `${yearStr}-${monthStr}-${dayStr}`;

  return {
    year: Number(yearStr),
    month: Number(monthStr),
    day: Number(dayStr),
    hour: hourNum,
    minute: minuteNum,
    second: secondNum,
    dateStr,
    hhmm: `${hourStr}:${minuteStr}`,
    minutesSinceMidnight: hourNum * 60 + minuteNum,
    weekday: partsMap.get('weekday') ?? '',
    readableDate: formatReadableDate(dateStr),
  };
}

/**
 * Shifts a YYYY-MM-DD date string by `deltaDays` safely across month/year rollovers.
 * @param {string} dateStr
 * @param {number} deltaDays
 * @returns {string}
 */
export function shiftIsoDate(dateStr, deltaDays) {
  if (!Number.isInteger(deltaDays)) {
    throw new Error(`[Time Error] deltaDays must be an integer: ${String(deltaDays)}`);
  }

  const { year, month, day } = parseIsoDateParts(dateStr);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const outYear = String(shifted.getUTCFullYear()).padStart(4, '0');
  const outMonth = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const outDay = String(shifted.getUTCDate()).padStart(2, '0');
  return `${outYear}-${outMonth}-${outDay}`;
}

/**
 * Computes the next calendar { year, month } tuple for 1-based month values.
 * @param {number} year
 * @param {number} month
 * @returns {{ year: number, month: number }}
 */
export function getNextMonth(year, month) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`[Time Error] Invalid year/month: ${String(year)}-${String(month)}`);
  }

  if (month === 12) {
    return { year: year + 1, month: 1 };
  }
  return { year, month: month + 1 };
}

/**
 * Converts strict "HH:mm" to minutes since midnight [0..1439].
 * @param {string} hhmm
 * @returns {number}
 */
export function parseHhmmToMinutes(hhmm) {
  if (typeof hhmm !== 'string') {
    throw new Error(`[Time Error] Invalid HH:mm string: ${String(hhmm)}`);
  }

  const match = hhmm.trim().match(HHMM_REGEX);
  if (!match) {
    throw new Error(`[Time Error] Invalid HH:mm format: ${hhmm}`);
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    throw new Error(`[Time Error] Out-of-range HH:mm value: ${hhmm}`);
  }

  return hours * 60 + minutes;
}

/**
 * Formats a minute duration cleanly (e.g. "2h 15m", "2h", "45m", "< 1m").
 * @param {number} totalMinutes
 * @returns {string}
 */
export function formatDurationMinutes(totalMinutes) {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) {
    return '< 1m';
  }

  const rounded = Math.floor(totalMinutes);
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;

  if (hours > 0 && minutes > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h`;
  }
  return `${minutes}m`;
}

/**
 * Formats YYYY-MM-DD as "04 Dec 2026".
 * @param {string} dateStr
 * @returns {string}
 */
export function formatReadableDate(dateStr) {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const utcNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(utcNoon);
}

/**
 * Formats YYYY-MM-DD as "Friday, 04 Dec 2026".
 * @param {string} dateStr
 * @returns {string}
 */
export function formatDateHeader(dateStr) {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const utcNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(utcNoon);
}
