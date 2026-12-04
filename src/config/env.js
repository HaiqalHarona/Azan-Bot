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
