import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import statusCommand from '../src/commands/utility/status.js';
import { createStatusService } from '../src/services/status.service.js';
import { openDatabase } from '../src/storage/database.js';
import { syncEnvToDatabase } from '../src/storage/env-sync.js';

describe('Challenger regression: .env-to-DB boundary & /status embed probes', () => {
  it('normalizes whitespace/uppercase AUDIO_MODE and safely rejects SQL-like payloads', () => {
    const { db: db1 } = openDatabase(':memory:');
    try {
      const ok = syncEnvToDatabase(db1, { GUILD_ID: 'g-mode-1', AUDIO_MODE: ' SHORT ' });
      assert.equal(ok.status, 'synced');
      assert.equal(ok.inSync, true);
    } finally {
      db1.close();
    }

    const { db: db2 } = openDatabase(':memory:');
    try {
      const injected = syncEnvToDatabase(db2, {
        GUILD_ID: 'g-mode-2',
        AUDIO_MODE: 'long; DROP TABLE guild_settings;',
      });
      assert.equal(injected.status, 'mismatch');
      assert.equal(injected.invalidEnvKeys[0]?.envKey, 'AUDIO_MODE');
      assert.equal(injected.summary.includes('DROP TABLE'), false);

      const tableRow = db2
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'guild_settings'")
        .get();
      assert.equal(tableRow?.name, 'guild_settings');
    } finally {
      db2.close();
    }
  });

  it('handles REMINDER_MINUTES_BEFORE 0 and rejects floats, negatives, and scientific notation', () => {
    const { db: dbZero } = openDatabase(':memory:');
    try {
      const zero = syncEnvToDatabase(dbZero, { GUILD_ID: 'g-rem-0', REMINDER_MINUTES_BEFORE: '0' });
      assert.equal(zero.status, 'synced');
    } finally {
      dbZero.close();
    }

    for (const bad of ['15.5', '-1', '1e2']) {
      const { db } = openDatabase(':memory:');
      try {
        const res = syncEnvToDatabase(db, {
          GUILD_ID: `g-rem-${bad}`,
          REMINDER_MINUTES_BEFORE: bad,
        });
        assert.equal(res.status, 'mismatch');
        assert.equal(res.invalidEnvKeys[0]?.envKey, 'REMINDER_MINUTES_BEFORE');
      } finally {
        db.close();
      }
    }
  });

  it('rejects REMINDER_MINUTES_BEFORE values exceeding MAX_SAFE_INTEGER without crashing or storing SQLite REAL', () => {
    for (const overflow of ['9007199254740992', '999999999999999999999', '9'.repeat(309)]) {
      const { db } = openDatabase(':memory:');
      try {
        const gid = `g-overflow-${overflow.length}`;
        const res = syncEnvToDatabase(db, {
          GUILD_ID: gid,
          REMINDER_MINUTES_BEFORE: overflow,
        });
        assert.equal(res.status, 'mismatch');
        assert.equal(res.inSync, false);
        assert.equal(res.invalidEnvKeys[0]?.envKey, 'REMINDER_MINUTES_BEFORE');

        const row = db
          .prepare(
            'SELECT reminder_minutes_before, typeof(reminder_minutes_before) AS sqlType FROM guild_settings WHERE guild_id = ?',
          )
          .get(gid);
        assert.equal(row.reminder_minutes_before, 15);
        assert.equal(row.sqlType, 'integer');
      } finally {
        db.close();
      }
    }
  });

  it('reflects idempotent sync, SQL mismatch, and SQL re-alignment immediately in statusService', () => {
    const { db } = openDatabase(':memory:');
    try {
      const rawEnv = {
        GUILD_ID: 'g-live',
        AZAN_ENABLED: 'TRUE',
        REMINDER_ENABLED: 'False',
        AUDIO_MODE: 'long',
        ALADHAN_TIMEZONE: '  Asia/Singapore  ',
      };

      assert.equal(syncEnvToDatabase(db, rawEnv).action, 'inserted');
      assert.equal(syncEnvToDatabase(db, rawEnv).action, 'unchanged');

      const statusService = createStatusService({
        db,
        aladhanConfig: { city: 'Singapore', country: 'SG', method: 11, timezone: 'Asia/Singapore' },
        client: { uptime: 10_000, ws: { ping: 25 } },
        rawEnv,
      });

      assert.equal(statusService.getHealthSnapshot().envCrosscheck.status, 'synced');

      db.prepare("UPDATE guild_settings SET timezone = 'UTC' WHERE guild_id = 'g-live'").run();
      const mismatched = statusService.getHealthSnapshot();
      assert.equal(mismatched.envCrosscheck.status, 'mismatch');
      assert.match(mismatched.databaseStatus, /timezone/);

      db.prepare("UPDATE guild_settings SET timezone = 'Asia/Singapore' WHERE guild_id = 'g-live'").run();
      assert.equal(statusService.getHealthSnapshot().envCrosscheck.status, 'synced');
    } finally {
      db.close();
    }
  });

  it('keeps >1024-char .env/DB secrets out of /status and truncates oversized snapshot fields without RangeError', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const longGuild = 'g'.repeat(600);
      const longChannel = 'c'.repeat(1200);
      const longTimezone = 't'.repeat(1200);
      db.prepare(
        "INSERT INTO guild_settings (guild_id, announcement_channel_id) VALUES (?, 'short')",
      ).run(longGuild);

      const statusService = createStatusService({
        db,
        aladhanConfig: { city: 'Singapore', country: 'SG', method: 11, timezone: longTimezone },
        client: { uptime: 60_000, ws: { ping: 12 } },
        rawEnv: {
          GUILD_ID: longGuild,
          ANNOUNCEMENT_CHANNEL_ID: longChannel,
        },
      });

      const snapshot = statusService.getHealthSnapshot();
      assert.equal(snapshot.databaseStatus.includes(longGuild), false);
      assert.equal(snapshot.databaseStatus.includes(longChannel), false);
      assert.equal(snapshot.prayerProviderSummary.includes(longTimezone), false);

      let replyPayload = null;
      await statusCommand.execute({
        client: { services: { statusService } },
        async reply(payload) {
          replyPayload = payload;
        },
      });

      const fields = replyPayload.embeds[0].toJSON().fields;
      for (const field of fields) {
        assert.equal(field.value.length <= 1024, true);
        assert.equal(field.value.includes(longGuild), false);
        assert.equal(field.value.includes(longChannel), false);
        assert.equal(field.value.includes(longTimezone), false);
      }

      let truncatedReply = null;
      await statusCommand.execute({
        client: {
          services: {
            statusService: {
              getHealthSnapshot: () => ({
                healthy: false,
                botStatus: 'Degraded',
                databaseStatus: 'd'.repeat(1500),
                schemaVersion: 2,
                uptimeSeconds: 10,
                wsPingMs: 5,
                prayerProviderSummary: 'p'.repeat(1500),
                envCrosscheck: { status: 'mismatch', inSync: false },
              }),
            },
          },
        },
        async reply(payload) {
          truncatedReply = payload;
        },
      });

      for (const field of truncatedReply.embeds[0].toJSON().fields) {
        assert.equal(field.value.length <= 1024, true);
      }
    } finally {
      db.close();
    }
  });
});
