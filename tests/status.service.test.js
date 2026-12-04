import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MessageFlags } from 'discord.js';
import interactionCreateEvent from '../src/events/interactionCreate.js';
import testCommand from '../src/commands/dev/test.js';
import statusCommand from '../src/commands/utility/status.js';
import { parseModeratorIds } from '../src/config/env.js';
import { buildErrorReplyPayload } from '../src/services/moderator-alert.service.js';
import {
  createStatusService,
  evaluateCommandEnvGuard,
  formatDatabaseStatus,
} from '../src/services/status.service.js';
import { openDatabase } from '../src/storage/database.js';
import { syncEnvToDatabase } from '../src/storage/env-sync.js';

const SAMPLE_ALADHAN_CONFIG = Object.freeze({
  baseUrl: 'https://api.aladhan.com/v1',
  city: 'Singapore',
  country: 'SG',
  method: 11,
  school: 0,
  timezone: 'Asia/Singapore',
});

describe('formatDatabaseStatus', () => {
  it('formats null, synced, mismatch, and skipped crosscheck states', () => {
    assert.equal(formatDatabaseStatus(null), 'Connected');
    assert.equal(formatDatabaseStatus(undefined), 'Connected');

    assert.equal(
      formatDatabaseStatus({
        status: 'synced',
        matchedColumns: ['guild_id', 'timezone'],
      }),
      'Connected — Database values match and are up to date with .env (guild_id, timezone)',
    );

    assert.equal(
      formatDatabaseStatus({
        status: 'mismatch',
        summary: 'audio_mode mismatch',
      }),
      'Connected — Out of sync with .env: audio_mode mismatch Suggested fix: Run "npm run db:override" to update the database to match .env, or update .env to match the database.',
    );

    assert.equal(
      formatDatabaseStatus({
        status: 'skipped',
      }),
      'Connected — .env crosscheck skipped (GUILD_ID not set in .env)',
    );
  });
});

