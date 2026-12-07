import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { parseStorageEnv } from '../src/config/env.js';
import {
  DROPIN_IMPORT_FILENAME,
  importAzanMembers,
} from '../src/storage/azan-members-transfer.js';
import { openDatabase } from '../src/storage/database.js';

function resolveInputPath(argv, databasePath) {
  const idx = argv.indexOf('--file');
  if (idx !== -1 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]);
  }
  const dataDir =
    databasePath === ':memory:'
      ? path.resolve('data')
      : path.dirname(path.resolve(databasePath));
  return path.join(dataDir, DROPIN_IMPORT_FILENAME);
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const storageConfig = parseStorageEnv(process.env);
  const inputPath = resolveInputPath(process.argv, storageConfig.databasePath);

  if (!fs.existsSync(inputPath)) {
    throw new Error(`[DB Import Error] Import file not found: ${inputPath}`);
  }

  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `[DB Import Error] Failed to parse JSON from ${inputPath}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const { db } = openDatabase(storageConfig.databasePath);
  try {
    const result = importAzanMembers(db, payload, { dryRun });

    if (dryRun) {
      console.log(
        `[DB Import Dry-Run] Would override guild_id -> ${result.targetGuildId}: total=${result.totalCount}, insert=${result.insertedCount}, skipExisting=${result.skippedExistingCount}.`,
      );
      return;
    }

    console.log(
      `[DB Import Complete] guild_id=${result.targetGuildId}, total=${result.totalCount}, inserted=${result.insertedCount}, skippedExisting=${result.skippedExistingCount}.`,
    );
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
