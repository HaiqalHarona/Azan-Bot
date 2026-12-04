import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { parseAladhanEnv, parseModeratorIds, parseStorageEnv } from './config/env.js';
import { createStatusService } from './services/status.service.js';
import { openDatabase } from './storage/database.js';
import { syncEnvToDatabase } from './storage/env-sync.js';

let aladhanConfig;
let storageConfig;
let moderatorIds;
try {
  aladhanConfig = parseAladhanEnv(process.env);
  storageConfig = parseStorageEnv(process.env);
  moderatorIds = parseModeratorIds(process.env);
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

  const statusService = createStatusService({
    db,
    aladhanConfig,
    client,
    rawEnv: process.env,
    envLoader: readLiveEnv,
    envSyncResult,
  });

  client.aladhanConfig = aladhanConfig;
  client.services = {
    db,
    aladhanConfig,
    storageConfig,
    moderatorIds,
    getModeratorIds: () => parseModeratorIds(readLiveEnv()),
    envSyncResult,
    statusService,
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

client.login(process.env.DISCORD_TOKEN).catch((error) => {
  console.error('[Login Error]', error instanceof Error ? error.message : String(error));
  closeDatabase();
  process.exit(1);
});
