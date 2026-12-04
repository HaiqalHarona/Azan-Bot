import 'dotenv/config';
import { parseStorageEnv } from '../src/config/env.js';
import { openDatabase } from '../src/storage/database.js';
import { overrideDatabaseWithEnv } from '../src/storage/env-sync.js';

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const storageConfig = parseStorageEnv(process.env);
  const { db } = openDatabase(storageConfig.databasePath);

  try {
    const result = overrideDatabaseWithEnv(db, process.env, { dryRun });

    if (dryRun) {
      console.log(
        `[DB Override Dry-Run] Would update guild_settings (${result.previousGuildId ?? 'none'} -> ${result.targetGuildId}) columns: ${result.updatedColumns.join(', ')}; azan_members to migrate: ${result.migratedMembersCount}.`,
      );
      return;
    }

    console.log(
      `[DB Override Complete] action=${result.action}, guild=${result.targetGuildId}, migratedMembers=${result.migratedMembersCount}. ${result.summary}`,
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
