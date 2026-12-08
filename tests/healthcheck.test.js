import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runHealthcheck } from '../scripts/healthcheck.js';
import { openDatabase } from '../src/storage/database.js';

describe('Docker container healthcheck script (scripts/healthcheck.js)', () => {
  it('validates env parameters and verifies read-only SQLite connectivity', () => {
    assert.throws(() => runHealthcheck({}), /\[Startup Config Error\]/);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azan-health-'));
    const dbPath = path.join(tempDir, 'azan-bot.db');
    const baseEnv = {
      PRAYER_PROVIDER: 'prayertimes_sg',
      PRAYERTIMES_SG_BASE_URL: 'https://api.prayertimes.sg',
      TIMEZONE: 'Asia/Singapore',
      AUDIO_VOLUME: '2.5',
      DATABASE_PATH: dbPath,
    };

    try {
      assert.throws(() => runHealthcheck(baseEnv), /\[Healthcheck Error\].*not found/);

      const { db } = openDatabase(dbPath);
      db.close();

      const res = runHealthcheck(baseEnv);
      assert.equal(res.ok, true);
      assert.equal(res.databasePath, path.resolve(dbPath));
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
