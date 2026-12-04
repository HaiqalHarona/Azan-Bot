import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openDatabase } from '../src/storage/database.js';
import {
  crosscheckEnvWithDatabase,
  overrideDatabaseWithEnv,
  syncEnvToDatabase,
} from '../src/storage/env-sync.js';

describe('Startup .env-to-database sync and crosscheck', () => {
  it('skips sync and writes no rows when GUILD_ID is missing, reporting invalid keys safely', () => {
    const { db } = openDatabase(':memory:');
    try {
      const noGuildResult = syncEnvToDatabase(db, {});
      assert.equal(noGuildResult.action, 'skipped');
      assert.equal(noGuildResult.status, 'skipped');
      assert.equal(noGuildResult.inSync, false);
      assert.equal(noGuildResult.guildId, null);
      assert.equal(noGuildResult.rowExists, false);
      assert.deepEqual(noGuildResult.pushedColumns, []);
      assert.deepEqual(noGuildResult.invalidEnvKeys, []);
      assert.match(noGuildResult.summary, /Skipped \.env crosscheck \(GUILD_ID is not set in \.env\)/);

      const countRow = db.prepare('SELECT COUNT(*) AS count FROM guild_settings').get();
      assert.equal(Number(countRow.count), 0);

      const invalidWithNoGuild = syncEnvToDatabase(db, {
        GUILD_ID: '   ',
        AUDIO_MODE: 'super-secret-value',
      });
      assert.equal(invalidWithNoGuild.action, 'skipped');
      assert.equal(invalidWithNoGuild.status, 'skipped');
      assert.equal(invalidWithNoGuild.invalidEnvKeys.length, 1);
      assert.equal(invalidWithNoGuild.invalidEnvKeys[0].envKey, 'AUDIO_MODE');
      assert.equal(invalidWithNoGuild.invalidEnvKeys[0].reason.includes('super-secret-value'), false);
      assert.equal(invalidWithNoGuild.summary.includes('super-secret-value'), false);
      assert.match(invalidWithNoGuild.summary, /AUDIO_MODE/);
    } finally {
      db.close();
    }
  });

  it('inserts a new guild_settings row on empty DB with normalized .env values and reports synced', () => {
    const { db } = openDatabase(':memory:');
    try {
      const rawEnv = {
        DISCORD_TOKEN: 'secret-bot-token-do-not-leak',
        GUILD_ID: ' 1234567890 ',
        AZAN_ENABLED: 'TRUE',
        AUDIO_MODE: ' Short ',
        ANNOUNCEMENT_CHANNEL_ID: '999888777',
        REMINDER_ENABLED: '1',
        REMINDER_MINUTES_BEFORE: '10',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      };

      const result = syncEnvToDatabase(db, rawEnv);
      assert.equal(result.action, 'inserted');
      assert.equal(result.status, 'synced');
      assert.equal(result.inSync, true);
      assert.equal(result.rowExists, true);
      assert.equal(result.guildId, '1234567890');
      assert.deepEqual(result.mismatches, []);
      assert.deepEqual(result.invalidEnvKeys, []);
      assert.match(result.summary, /Database values match and are up to date with \.env/);
      assert.equal(result.summary.includes('secret-bot-token-do-not-leak'), false);

      const row = db
        .prepare('SELECT * FROM guild_settings WHERE guild_id = ?')
        .get('1234567890');
      assert.equal(row.azan_enabled, 1);
      assert.equal(row.audio_mode, 'short');
      assert.equal(row.announcement_channel_id, '999888777');
      assert.equal(row.reminder_enabled, 1);
      assert.equal(row.reminder_minutes_before, 10);
      assert.equal(row.timezone, 'Asia/Singapore');
    } finally {
      db.close();
    }
  });

  it('fills NULL announcement_channel_id on existing row without overwriting other columns', () => {
    const { db } = openDatabase(':memory:');
    try {
      db.prepare(
        `INSERT INTO guild_settings (
          guild_id, azan_enabled, audio_mode, announcement_channel_id,
          reminder_enabled, reminder_minutes_before, timezone
        ) VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      ).run('guild-null-chan', 0, 'chime', 1, 20, 'UTC');

      const result = syncEnvToDatabase(db, {
        GUILD_ID: 'guild-null-chan',
        ANNOUNCEMENT_CHANNEL_ID: '555666777',
        AUDIO_MODE: 'long',
        TIMEZONE: 'Asia/Singapore',
      });

      assert.equal(result.action, 'updated_missing');
      assert.deepEqual(result.pushedColumns, ['announcement_channel_id']);
      assert.equal(result.status, 'mismatch');
      assert.equal(result.inSync, false);
      assert.equal(result.matchedColumns.includes('announcement_channel_id'), true);

      const row = db
        .prepare('SELECT * FROM guild_settings WHERE guild_id = ?')
        .get('guild-null-chan');
      assert.equal(row.announcement_channel_id, '555666777');
      assert.equal(row.audio_mode, 'chime');
      assert.equal(row.timezone, 'UTC');
      assert.equal(row.azan_enabled, 0);
      assert.equal(row.reminder_enabled, 1);
      assert.equal(row.reminder_minutes_before, 20);
    } finally {
      db.close();
    }
  });

  it('preserves existing differing DB values without overwriting and reports all mismatches', () => {
    const { db } = openDatabase(':memory:');
    try {
      db.prepare(
        `INSERT INTO guild_settings (
          guild_id, azan_enabled, audio_mode, announcement_channel_id,
          reminder_enabled, reminder_minutes_before, timezone
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run('guild-existing', 0, 'short', '111222333', 1, 30, 'UTC');

      const result = syncEnvToDatabase(db, {
        GUILD_ID: 'guild-existing',
        AZAN_ENABLED: 'true',
        AUDIO_MODE: 'long',
        ANNOUNCEMENT_CHANNEL_ID: '999000111',
        REMINDER_ENABLED: '0',
        REMINDER_MINUTES_BEFORE: '15',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      });

      assert.equal(result.action, 'unchanged');
      assert.deepEqual(result.pushedColumns, []);
      assert.equal(result.status, 'mismatch');
      assert.equal(result.inSync, false);
      assert.equal(result.rowExists, true);

      const row = db
        .prepare('SELECT * FROM guild_settings WHERE guild_id = ?')
        .get('guild-existing');
      assert.equal(row.azan_enabled, 0);
      assert.equal(row.audio_mode, 'short');
      assert.equal(row.announcement_channel_id, '111222333');
      assert.equal(row.reminder_enabled, 1);
      assert.equal(row.reminder_minutes_before, 30);
      assert.equal(row.timezone, 'UTC');

      const mismatchColumns = new Set(result.mismatches.map((m) => m.column));
      assert.deepEqual(mismatchColumns, new Set([
        'azan_enabled',
        'audio_mode',
        'announcement_channel_id',
        'reminder_enabled',
        'reminder_minutes_before',
        'timezone',
      ]));

      const audioMismatch = result.mismatches.find((m) => m.column === 'audio_mode');
      assert.deepEqual(audioMismatch, {
        column: 'audio_mode',
        envKey: 'AUDIO_MODE',
        dbValue: 'short',
        envValue: 'long',
      });
    } finally {
      db.close();
    }
  });

  it('rejects invalid .env values without writing invalid data or leaking raw values in reasons', () => {
    const { db } = openDatabase(':memory:');
    try {
      const secretMode = 'invalid-secret-mode-123';
      const secretZone = 'Invalid/SecretZone';
      const result = syncEnvToDatabase(db, {
        GUILD_ID: 'guild-invalid',
        AUDIO_MODE: secretMode,
        REMINDER_MINUTES_BEFORE: '-5',
        AZAN_ENABLED: 'maybe',
        REMINDER_ENABLED: 'nah',
        TIMEZONE: secretZone,
      });

      assert.equal(result.action, 'inserted');
      assert.equal(result.status, 'mismatch');
      assert.equal(result.inSync, false);

      const invalidKeys = new Set(result.invalidEnvKeys.map((entry) => entry.envKey));
      assert.deepEqual(
        invalidKeys,
        new Set([
          'AUDIO_MODE',
          'REMINDER_MINUTES_BEFORE',
          'AZAN_ENABLED',
          'REMINDER_ENABLED',
          'TIMEZONE',
        ]),
      );

      for (const entry of result.invalidEnvKeys) {
        assert.equal(entry.reason.includes(secretMode), false);
        assert.equal(entry.reason.includes(secretZone), false);
        assert.equal(entry.reason.includes('-5'), false);
        assert.equal(entry.reason.includes('maybe'), false);
        assert.equal(entry.reason.includes('nah'), false);
      }
      assert.equal(result.summary.includes(secretMode), false);
      assert.equal(result.summary.includes(secretZone), false);

      const row = db
        .prepare('SELECT * FROM guild_settings WHERE guild_id = ?')
        .get('guild-invalid');
      assert.equal(row.audio_mode, 'long');
      assert.equal(row.reminder_minutes_before, 15);
      assert.equal(row.azan_enabled, 1);
      assert.equal(row.reminder_enabled, 0);
      assert.equal(row.timezone, 'Asia/Singapore');
    } finally {
      db.close();
    }
  });

  it('gives TIMEZONE precedence over ALADHAN_TIMEZONE and does not fall back when TIMEZONE is invalid', () => {
    const { db: db1 } = openDatabase(':memory:');
    try {
      const synced = syncEnvToDatabase(db1, {
        GUILD_ID: 'guild-tz-1',
        TIMEZONE: 'Asia/Kuala_Lumpur',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      });
      assert.equal(synced.status, 'synced');
      const row1 = db1.prepare('SELECT timezone FROM guild_settings WHERE guild_id = ?').get('guild-tz-1');
      assert.equal(row1.timezone, 'Asia/Kuala_Lumpur');
    } finally {
      db1.close();
    }

    const { db: db2 } = openDatabase(':memory:');
    try {
      const invalidTz = syncEnvToDatabase(db2, {
        GUILD_ID: 'guild-tz-2',
        TIMEZONE: 'Invalid/Zone',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      });
      assert.equal(invalidTz.status, 'mismatch');
      assert.equal(invalidTz.inSync, false);
      assert.deepEqual(
        invalidTz.invalidEnvKeys.map((k) => k.envKey),
        ['TIMEZONE'],
      );
      const row2 = db2.prepare('SELECT timezone FROM guild_settings WHERE guild_id = ?').get('guild-tz-2');
      assert.equal(row2.timezone, 'Asia/Singapore');
    } finally {
      db2.close();
    }
  });

  it('keeps only one row in guild_settings when GUILD_ID changes in .env and reports guild_id mismatch', () => {
    const { db } = openDatabase(':memory:');
    try {
      const initial = syncEnvToDatabase(db, {
        GUILD_ID: '796755539245531177',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      });
      assert.equal(initial.action, 'inserted');
      assert.equal(initial.status, 'synced');

      const changedGuild = syncEnvToDatabase(db, {
        GUILD_ID: '7',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      });
      assert.equal(changedGuild.action, 'unchanged');
      assert.deepEqual(changedGuild.pushedColumns, []);
      assert.equal(changedGuild.status, 'mismatch');
      assert.equal(changedGuild.inSync, false);
      assert.deepEqual(changedGuild.mismatches, [
        {
          column: 'guild_id',
          envKey: 'GUILD_ID',
          dbValue: '796755539245531177',
          envValue: '7',
        },
      ]);

      const countRow = db.prepare('SELECT COUNT(*) AS count FROM guild_settings').get();
      assert.equal(Number(countRow.count), 1);
    } finally {
      db.close();
    }
  });

  it('crosscheckEnvWithDatabase is read-only when row does not exist and rejects closed DB', () => {
    const { db } = openDatabase(':memory:');
    try {
      const check = crosscheckEnvWithDatabase(db, { GUILD_ID: 'missing-guild' });
      assert.equal(check.status, 'mismatch');
      assert.equal(check.inSync, false);
      assert.equal(check.rowExists, false);
      assert.deepEqual(check.mismatches, [
        {
          column: 'guild_id',
          envKey: 'GUILD_ID',
          dbValue: null,
          envValue: 'missing-guild',
        },
      ]);

      const countRow = db.prepare('SELECT COUNT(*) AS count FROM guild_settings').get();
      assert.equal(Number(countRow.count), 0);
    } finally {
      db.close();
    }

    assert.throws(() => crosscheckEnvWithDatabase(db, {}), /\[Storage Error\]/);
  });
});

describe('overrideDatabaseWithEnv (QOL DB override & member migration)', () => {
  it('overrides guild_settings and migrates azan_members composite keys without PK collision', () => {
    const { db } = openDatabase(':memory:');
    try {
      syncEnvToDatabase(db, {
        GUILD_ID: '111',
        AUDIO_MODE: 'short',
        ALADHAN_TIMEZONE: 'UTC',
      });

      db.prepare("INSERT INTO azan_members (guild_id, user_id, added_by) VALUES ('111', 'user-1', 'admin')").run();
      db.prepare("INSERT INTO azan_members (guild_id, user_id, added_by) VALUES ('111', 'user-2', 'admin')").run();
      // Pre-existing duplicate user-1 under target guild_id to verify PK-safe migration
      db.prepare("INSERT INTO azan_members (guild_id, user_id, added_by) VALUES ('222', 'user-1', 'manual')").run();

      const nextEnv = {
        GUILD_ID: '222',
        AUDIO_MODE: 'long',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      };

      const dryResult = overrideDatabaseWithEnv(db, nextEnv, { dryRun: true });
      assert.equal(dryResult.action, 'dry_run');
      assert.equal(dryResult.dryRun, true);
      assert.equal(dryResult.migratedMembersCount, 2);
      assert.equal(dryResult.status, 'mismatch');

      const applied = overrideDatabaseWithEnv(db, nextEnv);
      assert.equal(applied.action, 'updated');
      assert.equal(applied.dryRun, false);
      assert.equal(applied.previousGuildId, '111');
      assert.equal(applied.targetGuildId, '222');
      assert.equal(applied.migratedMembersCount, 2);
      assert.equal(applied.status, 'synced');
      assert.equal(applied.inSync, true);

      const settingsRows = db.prepare('SELECT * FROM guild_settings').all();
      assert.equal(settingsRows.length, 1);
      assert.equal(settingsRows[0].guild_id, '222');
      assert.equal(settingsRows[0].audio_mode, 'long');
      assert.equal(settingsRows[0].timezone, 'Asia/Singapore');

      const memberRows = db
        .prepare('SELECT guild_id, user_id FROM azan_members ORDER BY user_id ASC')
        .all();
      assert.deepEqual(
        memberRows.map((r) => ({ guild_id: r.guild_id, user_id: r.user_id })),
        [
          { guild_id: '222', user_id: 'user-1' },
          { guild_id: '222', user_id: 'user-2' },
        ],
      );
    } finally {
      db.close();
    }
  });

  it('inserts guild_settings if DB is empty and rejects missing GUILD_ID or invalid .env values', () => {
    const { db } = openDatabase(':memory:');
    try {
      assert.throws(() => overrideDatabaseWithEnv(db, {}), /\[DB Override Error\].*GUILD_ID/);
      assert.throws(
        () => overrideDatabaseWithEnv(db, { GUILD_ID: '222', AUDIO_MODE: 'invalid-mode' }),
        /\[DB Override Error\].*AUDIO_MODE/,
      );

      const countRow = db.prepare('SELECT COUNT(*) AS count FROM guild_settings').get();
      assert.equal(Number(countRow.count), 0);

      const inserted = overrideDatabaseWithEnv(db, {
        GUILD_ID: '222',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      });
      assert.equal(inserted.action, 'inserted');
      assert.equal(inserted.status, 'synced');
    } finally {
      db.close();
    }
  });
});
