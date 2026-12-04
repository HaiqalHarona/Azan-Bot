import { ENV_MISMATCH_REMEDIATION, crosscheckEnvWithDatabase } from '../storage/env-sync.js';

export const ENV_GUARD_EXEMPT_COMMANDS = new Set(['test', 'status']);

/**
 * Formats the database connection and `.env` crosscheck status for display.
 * @param {ReturnType<typeof crosscheckEnvWithDatabase> | null | undefined} crosscheck
 * @returns {string}
 */
export function formatDatabaseStatus(crosscheck) {
  if (crosscheck === null || crosscheck === undefined) {
    return 'Connected';
  }

  if (crosscheck.status === 'synced') {
    const columns =
      Array.isArray(crosscheck.matchedColumns) && crosscheck.matchedColumns.length > 0
        ? ` (${crosscheck.matchedColumns.join(', ')})`
        : '';
    return `Connected — Database values match and are up to date with .env${columns}`;
  }

  if (crosscheck.status === 'mismatch') {
    return `Connected — Out of sync with .env: ${crosscheck.summary} Suggested fix: ${ENV_MISMATCH_REMEDIATION}`;
  }

  if (crosscheck.status === 'skipped') {
    return 'Connected — .env crosscheck skipped (GUILD_ID not set in .env)';
  }

  return 'Connected';
}

/**
 * Checks whether a slash command is permitted when `.env` and SQLite differ.
 * Allows `/test` and `/status` even on mismatch; blocks all other commands with remediation details.
 * @param {ReturnType<typeof createStatusService> | null | undefined} statusService
 * @param {string} commandName
 * @returns {{ allowed: true } | { allowed: false, message: string, snapshot: ReturnType<ReturnType<typeof createStatusService>['getHealthSnapshot']> }}
 */
export function evaluateCommandEnvGuard(statusService, commandName) {
  if (ENV_GUARD_EXEMPT_COMMANDS.has(commandName) || !statusService) {
    return { allowed: true };
  }

  const snapshot = statusService.getHealthSnapshot();
  if (snapshot.envCrosscheck?.status === 'mismatch') {
    const rawMessage = [
      `Command \`/${commandName}\` is disabled because \`.env\` values do not match the database.`,
      `Details: ${snapshot.envCrosscheck.summary}`,
      `Suggested fix: ${ENV_MISMATCH_REMEDIATION}`,
    ].join('\n');
    const message =
      rawMessage.length <= 2000 ? rawMessage : `${rawMessage.slice(0, 1997)}...`;

    return {
      allowed: false,
      snapshot,
      message,
    };
  }

  return { allowed: true };
}

/**
 * Creates a pure, Discord-agnostic status health service.
 * @param {{
 *   db?: import('node:sqlite').DatabaseSync,
 *   aladhanConfig?: { city: string, country: string, method: number, timezone: string } | null,
 *   client?: { uptime?: number | null, ws?: { ping?: number } } | null,
 *   rawEnv?: Record<string, string | undefined>,
 *   envLoader?: () => Record<string, string | undefined>,
 *   envSyncResult?: ReturnType<typeof crosscheckEnvWithDatabase> | null,
 * }} [deps]
 */
export function createStatusService({
  db,
  aladhanConfig,
  client,
  rawEnv,
  envLoader,
  envSyncResult,
} = {}) {
  function getHealthSnapshot() {
    const uptimeSeconds = Math.max(0, Math.floor((client?.uptime ?? 0) / 1000));
    const rawPing = client?.ws?.ping;
    const wsPingMs =
      typeof rawPing === 'number' && Number.isFinite(rawPing) && rawPing >= 0
        ? Math.round(rawPing)
        : null;
    const prayerProviderSummary = aladhanConfig
      ? `${aladhanConfig.city}, ${aladhanConfig.country} (Method ${aladhanConfig.method}, ${aladhanConfig.timezone})`
      : 'Not configured';

    try {
      if (!db || db.isOpen === false || typeof db.prepare !== 'function') {
        throw new Error('Database not open');
      }

      const pingRow = db.prepare('SELECT 1 AS ok').get();
      if (pingRow?.ok !== 1) {
        throw new Error('Database ping failed');
      }

      const row = db
        .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
        .get();
      const schemaVersion = Number(row?.version ?? 0);

      const activeEnv = typeof envLoader === 'function' ? envLoader() : rawEnv;
      const envCrosscheck =
        activeEnv !== undefined
          ? crosscheckEnvWithDatabase(db, activeEnv)
          : envSyncResult !== undefined
            ? envSyncResult
            : null;

      return {
        healthy: true,
        uptimeSeconds,
        wsPingMs,
        databaseStatus: formatDatabaseStatus(envCrosscheck),
        schemaVersion,
        prayerProviderSummary,
        envCrosscheck,
      };
    } catch {
      return {
        healthy: false,
        uptimeSeconds,
        wsPingMs,
        databaseStatus: 'Disconnected / Error',
        schemaVersion: 0,
        prayerProviderSummary,
        envCrosscheck: null,
      };
    }
  }

  return { getHealthSnapshot };
}
