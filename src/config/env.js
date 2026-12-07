import { z } from 'zod';

const toTrimmedString = (val) => (val === undefined || val === null ? '' : String(val).trim());

const requiredString = (name, schema = z.string()) =>
  z.preprocess(toTrimmedString, schema.min(1, `${name} is missing or empty in .env`));

export const AladhanEnvSchema = z.object({
  ALADHAN_BASE_URL: requiredString(
    'ALADHAN_BASE_URL',
    z.string().url('ALADHAN_BASE_URL must be a valid URL'),
  ),
  ALADHAN_CITY: requiredString('ALADHAN_CITY'),
  ALADHAN_COUNTRY: requiredString('ALADHAN_COUNTRY'),
  ALADHAN_METHOD: requiredString(
    'ALADHAN_METHOD',
    z.string().regex(/^\d+$/, 'ALADHAN_METHOD must be a non-negative integer'),
  ),
  ALADHAN_SCHOOL: requiredString(
    'ALADHAN_SCHOOL',
    z.string().regex(/^\d+$/, 'ALADHAN_SCHOOL must be a non-negative integer'),
  ),
  ALADHAN_TIMEZONE: requiredString('ALADHAN_TIMEZONE'),
});

/**
 * Parses and freezes AlAdhan endpoint parameters from env with zero fallback defaults.
 * Throws a precise multi-line error naming every missing or invalid variable.
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function parseAladhanEnv(rawEnv = process.env) {
  const result = AladhanEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => ` - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `[Startup Config Error] Missing or invalid AlAdhan environment parameters:\n${details}`,
    );
  }

  return Object.freeze({
    baseUrl: result.data.ALADHAN_BASE_URL.replace(/\/+$/, ''),
    city: result.data.ALADHAN_CITY,
    country: result.data.ALADHAN_COUNTRY,
    method: Number(result.data.ALADHAN_METHOD),
    school: Number(result.data.ALADHAN_SCHOOL),
    timezone: result.data.ALADHAN_TIMEZONE,
  });
}

export const StorageEnvSchema = z.object({
  DATABASE_PATH: requiredString('DATABASE_PATH'),
});

/**
 * Parses storage environment parameters with zero fallback defaults.
 * Throws a precise multi-line error naming every missing or invalid variable.
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function parseStorageEnv(rawEnv = process.env) {
  const result = StorageEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => ` - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `[Startup Config Error] Missing or invalid Storage environment parameters:\n${details}`,
    );
  }

  return Object.freeze({
    databasePath: result.data.DATABASE_PATH,
  });
}

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

/**
 * Parses an optional comma-separated list of Discord Moderator User IDs from env.
 * Returns an empty frozen array if unset/empty; throws on invalid non-Snowflake IDs.
 * @param {Record<string, string | undefined>} [rawEnv]
 * @returns {readonly string[]}
 */
export function parseModeratorIds(rawEnv = process.env) {
  const raw = rawEnv?.MODERATOR_IDS;
  if (raw === undefined || raw === null || String(raw).trim().length === 0) {
    return Object.freeze([]);
  }

  const ids = String(raw)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  const invalid = ids.filter((id) => !SNOWFLAKE_REGEX.test(id));
  if (invalid.length > 0) {
    throw new Error(
      '[Startup Config Error] MODERATOR_IDS must be comma-separated 17-20 digit Discord user IDs.',
    );
  }

  return Object.freeze([...new Set(ids)]);
}

const VALID_PRAYER_PROVIDERS = new Set(['aladhan', 'prayertimes_sg']);

export const PrayerTimesSgEnvSchema = z.object({
  PRAYERTIMES_SG_BASE_URL: requiredString(
    'PRAYERTIMES_SG_BASE_URL',
    z.string().url('PRAYERTIMES_SG_BASE_URL must be a valid URL'),
  ),
});

/**
 * Validates and resolves an IANA timezone from TIMEZONE or ALADHAN_TIMEZONE.
 * @param {Record<string, string | undefined>} rawEnv
 * @returns {string}
 */
function resolveProviderTimezone(rawEnv) {
  const explicitTz = toTrimmedString(rawEnv?.TIMEZONE);
  const aladhanTz = toTrimmedString(rawEnv?.ALADHAN_TIMEZONE);
  const tzKey = explicitTz ? 'TIMEZONE' : 'ALADHAN_TIMEZONE';
  const tzValue = explicitTz || aladhanTz;

  if (!tzValue) {
    throw new Error(
      '[Startup Config Error] TIMEZONE (or ALADHAN_TIMEZONE) is missing or empty in .env.',
    );
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tzValue });
  } catch {
    throw new Error(`[Startup Config Error] ${tzKey} must be a valid IANA timezone.`);
  }

  return tzValue;
}

/**
 * Parses PRAYER_PROVIDER and its provider-specific parameters from env (zero fallbacks).
 * Supported providers: "aladhan" | "prayertimes_sg".
 * @param {Record<string, string | undefined>} [rawEnv]
 */
export function parsePrayerProviderEnv(rawEnv = process.env) {
  const providerRaw = toTrimmedString(rawEnv?.PRAYER_PROVIDER).toLowerCase();
  if (!VALID_PRAYER_PROVIDERS.has(providerRaw)) {
    throw new Error(
      '[Startup Config Error] PRAYER_PROVIDER must be set to "aladhan" or "prayertimes_sg" in .env.',
    );
  }

  if (providerRaw === 'aladhan') {
    const aladhanConfig = parseAladhanEnv(rawEnv);
    return Object.freeze({
      provider: 'aladhan',
      ...aladhanConfig,
    });
  }

  const sgResult = PrayerTimesSgEnvSchema.safeParse(rawEnv);
  const issues = [];
  if (!sgResult.success) {
    for (const issue of sgResult.error.issues) {
      issues.push(` - ${issue.path.join('.') || 'env'}: ${issue.message}`);
    }
  }

  let timezone = null;
  try {
    timezone = resolveProviderTimezone(rawEnv);
  } catch (error) {
    issues.push(` - TIMEZONE: ${error instanceof Error ? error.message.replace(/^\[Startup Config Error\]\s*/, '') : String(error)}`);
  }

  if (issues.length > 0) {
    throw new Error(
      `[Startup Config Error] Missing or invalid PrayerTimes.sg environment parameters:\n${issues.join('\n')}`,
    );
  }

  return Object.freeze({
    provider: 'prayertimes_sg',
    baseUrl: sgResult.data.PRAYERTIMES_SG_BASE_URL.replace(/\/+$/, ''),
    timezone,
  });
}

/**
 * Parses required positive AUDIO_VOLUME multiplier from env with zero fallback defaults.
 * @param {Record<string, string | undefined>} [rawEnv]
 * @returns {number}
 */
export function parseAudioVolumeEnv(rawEnv = process.env) {
  const raw = toTrimmedString(rawEnv?.AUDIO_VOLUME);
  if (!raw) {
    throw new Error('[Startup Config Error] AUDIO_VOLUME is missing or empty in .env.');
  }

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(
      '[Startup Config Error] AUDIO_VOLUME must be a positive number (e.g. 1.0 or 2.5).',
    );
  }

  return parsed;
}
