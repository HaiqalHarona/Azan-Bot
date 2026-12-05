import { createAladhanProvider } from './aladhan.provider.js';
import { createPrayerTimesSgProvider } from './prayertimes-sg.provider.js';

/**
 * Instantiates the configured prayer provider based on PRAYER_PROVIDER env setting.
 * Supports: "aladhan" | "prayertimes_sg".
 * @param {ReturnType<typeof import('../config/env.js').parsePrayerProviderEnv>} providerConfig
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export function createPrayerProvider(providerConfig, options = {}) {
  if (!providerConfig || typeof providerConfig !== 'object') {
    throw new Error('[Prayer Provider Error] Valid prayer provider config is required.');
  }

  if (providerConfig.provider === 'prayertimes_sg') {
    return createPrayerTimesSgProvider(providerConfig, options);
  }

  if (providerConfig.provider === 'aladhan') {
    return createAladhanProvider(providerConfig, options);
  }

  throw new Error(
    `[Prayer Provider Error] Unsupported PRAYER_PROVIDER: ${String(providerConfig.provider)}`,
  );
}