describe('Status service health snapshots', () => {
  it('reports synced state with live :memory: DB, uptime, and ws.ping normalization', () => {
    const { db } = openDatabase(':memory:');
    try {
      const rawEnv = {
        GUILD_ID: '123456',
        AUDIO_MODE: 'long',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      };
      syncEnvToDatabase(db, rawEnv);

      const statusService = createStatusService({
        db,
        aladhanConfig: SAMPLE_ALADHAN_CONFIG,
        client: { uptime: 65_400, ws: { ping: 42 } },
        rawEnv,
      });

      const snapshot = statusService.getHealthSnapshot();
      assert.equal(snapshot.healthy, true);
      assert.equal(snapshot.schemaVersion, 2);
      assert.equal(snapshot.uptimeSeconds, 65);
      assert.equal(snapshot.wsPingMs, 42);
      assert.equal(
        snapshot.prayerProviderSummary,
        'Configured (AlAdhan API)',
      );
      assert.match(snapshot.databaseStatus, /^Connected/);
      assert.match(snapshot.databaseStatus, /Database values match and are up to date with \.env/);
      assert.equal(snapshot.envCrosscheck.status, 'synced');
    } finally {
      db.close();
    }
  });

  it('reports live mismatch and skipped states and normalizes ws.ping = -1 to null', () => {
    const { db } = openDatabase(':memory:');
    try {
      syncEnvToDatabase(db, {
        GUILD_ID: '123456',
        AUDIO_MODE: 'short',
      });

      const mismatchService = createStatusService({
        db,
        aladhanConfig: SAMPLE_ALADHAN_CONFIG,
        client: { uptime: 0, ws: { ping: -1 } },
        rawEnv: {
          GUILD_ID: '123456',
          AUDIO_MODE: 'long',
        },
      });

      const mismatchSnapshot = mismatchService.getHealthSnapshot();
      assert.equal(mismatchSnapshot.healthy, true);
      assert.equal(mismatchSnapshot.wsPingMs, null);
      assert.match(mismatchSnapshot.databaseStatus, /Connected — Out of sync with \.env:/);
      assert.match(mismatchSnapshot.databaseStatus, /audio_mode/);
      assert.equal(mismatchSnapshot.envCrosscheck.status, 'mismatch');

      const skippedService = createStatusService({
        db,
        aladhanConfig: SAMPLE_ALADHAN_CONFIG,
        client: { uptime: 1000, ws: { ping: 42 } },
        rawEnv: {},
      });
      const skippedSnapshot = skippedService.getHealthSnapshot();
      assert.equal(skippedSnapshot.healthy, true);
      assert.equal(
        skippedSnapshot.databaseStatus,
        'Connected — .env crosscheck skipped (GUILD_ID not set in .env)',
      );

      const plainService = createStatusService({
        db,
        client: { uptime: 1000, ws: { ping: 42 } },
      });
      const plainSnapshot = plainService.getHealthSnapshot();
      assert.equal(plainSnapshot.healthy, true);
      assert.equal(plainSnapshot.databaseStatus, 'Connected');
      assert.equal(plainSnapshot.prayerProviderSummary, 'Not configured');
      assert.equal(plainSnapshot.envCrosscheck, null);
    } finally {
      db.close();
    }
  });

  it('supports mock DB objects lacking isOpen and reports unhealthy after db.close()', () => {
    const mockDb = {
      prepare(sql) {
        if (sql.includes('SELECT 1')) {
          return { get: () => ({ ok: 1 }) };
        }
        if (sql.includes('schema_migrations')) {
          return { get: () => ({ version: 1 }) };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    const mockService = createStatusService({
      db: mockDb,
      aladhanConfig: SAMPLE_ALADHAN_CONFIG,
      client: { uptime: 5000, ws: { ping: 15 } },
    });
    const mockSnapshot = mockService.getHealthSnapshot();
    assert.equal(mockSnapshot.healthy, true);
    assert.equal(mockSnapshot.schemaVersion, 1);
    assert.equal(mockSnapshot.databaseStatus, 'Connected');

    const { db } = openDatabase(':memory:');
    db.close();

    const closedService = createStatusService({
      db,
      aladhanConfig: SAMPLE_ALADHAN_CONFIG,
      client: { uptime: 5000, ws: { ping: 15 } },
    });
    const closedSnapshot = closedService.getHealthSnapshot();
    assert.equal(closedSnapshot.healthy, false);
    assert.equal(closedSnapshot.schemaVersion, 0);
    assert.equal(closedSnapshot.databaseStatus, 'Disconnected / Error');
    assert.equal(closedSnapshot.envCrosscheck, null);
  });

  it('re-reads live env via envLoader on every health snapshot so .env edits are detected without restart', () => {
    const { db } = openDatabase(':memory:');
    try {
      let currentEnv = {
        GUILD_ID: '123456',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      };
      syncEnvToDatabase(db, currentEnv);

      const statusService = createStatusService({
        db,
        aladhanConfig: SAMPLE_ALADHAN_CONFIG,
        client: { uptime: 1000, ws: { ping: 20 } },
        envLoader: () => currentEnv,
      });

      assert.equal(statusService.getHealthSnapshot().envCrosscheck.status, 'synced');

      currentEnv = {
        GUILD_ID: '123456',
        ALADHAN_TIMEZONE: 'Asia/Tokyo',
      };

      const afterEdit = statusService.getHealthSnapshot();
      assert.equal(afterEdit.healthy, true);
      assert.equal(afterEdit.envCrosscheck.status, 'mismatch');
      assert.match(afterEdit.databaseStatus, /Out of sync with \.env:/);
      assert.match(afterEdit.databaseStatus, /timezone/);
    } finally {
      db.close();
    }
  });
});

describe('/status command handler', () => {
  it('replies with ephemeral message when statusService is unavailable', async () => {
    let replyPayload = null;
    const interaction = {
      client: {},
      async reply(payload) {
        replyPayload = payload;
      },
    };

    await statusCommand.execute(interaction);
    assert.equal(replyPayload.flags, MessageFlags.Ephemeral);
    assert.match(replyPayload.content, /unavailable/i);
  });

  it('replies with an ephemeral embed containing the Database field from statusService', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const rawEnv = {
        GUILD_ID: '123456',
        AUDIO_MODE: 'long',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      };
      syncEnvToDatabase(db, rawEnv);

      const statusService = createStatusService({
        db,
        aladhanConfig: SAMPLE_ALADHAN_CONFIG,
        client: { uptime: 3661_000, ws: { ping: 27 } },
        rawEnv,
      });

      let replyPayload = null;
      const interaction = {
        client: { services: { statusService } },
        async reply(payload) {
          replyPayload = payload;
        },
      };

      await statusCommand.execute(interaction);

      assert.equal(replyPayload.flags, MessageFlags.Ephemeral);
      assert.equal(replyPayload.embeds.length, 1);

      const embedJson = replyPayload.embeds[0].toJSON();
      assert.equal(embedJson.title, 'Azan Bot Health Status');
      assert.equal(embedJson.color, 0x2ecc71);

      const fieldsByName = new Map(embedJson.fields.map((f) => [f.name, f.value]));
      assert.equal(fieldsByName.get('Bot Status'), 'Online');
      assert.match(fieldsByName.get('Database'), /Connected — Database values match and are up to date with \.env/);
      assert.equal(fieldsByName.get('Schema Version'), 'v2');
      assert.equal(fieldsByName.get('WebSocket Ping'), '27 ms');
      assert.equal(fieldsByName.get('Prayer Provider'), 'Configured (AlAdhan API)');
    } finally {
      db.close();
    }
  });
});

describe('Command mismatch guard (interactionCreate & evaluateCommandEnvGuard)', () => {
  it('blocks non-exempt commands on .env mismatch while allowing /test and /status', async () => {
    const { db } = openDatabase(':memory:');
    try {
      syncEnvToDatabase(db, {
        GUILD_ID: '123456',
        ALADHAN_TIMEZONE: 'Asia/Singapore',
      });

      const statusService = createStatusService({
        db,
        aladhanConfig: SAMPLE_ALADHAN_CONFIG,
        client: { uptime: 1000, ws: { ping: 20 } },
        rawEnv: {
          GUILD_ID: '999999',
          ALADHAN_TIMEZONE: 'Asia/Singapore',
        },
      });

      assert.equal(evaluateCommandEnvGuard(statusService, 'test').allowed, true);
      assert.equal(evaluateCommandEnvGuard(statusService, 'status').allowed, true);

      const blockedGuard = evaluateCommandEnvGuard(statusService, 'list-azan-timings');
      assert.equal(blockedGuard.allowed, false);
      assert.match(blockedGuard.message, /\/list-azan-timings/);
      assert.match(blockedGuard.message, /npm run db:override/);

      let executedRestricted = false;
      let restrictedReply = null;
      let executedTest = false;

      const commands = new Map([
        [
          'list-azan-timings',
          {
            async execute() {
              executedRestricted = true;
            },
          },
        ],
        [
          'test',
          {
            async execute() {
              executedTest = true;
            },
          },
        ],
      ]);

      await interactionCreateEvent.execute({
        isChatInputCommand: () => true,
        commandName: 'list-azan-timings',
        client: { commands, services: { statusService } },
        async reply(payload) {
          restrictedReply = payload;
        },
      });

      assert.equal(executedRestricted, false);
      assert.equal(restrictedReply.flags, MessageFlags.Ephemeral);
      assert.match(restrictedReply.content, /do not match the database/);
      assert.match(restrictedReply.content, /npm run db:override/);

      await interactionCreateEvent.execute({
        isChatInputCommand: () => true,
        commandName: 'test',
        client: { commands, services: { statusService } },
        async reply() {},
      });

      assert.equal(executedTest, true);

      let statusReply = null;
      await statusCommand.execute({
        client: { services: { statusService } },
        async reply(payload) {
          statusReply = payload;
        },
      });
      const statusFields = new Map(
        statusReply.embeds[0].toJSON().fields.map((f) => [f.name, f.value]),
      );
      assert.equal(statusFields.get('Bot Status'), 'Mismatch (.env != DB)');
      assert.match(statusFields.get('Database'), /npm run db:override/);
    } finally {
      db.close();
    }
  });
});

describe('parseModeratorIds and moderator error alerts', () => {
  it('parses empty or comma-separated Discord snowflake IDs and rejects invalid values', () => {
    assert.deepEqual(parseModeratorIds({}), []);
    assert.deepEqual(parseModeratorIds({ MODERATOR_IDS: '  ,  ' }), []);
    assert.deepEqual(
      parseModeratorIds({
        MODERATOR_IDS: ' 111111111111111111, 222222222222222222 ,111111111111111111 ',
      }),
      ['111111111111111111', '222222222222222222'],
    );
    assert.throws(
      () => parseModeratorIds({ MODERATOR_IDS: '111111111111111111,not-a-snowflake' }),
      /\[Startup Config Error\].*MODERATOR_IDS/,
    );
  });

  it('hides guild_id, .env values, and DB values from Discord outputs while pinging moderators', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const dbGuildId = '111222333444555666';
      const envGuildId = '999888777666555444';
      const dbChannelId = '123123123123123123';
      const envChannelId = '456456456456456456';
      const modIds = ['777777777777777777', '888888888888888888'];

      db.prepare(
        'INSERT INTO guild_settings (guild_id, announcement_channel_id) VALUES (?, ?)',
      ).run(dbGuildId, dbChannelId);

      const statusService = createStatusService({
        db,
        aladhanConfig: {
          ...SAMPLE_ALADHAN_CONFIG,
          city: 'SecretCityName',
          timezone: 'Secret/Timezone',
        },
        client: { uptime: 15_000, ws: { ping: 20 } },
        rawEnv: {
          GUILD_ID: envGuildId,
          ANNOUNCEMENT_CHANNEL_ID: envChannelId,
        },
      });

      const snapshot = statusService.getHealthSnapshot();
      assert.equal(snapshot.healthy, true);
      assert.equal(snapshot.envCrosscheck.status, 'mismatch');
      assert.equal(snapshot.envCrosscheck.inSync, false);
      for (const secret of [
        dbGuildId,
        envGuildId,
        dbChannelId,
        envChannelId,
        'SecretCityName',
        'Secret/Timezone',
      ]) {
        assert.equal(snapshot.databaseStatus.includes(secret), false);
        assert.equal(snapshot.prayerProviderSummary.includes(secret), false);
      }

      const guard = evaluateCommandEnvGuard(statusService, 'list-azan-timings', modIds);
      assert.equal(guard.allowed, false);
      for (const secret of [dbGuildId, envGuildId, dbChannelId, envChannelId]) {
        assert.equal(guard.message.includes(secret), false);
        assert.equal(guard.payload.content.includes(secret), false);
      }
      assert.match(guard.payload.content, /<@777777777777777777> <@888888888888888888>/);
      assert.deepEqual(guard.payload.allowedMentions, { users: modIds });

      let statusReply = null;
      await statusCommand.execute({
        client: { services: { statusService, moderatorIds: modIds } },
        async reply(payload) {
          statusReply = payload;
        },
      });
      assert.match(statusReply.content, /<@777777777777777777> <@888888888888888888>/);
      assert.deepEqual(statusReply.allowedMentions, { users: modIds });

      let crashReply = null;
      const originalConsoleError = console.error;
      console.error = () => {};
      try {
        await interactionCreateEvent.execute({
          isChatInputCommand: () => true,
          commandName: 'test',
          replied: false,
          deferred: false,
          client: {
            commands: new Map([
              [
                'test',
                {
                  async execute() {
                    throw new Error('Simulated failure');
                  },
                },
              ],
            ]),
            services: { statusService, moderatorIds: modIds },
          },
          async reply(payload) {
            crashReply = payload;
          },
        });
      } finally {
        console.error = originalConsoleError;
      }

      assert.equal(crashReply.flags, MessageFlags.Ephemeral);
      assert.match(crashReply.content, /<@777777777777777777> <@888888888888888888>/);
      assert.deepEqual(crashReply.allowedMentions, { users: modIds });

      let testErrorReply = null;
      await testCommand.execute({
        inGuild: () => false,
        guildId: null,
        guild: null,
        options: { getString: () => null, getChannel: () => null },
        client: { services: { moderatorIds: modIds } },
        async reply(payload) {
          testErrorReply = payload;
        },
      });
      assert.equal(testErrorReply.flags, MessageFlags.Ephemeral);
      assert.match(testErrorReply.content, /<@777777777777777777> <@888888888888888888>/);
      assert.deepEqual(testErrorReply.allowedMentions, { users: modIds });

      const truncatedPayload = buildErrorReplyPayload('x'.repeat(2500), modIds);
      assert.equal(truncatedPayload.content.length <= 2000, true);
      assert.match(truncatedPayload.content, /<@777777777777777777>/);
    } finally {
      db.close();
    }
  });
});
