import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { parseStorageEnv } from '../src/config/env.js';
import {
  DROPIN_IMPORT_FILENAME,
  exportAzanMembers,
} from '../src/storage/azan-members-transfer.js';
import { openDatabase } from '../src/storage/database.js';

function resolveOutputPath(argv, databasePath) {
  const idx = argv.indexOf('--out');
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
  const storageConfig = parseStorageEnv(process.env);
  const outputPath = resolveOutputPath(process.argv, storageConfig.databasePath);
  const { db } = openDatabase(storageConfig.databasePath);

  try {
    const bundle = exportAzanMembers(db);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');

    console.log(
      `[DB Export Complete] Exported ${bundle.count} azan_members row(s) to ${outputPath}`,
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
