import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import {
  parseAudioVolumeEnv,
  parseModeratorIds,
  parsePrayerProviderEnv,
  parseStorageEnv,
} from './config/env.js';
import { createPrayerProvider } from './providers/prayer-provider.factory.js';
import { createAzanDispatcherService } from './services/azan-dispatcher.service.js';
import { createAzanListService } from './services/azan-list.service.js';
import { createGuildSettingsService } from './services/guild-settings.service.js';
import { createPrayerTimesService } from './services/prayer-times.service.js';
import { createSchedulerService } from './services/scheduler.service.js';
import { createStatusService } from './services/status.service.js';
import * as voiceService from './services/voice.service.js';
import { createAzanMembersRepo } from './storage/azan-members.repo.js';
import { processDropInMembersImport } from './storage/azan-members-transfer.js';
import { openDatabase } from './storage/database.js';
import { syncEnvToDatabase } from './storage/env-sync.js';
import { createGuildSettingsRepo } from './storage/guild-settings.repo.js';
import { createPrayerCacheRepo } from './storage/prayer-cache.repo.js';

let prayerProviderConfig;
let storageConfig;
let moderatorIds;
let audioVolume;
try {
  prayerProviderConfig = parsePrayerProviderEnv(process.env);
  storageConfig = parseStorageEnv(process.env);
  moderatorIds = parseModeratorIds(process.env);
  audioVolume = parseAudioVolumeEnv(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

let db;
let schemaVersion;
try {
  ({ db, schemaVersion } = openDatabase(storageConfig.databasePath));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

function closeDatabase() {
  if (db && db.isOpen !== false) {
    try {
      db.close();
    } catch {
      // ignore close errors during shutdown/failure cleanup
    }
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envFilePath = path.resolve(__dirname, '..', '.env');

/**
 * Re-reads `.env` from disk so live `/status` crosschecks detect edits made after startup.
 * @returns {Record<string, string | undefined>}
 */
function readLiveEnv() {
  try {
    if (fs.existsSync(envFilePath)) {
      return dotenv.parse(fs.readFileSync(envFilePath, 'utf8'));
    }
  } catch {
    // Fall back to process.env if .env cannot be read
  }
  return process.env;
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

try {
  const envSyncResult = syncEnvToDatabase(db, process.env);
  console.log(
    `[Storage] SQLite ready (schema v${schemaVersion}, sync=${envSyncResult.action}). ${envSyncResult.summary}`,
  );

  const dropInImportResult = processDropInMembersImport(db, storageConfig.databasePath);
  if (dropInImportResult) {
    console.log(
      `[Storage] Drop-in members import complete (inserted=${dropInImportResult.insertedCount}, skippedExisting=${dropInImportResult.skippedExistingCount}). Renamed file to ${path.basename(dropInImportResult.donePath)}.`,
    );
  }

  const statusService = createStatusService({
    db,
    prayerProviderConfig,
    client,
    rawEnv: process.env,
    envLoader: readLiveEnv,
    envSyncResult,
  });

  const prayerProvider = createPrayerProvider(prayerProviderConfig);
  const prayerCacheRepo = createPrayerCacheRepo(db);
  const prayerTimesService = createPrayerTimesService({
    repo: prayerCacheRepo,
    provider: prayerProvider,
    timeZone: prayerProviderConfig.timezone,
    source: prayerProvider.name,
  });

  const azanMembersRepo = createAzanMembersRepo(db);
  const azanListService = createAzanListService({ repo: azanMembersRepo });
  const guildSettingsRepo = createGuildSettingsRepo(db);
  const guildSettingsService = createGuildSettingsService({
    repo: guildSettingsRepo,
    defaultTimeZone: prayerProviderConfig.timezone,
  });

  const getPinnedAnnouncementChannelId = () => {
    const raw = readLiveEnv()?.ANNOUNCEMENT_CHANNEL_ID;
    return raw && String(raw).trim() ? String(raw).trim() : null;
  };

  const getAudioVolume = () => parseAudioVolumeEnv(readLiveEnv());

  const azanDispatcherService = createAzanDispatcherService({
    guildSettingsService,
    azanListService,
    voiceService,
    client,
    getDefaultAnnouncementChannelId: getPinnedAnnouncementChannelId,
    audioVolume,
    getAudioVolume,
  });

  const schedulerService = createSchedulerService({
    prayerTimesService,
    prayerCacheRepo,
    guildSettingsService,
    azanDispatcherService,
    timeZone: prayerProviderConfig.timezone,
  });

  client.prayerProviderConfig = prayerProviderConfig;
  client.services = {
    db,
    prayerProviderConfig,
    storageConfig,
    moderatorIds,
    audioVolume,
    getAudioVolume,
    getModeratorIds: () => parseModeratorIds(readLiveEnv()),
    envSyncResult,
    statusService,
    prayerCacheRepo,
    prayerTimesService,
    azanMembersRepo,
    azanListService,
    guildSettingsRepo,
    guildSettingsService,
    getPinnedAnnouncementChannelId,
    voiceService,
    azanDispatcherService,
    schedulerService,
  };

  client.commands = new Collection();

  // Load slash commands from src/commands/<category>/<command>.js
  const foldersPath = path.join(__dirname, 'commands');
  const commandFolders = fs.readdirSync(foldersPath);

  for (const folder of commandFolders) {
    const commandsPath = path.join(foldersPath, folder);
    const commandFiles = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));

    for (const file of commandFiles) {
      const filePath = path.join(commandsPath, file);
      const commandModule = await import(pathToFileURL(filePath).href);
      const command = commandModule.default ?? commandModule;

      if ('data' in command && 'execute' in command) {
        client.commands.set(command.data.name, command);
      } else {
        console.log(
          `[WARNING] The command at ${filePath} is missing a required "data" or "execute" property.`,
        );
      }
    }
  }

  // Load event handlers from src/events/<event>.js
  const eventsPath = path.join(__dirname, 'events');
  const eventFiles = fs.readdirSync(eventsPath).filter((file) => file.endsWith('.js'));

  for (const file of eventFiles) {
    const filePath = path.join(eventsPath, file);
    const eventModule = await import(pathToFileURL(filePath).href);
    const event = eventModule.default ?? eventModule;

    if (event.once) {
      client.once(event.name, (...args) => event.execute(...args));
    } else {
      client.on(event.name, (...args) => event.execute(...args));
    }
  }
} catch (error) {
  console.error('[Startup Error]', error instanceof Error ? error.message : String(error));
  closeDatabase();
  process.exit(1);
}

let isShuttingDown = false;

/**
 * Gracefully destroys the Discord client and closes the SQLite connection on exit signals.
 * @param {string} signal
 */
async function shutdown(signal) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`[Shutdown] Received ${signal}. Closing Discord client and SQLite database...`);

  try {
    client.services?.schedulerService?.stopAll?.();
    voiceService.destroyAllConnections();
    await client.destroy();
  } catch (error) {
    console.error('[Shutdown Error]', error);
  } finally {
    closeDatabase();
  }

  process.exit(0);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

try {
  const startupTimings = await client.services.prayerTimesService.ensureStartupCache();
  console.log(
    `[PrayerCache] Ready for ${startupTimings.date} (cacheHit=${startupTimings.cacheHit}).`,
  );
} catch (error) {
  console.warn(
    '[PrayerCache] Startup cache warm-up skipped:',
    error instanceof Error ? error.message : String(error),
  );
}

client.login(process.env.DISCORD_TOKEN).catch((error) => {
  console.error('[Login Error]', error instanceof Error ? error.message : String(error));
  closeDatabase();
  process.exit(1);
});
