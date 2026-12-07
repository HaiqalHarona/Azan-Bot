import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { VoiceConnectionStatus } from '@discordjs/voice';
import { ChannelType, Events, PermissionFlagsBits } from 'discord.js';
import voiceStateUpdateEvent from '../src/events/voiceStateUpdate.js';
import {
  createAzanDispatcherService,
  selectTargetVoiceChannel,
} from '../src/services/azan-dispatcher.service.js';
import { createAzanListService } from '../src/services/azan-list.service.js';
import { createGuildSettingsService } from '../src/services/guild-settings.service.js';
import { createSchedulerService } from '../src/services/scheduler.service.js';
import {
  buildChimePcmBuffer,
  destroyAllConnections,
  leaveGuildVoice,
  playTestAudio,
  resolveAzanAudioResource,
  resolveTestAudioResource,
} from '../src/services/voice.service.js';
import { createAzanMembersRepo } from '../src/storage/azan-members.repo.js';
import { openDatabase } from '../src/storage/database.js';
import { createGuildSettingsRepo } from '../src/storage/guild-settings.repo.js';
import { createPrayerCacheRepo } from '../src/storage/prayer-cache.repo.js';
import { shiftIsoDate } from '../src/utils/time.js';

const GUILD_ID = '111222333444555666';
const USER_1 = '222333444555666777';
const USER_2 = '333444555666777888';
const USER_3 = '444555666777888999';
const HUMAN_EXTRA = '555666777888999000';
const ENV_CHAN_ID = '666777888999000111';
const DB_CHAN_ID = '777888999000111222';

function makeVoiceChannel({
  id,
  type = ChannelType.GuildVoice,
  rawPosition = 0,
  members = [],
  canConnect = true,
  canSpeak = true,
}) {
  const memberMap = new Map(
    members.map((m) => [
      m.id,
      {
        id: m.id,
        user: { id: m.id, bot: Boolean(m.bot) },
      },
    ]),
  );

  return {
    id,
    type,
    rawPosition,
    members: memberMap,
    permissionsFor(_me) {
      return {
        has(perm) {
          const check = (p) => {
            if (p === PermissionFlagsBits.Connect) {
              return canConnect;
            }
            if (p === PermissionFlagsBits.Speak) {
              return canSpeak;
            }
            return true;
          };
          if (Array.isArray(perm)) {
            return perm.every(check);
          }
          return check(perm);
        },
      };
    },
  };
}

function makeMockGuild({
  id = GUILD_ID,
  afkChannelId = null,
  voiceChannels = [],
  textChannels = [],
} = {}) {
  const channelEntries = [...voiceChannels, ...textChannels].map((ch) => [ch.id, ch]);
  return {
    id,
    afkChannelId,
    voiceAdapterCreator: () => ({ sendPayload: () => true, destroy: () => {} }),
    members: { me: { id: '999000111222333444' } },
    channels: {
      cache: new Map(channelEntries),
    },
  };
}

function makePrayerEntry(date, overrides = {}) {
  return {
    date,
    hijriDate: '1 Rajab 1448H',
    times: {
      subuh: '05:30',
      syuruk: '06:50',
      zohor: '13:00',
      asar: '16:20',
      maghrib: '19:00',
      isyak: '20:15',
      ...overrides,
    },
  };
}

function cleanupAudioResource(resolved) {
  const stream = resolved?.resource?.playStream;
  if (stream && typeof stream.on === 'function') {
    stream.on('error', () => {});
    if (typeof stream.destroy === 'function') {
      stream.destroy();
    }
  }
}

describe('Voice service multi-mode resolution & cleanup (src/services/voice.service.js)', () => {
  it('preserves existing test audio exports and resolves long/short/chime files or PCM fallback', () => {
    assert.equal(typeof playTestAudio, 'function');
    assert.ok(buildChimePcmBuffer().length > 0);
    const testRes = resolveTestAudioResource(2.5);
    assert.ok(testRes.label && testRes.resource);
    cleanupAudioResource(testRes);

    const tempAudioDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azan-audio-'));
    const emptyAudioDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azan-audio-empty-'));

    try {
      fs.writeFileSync(path.join(tempAudioDir, 'azan-long.mp3'), Buffer.alloc(16));
      fs.writeFileSync(path.join(tempAudioDir, 'azan-short.wav'), Buffer.alloc(16));
      fs.writeFileSync(path.join(tempAudioDir, 'chime.mp3'), Buffer.alloc(16));

      const longRes = resolveAzanAudioResource('long', tempAudioDir, 2.5);
      assert.equal(longRes.mode, 'long');
      assert.equal(longRes.label, 'azan-long.mp3');
      assert.equal(longRes.fallback, false);
      assert.ok(longRes.resource);
      cleanupAudioResource(longRes);

      const shortRes = resolveAzanAudioResource('short', tempAudioDir, 2.5);
      assert.equal(shortRes.mode, 'short');
      assert.equal(shortRes.label, 'azan-short.wav');
      assert.equal(shortRes.fallback, false);
      cleanupAudioResource(shortRes);

      const chimeRes = resolveAzanAudioResource('CHIME', tempAudioDir, 2.5);
      assert.equal(chimeRes.mode, 'chime');
      assert.equal(chimeRes.label, 'chime.mp3');
      assert.equal(chimeRes.fallback, false);
      cleanupAudioResource(chimeRes);

      const originalWarn = console.warn;
      console.warn = () => {};
      try {
        for (const mode of ['long', 'short', 'chime']) {
          const fallbackRes = resolveAzanAudioResource(mode, emptyAudioDir, 2.5);
          assert.equal(fallbackRes.mode, mode);
          assert.equal(fallbackRes.fallback, true);
          assert.equal(fallbackRes.label, `synthesized-${mode}-chime (PCM)`);
          assert.ok(fallbackRes.resource);
          cleanupAudioResource(fallbackRes);
        }
      } finally {
        console.warn = originalWarn;
      }

      assert.throws(() => resolveAzanAudioResource('invalid', emptyAudioDir), /\[Voice Error\]/);
      assert.equal(leaveGuildVoice(GUILD_ID), false);
      assert.equal(destroyAllConnections(), 0);
    } finally {
      fs.rmSync(tempAudioDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      fs.rmSync(emptyAudioDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});

describe('Empty-VC auto-leave event (src/events/voiceStateUpdate.js)', () => {
  it('disconnects when last human leaves and keeps connection while humans remain', async () => {
    assert.equal(voiceStateUpdateEvent.name, Events.VoiceStateUpdate);
    assert.equal(typeof voiceStateUpdateEvent.execute, 'function');

    const vcId = '8001';
    const otherVcId = '8002';

    const createDeps = (channelId, status = VoiceConnectionStatus.Ready) => {
      const leftGuilds = [];
      return {
        leftGuilds,
        deps: {
          getVoiceConnection: () =>
            channelId === null
              ? undefined
              : {
                  state: { status },
                  joinConfig: { channelId },
                },
          leaveGuildVoice: (gid) => {
            leftGuilds.push(gid);
            return true;
          },
        },
      };
    };

    // Empty VC (only bots remain) -> disconnects
    const emptyChannel = makeVoiceChannel({
      id: vcId,
      members: [{ id: 'bot-1', bot: true }],
    });
    const emptyGuild = makeMockGuild({ voiceChannels: [emptyChannel] });
    const emptyHarness = createDeps(vcId);

    const emptyResult = await voiceStateUpdateEvent.execute(
      { guild: emptyGuild, channelId: vcId },
      { guild: emptyGuild, channelId: null, member: { user: { bot: false } } },
      emptyHarness.deps,
    );
    assert.equal(emptyResult.action, 'disconnected_empty_vc');
    assert.deepEqual(emptyHarness.leftGuilds, [GUILD_ID]);

    // Human remains -> keeps connection
    const activeChannel = makeVoiceChannel({
      id: vcId,
      members: [
        { id: 'bot-1', bot: true },
        { id: USER_1, bot: false },
      ],
    });
    const activeGuild = makeMockGuild({ voiceChannels: [activeChannel] });
    const activeHarness = createDeps(vcId);

    const activeResult = await voiceStateUpdateEvent.execute(
      { guild: activeGuild, channelId: vcId },
      { guild: activeGuild, channelId: null, member: { user: { bot: false } } },
      activeHarness.deps,
    );
    assert.equal(activeResult.action, 'kept_connection');
    assert.equal(activeResult.humanCount, 1);
    assert.deepEqual(activeHarness.leftGuilds, []);

    // Ignores unrelated channel, destroyed connection, bot join, and missing channel cleanly
    const otherHarness = createDeps(vcId);
    const otherResult = await voiceStateUpdateEvent.execute(
      { guild: activeGuild, channelId: otherVcId },
      { guild: activeGuild, channelId: null },
      otherHarness.deps,
    );
    assert.equal(otherResult.action, 'ignored_other_channel');
    assert.deepEqual(otherHarness.leftGuilds, []);

    const destroyedHarness = createDeps(vcId, VoiceConnectionStatus.Destroyed);
    const destroyedResult = await voiceStateUpdateEvent.execute(
      { guild: activeGuild, channelId: vcId },
      { guild: activeGuild, channelId: null },
      destroyedHarness.deps,
    );
    assert.equal(destroyedResult.action, 'ignored_no_connection');

    const botJoinHarness = createDeps(vcId);
    const botJoinResult = await voiceStateUpdateEvent.execute(
      { guild: activeGuild, channelId: null },
      { guild: activeGuild, channelId: vcId, member: { user: { bot: true } } },
      botJoinHarness.deps,
    );
    assert.equal(botJoinResult.action, 'ignored_bot_join');

    const missingChanGuild = makeMockGuild({ voiceChannels: [] });
    const missingChanHarness = createDeps(vcId);
    const missingChanResult = await voiceStateUpdateEvent.execute(
      { guild: missingChanGuild, channelId: vcId },
      { guild: missingChanGuild, channelId: null },
      missingChanHarness.deps,
    );
    assert.equal(missingChanResult.action, 'disconnected_missing_channel');
    assert.deepEqual(missingChanHarness.leftGuilds, [GUILD_ID]);
  });
});

describe('Multi-VC Option A selection (selectTargetVoiceChannel)', () => {
  it('applies majority vote, humanCount/rawPosition/id tie-breakers, AFK/perm filters, and splitDetected', () => {
    const enrolled = [USER_1, USER_2, USER_3];

    // Majority vote: vc-2 has 2 enrolled vs vc-1 has 1 enrolled + extra humans -> vc-2 wins + splitDetected
    const vc1 = makeVoiceChannel({
      id: '100',
      rawPosition: 0,
      members: [
        { id: USER_1, bot: false },
        { id: HUMAN_EXTRA, bot: false },
        { id: '9001', bot: false },
      ],
    });
    const vc2 = makeVoiceChannel({
      id: '200',
      rawPosition: 1,
      members: [
        { id: USER_2, bot: false },
        { id: USER_3, bot: false },
      ],
    });
    const guildMajority = makeMockGuild({ voiceChannels: [vc1, vc2] });
    const majorityRes = selectTargetVoiceChannel(guildMajority, enrolled);
    assert.equal(majorityRes.targetChannel.id, '200');
    assert.equal(majorityRes.enrolledCount, 2);
    assert.equal(majorityRes.splitDetected, true);

    // Tie-breaker 1: equal enrolled count (1 each) -> highest non-bot humanCount wins
    const vcTieA = makeVoiceChannel({
      id: '100',
      rawPosition: 0,
      members: [{ id: USER_1, bot: false }, { id: 'bot-1', bot: true }],
    });
    const vcTieB = makeVoiceChannel({
      id: '200',
      rawPosition: 3,
      members: [
        { id: USER_2, bot: false },
        { id: HUMAN_EXTRA, bot: false },
      ],
    });
    const tieHumanRes = selectTargetVoiceChannel(
      makeMockGuild({ voiceChannels: [vcTieA, vcTieB] }),
      enrolled,
    );
    assert.equal(tieHumanRes.targetChannel.id, '200');

    // Tie-breaker 2: equal enrolled (1) & humanCount (1) -> lowest rawPosition wins
    const vcPosHigh = makeVoiceChannel({
      id: '100',
      rawPosition: 5,
      members: [{ id: USER_1, bot: false }],
    });
    const vcPosLow = makeVoiceChannel({
      id: '200',
      rawPosition: 1,
      type: ChannelType.GuildStageVoice,
      members: [{ id: USER_2, bot: false }],
    });
    const tiePosRes = selectTargetVoiceChannel(
      makeMockGuild({ voiceChannels: [vcPosHigh, vcPosLow] }),
      enrolled,
    );
    assert.equal(tiePosRes.targetChannel.id, '200');

    // Tie-breaker 3: equal enrolled, humanCount, rawPosition -> lexicographically smallest channel.id
    const vcIdB = makeVoiceChannel({
      id: '200',
      rawPosition: 1,
      members: [{ id: USER_1, bot: false }],
    });
    const vcIdA = makeVoiceChannel({
      id: '100',
      rawPosition: 1,
      members: [{ id: USER_2, bot: false }],
    });
    const tieIdRes = selectTargetVoiceChannel(
      makeMockGuild({ voiceChannels: [vcIdB, vcIdA] }),
      enrolled,
    );
    assert.equal(tieIdRes.targetChannel.id, '100');

    // Filters out AFK channel, missing Speak/Connect permissions, and non-voice channels
    const afkVc = makeVoiceChannel({
      id: '300',
      members: [
        { id: USER_1, bot: false },
        { id: USER_2, bot: false },
      ],
    });
    const noSpeakVc = makeVoiceChannel({
      id: '400',
      canSpeak: false,
      members: [{ id: USER_3, bot: false }],
    });
    const filteredRes = selectTargetVoiceChannel(
      makeMockGuild({ afkChannelId: '300', voiceChannels: [afkVc, noSpeakVc] }),
      enrolled,
    );
    assert.equal(filteredRes.targetChannel, null);
    assert.equal(filteredRes.splitDetected, false);
  });
});

describe('Azan dispatcher service (src/services/azan-dispatcher.service.js)', () => {
  it('reads fresh DB settings, resolves announcement channel, plays VC, handles split/fallback/reminders', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const settingsRepo = createGuildSettingsRepo(db);
      const guildSettingsService = createGuildSettingsService({ repo: settingsRepo });
      const membersRepo = createAzanMembersRepo(db);
      const azanListService = createAzanListService({ repo: membersRepo });

      azanListService.enrollMember({ guildId: GUILD_ID, userId: USER_1 });
      azanListService.enrollMember({ guildId: GUILD_ID, userId: USER_2 });

      const sentByChannel = {
        [ENV_CHAN_ID]: [],
        [DB_CHAN_ID]: [],
      };
      const makeTextChannel = (id) => ({
        id,
        isTextBased: () => true,
        async send(payload) {
          sentByChannel[id].push(payload);
          return payload;
        },
      });

      const vc1 = makeVoiceChannel({ id: '901', members: [{ id: USER_1, bot: false }] });
      const vc2 = makeVoiceChannel({
        id: '902',
        members: [
          { id: USER_2, bot: false },
          { id: HUMAN_EXTRA, bot: false },
        ],
      });
      const guild = makeMockGuild({
        voiceChannels: [vc1, vc2],
        textChannels: [makeTextChannel(ENV_CHAN_ID), makeTextChannel(DB_CHAN_ID)],
      });

      const playedCalls = [];
      let shouldFailVoice = false;
      const voiceService = {
        async playAzanAudio(opts) {
          if (shouldFailVoice) {
            throw new Error('DAVE handshake timeout');
          }
          playedCalls.push(opts);
          return { sourceLabel: `mock-${opts.mode}` };
        },
      };

      const dispatcher = createAzanDispatcherService({
        guildSettingsService,
        azanListService,
        voiceService,
        client: { guilds: { cache: new Map([[GUILD_ID, guild]]) } },
        getDefaultAnnouncementChannelId: () => ENV_CHAN_ID,
      });

      // Disabled guild skips dispatch
      guildSettingsService.setAzanEnabled(GUILD_ID, false);
      const disabledRes = await dispatcher.dispatchPrayer({
        guildId: GUILD_ID,
        prayerName: 'Zohor',
        prayerTime: '13:00',
      });
      assert.equal(disabledRes.action, 'skipped_disabled');
      assert.equal(playedCalls.length, 0);

      // Enable guild & set mode=short (DB announcement_channel_id is NULL -> falls back to ENV_CHAN_ID)
      guildSettingsService.setAzanEnabled(GUILD_ID, true);
      guildSettingsService.setAudioMode(GUILD_ID, 'short');

      const splitPlayRes = await dispatcher.dispatchPrayer({
        guildId: GUILD_ID,
        prayerName: 'Zohor',
        prayerTime: '13:00',
        hijriDate: '1 Rajab 1448H',
      });
      assert.equal(splitPlayRes.action, 'played_vc');
      assert.equal(splitPlayRes.channelId, '902');
      assert.equal(splitPlayRes.audioMode, 'short');
      assert.equal(splitPlayRes.splitDetected, true);
      assert.equal(playedCalls.at(-1).mode, 'short');
      assert.equal(sentByChannel[ENV_CHAN_ID].length, 1);

      // DB channel overrides env channel & fresh audioMode='chime' applies immediately
      guildSettingsService.setAzanEnabled(GUILD_ID, true, DB_CHAN_ID);
      guildSettingsService.setAudioMode(GUILD_ID, 'chime');

      shouldFailVoice = true;
      const originalError = console.error;
      console.error = () => {};
      try {
        const fallbackRes = await dispatcher.dispatchPrayer({
          guildId: GUILD_ID,
          prayerName: 'Asar',
          prayerTime: '16:20',
        });
        assert.equal(fallbackRes.action, 'announced_text_fallback');
        assert.equal(fallbackRes.channelId, DB_CHAN_ID);
        assert.equal(sentByChannel[DB_CHAN_ID].length, 1);
      } finally {
        console.error = originalError;
      }

      // No enrolled members in VC -> text announcement
      shouldFailVoice = false;
      vc1.members.clear();
      vc2.members.clear();
      const textOnlyRes = await dispatcher.dispatchPrayer({
        guildId: GUILD_ID,
        prayerName: 'Maghrib',
        prayerTime: '19:00',
      });
      assert.equal(textOnlyRes.action, 'announced_text');
      assert.equal(textOnlyRes.channelId, DB_CHAN_ID);

      // Reminders: skipped when disabled, sent when enabled
      const remDisabled = await dispatcher.dispatchReminder({
        guildId: GUILD_ID,
        prayerName: 'Isyak',
        prayerTime: '20:15',
        minutesBefore: 15,
      });
      assert.equal(remDisabled.action, 'skipped_disabled');

      guildSettingsService.setReminderSettings(GUILD_ID, { enabled: true, minutesBefore: 10 });
      const remSent = await dispatcher.dispatchReminder({
        guildId: GUILD_ID,
        prayerName: 'Isyak',
        prayerTime: '20:15',
        minutesBefore: 10,
      });
      assert.equal(remSent.action, 'reminded_text');
      assert.equal(remSent.channelId, DB_CHAN_ID);
      assert.equal(remSent.minutesBefore, 10);
      const lastEmbedJson = sentByChannel[DB_CHAN_ID].at(-1).embeds[0].toJSON();
      const embedText = JSON.stringify(lastEmbedJson);
      assert.match(embedText, /Isyak/);
      assert.match(embedText, /10/);
      assert.match(embedText, /20:15/);
    } finally {
      db.close();
    }
  });
});

describe('Prayer cache 7-day rolling retention (pruneOlderThan)', () => {
  it('deletes entries strictly older than cutoffDateSg while keeping >= cutoffDateSg', () => {
    const { db } = openDatabase(':memory:');
    const repo = createPrayerCacheRepo(db);
    try {
      const today = '2026-12-10';
      const cutoff = shiftIsoDate(today, -7); // 2026-12-03

      repo.save(makePrayerEntry('2026-12-01'));
      repo.save(makePrayerEntry('2026-12-02'));
      repo.save(makePrayerEntry('2026-12-03'));
      repo.save(makePrayerEntry('2026-12-10'));

      const deleted = repo.pruneOlderThan(cutoff);
      assert.equal(deleted, 2);
      assert.equal(repo.getByDate('2026-12-01'), null);
      assert.equal(repo.getByDate('2026-12-02'), null);
      assert.ok(repo.getByDate('2026-12-03'));
      assert.ok(repo.getByDate('2026-12-10'));

      assert.throws(() => repo.pruneOlderThan('bad-date'), /\[Storage Error\]/);
    } finally {
      db.close();
    }
  });
});

describe('Croner scheduler service (src/services/scheduler.service.js)', () => {
  it('arms monthly/midnight/future Azan & reminder crons, refreshes guild reminders, prunes cache, and stops cleanly', async () => {
    const { db } = openDatabase(':memory:');
    const createdCrons = [];

    class MockCron {
      constructor(pattern, options, callback) {
        this.pattern = pattern;
        this.options = options;
        this.callback = callback;
        this.stopped = false;
        createdCrons.push(this);
      }

      stop() {
        this.stopped = true;
      }
    }

    let scheduler;
    try {
      const prayerCacheRepo = createPrayerCacheRepo(db);
      prayerCacheRepo.save(makePrayerEntry('2026-12-01')); // older than 7 days from 2026-12-10
      prayerCacheRepo.save(makePrayerEntry('2026-12-09')); // kept
      prayerCacheRepo.save(makePrayerEntry('2026-12-10')); // today

      const settingsRepo = createGuildSettingsRepo(db);
      const guildSettingsService = createGuildSettingsService({ repo: settingsRepo });
      guildSettingsService.setAzanEnabled(GUILD_ID, true);
      guildSettingsService.setReminderSettings(GUILD_ID, { enabled: true, minutesBefore: 15 });

      const ensureMonthCalls = [];
      const prayerTimesService = {
        async getTodayTimings() {
          return makePrayerEntry('2026-12-10');
        },
        async ensureMonthCached(year, month) {
          ensureMonthCalls.push({ year, month });
        },
      };

      const dispatchedPrayers = [];
      const dispatchedReminders = [];
      const azanDispatcherService = {
        async dispatchPrayer(payload) {
          dispatchedPrayers.push(payload);
        },
        async dispatchReminder(payload) {
          dispatchedReminders.push(payload);
        },
      };

      // 14:00 SGT -> Subuh (05:30), Syuruk (06:50), Zohor (13:00) are in the past.
      // Future Azan prayers: Asar (16:20), Maghrib (19:00), Isyak (20:15) -> 3 jobs.
      // Future Reminders (-15m): 16:05, 18:45, 20:00 -> 3 jobs.
      const fixedNow = new Date('2026-12-10T14:00:00+08:00');
      scheduler = createSchedulerService({
        prayerTimesService,
        prayerCacheRepo,
        guildSettingsService,
        azanDispatcherService,
        timeZone: 'Asia/Singapore',
        CronClass: MockCron,
        nowProvider: () => fixedNow,
        retentionDays: 7,
      });

      const armed = await scheduler.start();
      assert.equal(armed.started, true);
      assert.equal(armed.timeZone, 'Asia/Singapore');
      assert.equal(armed.monthlyPrefetchActive, true);
      assert.equal(armed.midnightCronActive, true);

      // Idempotent second start() does not duplicate crons
      const countAfterFirstStart = createdCrons.length;
      await scheduler.start();
      assert.equal(createdCrons.length, countAfterFirstStart);

      const monthlyCron = createdCrons.find((c) => c.pattern === '0 1 28 * *');
      const midnightCron = createdCrons.find((c) => c.pattern === '0 0 * * *');
      assert.ok(monthlyCron);
      assert.ok(midnightCron);
      assert.equal(monthlyCron.options.timezone, 'Asia/Singapore');
      assert.equal(midnightCron.options.timezone, 'Asia/Singapore');

      // 7-day rolling prune ran on startup armTodayJobs
      assert.equal(prayerCacheRepo.getByDate('2026-12-01'), null);
      assert.ok(prayerCacheRepo.getByDate('2026-12-09'));

      // Only Asar, Maghrib, Isyak armed (Syuruk & past prayers excluded)
      assert.equal(armed.azanJobs.length, 3);
      assert.deepEqual(
        armed.azanJobs.map((j) => j.prayerName),
        ['Asar', 'Maghrib', 'Isyak'],
      );
      assert.equal(armed.reminderJobs.length, 3);

      // Trigger monthly prefetch cron -> prefetches Jan 2027 across year boundary
      await monthlyCron.callback();
      assert.deepEqual(ensureMonthCalls, [{ year: 2027, month: 1 }]);

      // Trigger Asar Azan cron callback -> dispatches Asar for active guild
      const asarCron = createdCrons.find((c) => c.pattern === '0 20 16 10 12 *');
      assert.ok(asarCron);
      assert.equal(asarCron.options.maxRuns, 1);
      await asarCron.callback();
      assert.deepEqual(dispatchedPrayers, [
        {
          guildId: GUILD_ID,
          prayerName: 'Asar',
          prayerTime: '16:20',
          hijriDate: '1 Rajab 1448H',
        },
      ]);

      // Trigger Asar Reminder cron callback (16:05) -> dispatches reminder
      const asarReminderCron = createdCrons.find((c) => c.pattern === '0 5 16 10 12 *');
      assert.ok(asarReminderCron);
      await asarReminderCron.callback();
      assert.deepEqual(dispatchedReminders, [
        {
          guildId: GUILD_ID,
          prayerName: 'Asar',
          prayerTime: '16:20',
          minutesBefore: 15,
        },
      ]);

      // refreshGuildReminders stops old reminder jobs and clears when disabled
      guildSettingsService.setReminderSettings(GUILD_ID, { enabled: false });
      const refreshed = await scheduler.refreshGuildReminders(GUILD_ID);
      assert.deepEqual(refreshed, { guildId: GUILD_ID, armedCount: 0 });
      assert.equal(asarReminderCron.stopped, true);
      assert.equal(scheduler.getArmedJobs().reminderJobs.length, 0);

      // Re-enable reminders with 30m lead -> 3 new reminder jobs armed
      guildSettingsService.setReminderSettings(GUILD_ID, { enabled: true, minutesBefore: 30 });
      const rearmed = await scheduler.refreshGuildReminders(GUILD_ID);
      assert.deepEqual(rearmed, { guildId: GUILD_ID, armedCount: 3 });

      // stopAll() stops every Cron instance and resets started=false
      scheduler.stopAll();
      const afterStop = scheduler.getArmedJobs();
      assert.equal(afterStop.started, false);
      assert.equal(afterStop.monthlyPrefetchActive, false);
      assert.equal(afterStop.midnightCronActive, false);
      assert.equal(afterStop.azanJobs.length, 0);
      assert.equal(afterStop.reminderJobs.length, 0);
      assert.equal(
        createdCrons.every((c) => c.stopped === true),
        true,
      );
    } finally {
      scheduler?.stopAll();
      db.close();
    }
  });

  it('prevents leaked cron handles if stopAll() is called while start() or refreshGuildReminders() is awaiting prayer timings', async () => {
    const { db } = openDatabase(':memory:');
    const createdCrons = [];

    class MockCron {
      constructor(pattern, options, callback) {
        this.pattern = pattern;
        this.options = options;
        this.callback = callback;
        this.stopped = false;
        createdCrons.push(this);
      }

      stop() {
        this.stopped = true;
      }
    }

    let scheduler1;
    let scheduler2;
    try {
      const prayerCacheRepo = createPrayerCacheRepo(db);
      const settingsRepo = createGuildSettingsRepo(db);
      const guildSettingsService = createGuildSettingsService({ repo: settingsRepo });
      guildSettingsService.setAzanEnabled(GUILD_ID, true);
      guildSettingsService.setReminderSettings(GUILD_ID, { enabled: true, minutesBefore: 15 });

      const azanDispatcherService = {
        async dispatchPrayer() {},
        async dispatchReminder() {},
      };

      // Case 1: stopAll() called while start() is awaiting getTodayTimings()
      let resolveStartTimings;
      const startTimingsPromise = new Promise((resolve) => {
        resolveStartTimings = resolve;
      });
      scheduler1 = createSchedulerService({
        prayerTimesService: {
          getTodayTimings: () => startTimingsPromise,
          ensureMonthCached: async () => {},
        },
        prayerCacheRepo,
        guildSettingsService,
        azanDispatcherService,
        timeZone: 'Asia/Singapore',
        CronClass: MockCron,
        nowProvider: () => new Date('2026-12-10T14:00:00+08:00'),
      });

      const startPending = scheduler1.start();
      await Promise.resolve();
      scheduler1.stopAll();

      resolveStartTimings(makePrayerEntry('2026-12-10'));
      const startResult = await startPending;

      assert.equal(startResult.started, false);
      assert.equal(startResult.monthlyPrefetchActive, false);
      assert.equal(startResult.midnightCronActive, false);
      assert.equal(startResult.azanJobs.length, 0);
      assert.equal(startResult.reminderJobs.length, 0);
      assert.equal(createdCrons.length, 2); // Only monthly + midnight were created before stopAll()
      assert.equal(
        createdCrons.every((c) => c.stopped === true),
        true,
      );

      // Case 2: stopAll() called while refreshGuildReminders() is awaiting getTodayTimings()
      createdCrons.length = 0;
      let currentNow = new Date('2026-12-10T14:00:00+08:00');
      let resolveRefreshTimings;
      let callCount = 0;

      scheduler2 = createSchedulerService({
        prayerTimesService: {
          getTodayTimings: () => {
            callCount += 1;
            if (callCount === 1) {
              return Promise.resolve(makePrayerEntry('2026-12-10'));
            }
            return new Promise((resolve) => {
              resolveRefreshTimings = resolve;
            });
          },
          ensureMonthCached: async () => {},
        },
        prayerCacheRepo,
        guildSettingsService,
        azanDispatcherService,
        timeZone: 'Asia/Singapore',
        CronClass: MockCron,
        nowProvider: () => currentNow,
      });

      await scheduler2.start();
      // Advance clock to next day so cachedToday does not match and refreshGuildReminders awaits getTodayTimings()
      currentNow = new Date('2026-12-11T10:00:00+08:00');
      const refreshPending = scheduler2.refreshGuildReminders(GUILD_ID);
      await Promise.resolve();
      scheduler2.stopAll();

      resolveRefreshTimings(makePrayerEntry('2026-12-11'));
      const refreshResult = await refreshPending;

      assert.deepEqual(refreshResult, { guildId: GUILD_ID, armedCount: 0 });
      const armedAfterRefreshStop = scheduler2.getArmedJobs();
      assert.equal(armedAfterRefreshStop.started, false);
      assert.equal(armedAfterRefreshStop.azanJobs.length, 0);
      assert.equal(armedAfterRefreshStop.reminderJobs.length, 0);
      assert.equal(
        createdCrons.every((c) => c.stopped === true),
        true,
      );
    } finally {
      scheduler1?.stopAll();
      scheduler2?.stopAll();
      db.close();
    }
  });
});
