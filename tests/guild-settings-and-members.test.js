import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import listAzanMembersCommand from '../src/commands/settings/list-azan-members.js';
import manageAzanCommand from '../src/commands/settings/manage-azan.js';
import manageMemberCommand from '../src/commands/settings/manage-member.js';
import manageReminderCommand from '../src/commands/settings/manage-reminder.js';
import modeCommand from '../src/commands/settings/mode.js';
import { createAzanListService } from '../src/services/azan-list.service.js';
import { createGuildSettingsService } from '../src/services/guild-settings.service.js';
import { createAzanMembersRepo } from '../src/storage/azan-members.repo.js';
import { openDatabase } from '../src/storage/database.js';
import { createGuildSettingsRepo } from '../src/storage/guild-settings.repo.js';

const GUILD_ID = '111222333444555666';
const OTHER_GUILD_ID = '999888777666555444';
const USER_1 = '222333444555666777';
const USER_2 = '333444555666777888';
const ADMIN_ID = '444555666777888999';
const MOD_ID = '555666777888999000';
const CHANNEL_1 = '666777888999000111';
const CHANNEL_2 = '777888999000111222';

function createMockInteraction({
  guildId = GUILD_ID,
  user = { id: ADMIN_ID, username: 'admin' },
  services = {},
  strings = {},
  integers = {},
  users = {},
  channels = {},
} = {}) {
  const replies = [];
  return {
    guildId,
    user,
    client: { services },
    options: {
      getString(name, _required) {
        return strings[name] ?? null;
      },
      getInteger(name, _required) {
        return integers[name] ?? null;
      },
      getUser(name, _required) {
        return users[name] ?? null;
      },
      getChannel(name, _required) {
        return channels[name] ?? null;
      },
    },
    async reply(payload) {
      replies.push(payload);
      return payload;
    },
    get lastReply() {
      return replies.at(-1) ?? null;
    },
    get replies() {
      return replies;
    },
  };
}

describe('Azan members repository (src/storage/azan-members.repo.js)', () => {
  it('adds, deduplicates, checks, lists, and removes members scoped by guildId', () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createAzanMembersRepo(db);

      assert.equal(repo.has(GUILD_ID, USER_1), false);
      assert.deepEqual(repo.listByGuild(GUILD_ID), []);

      const firstAdd = repo.add(GUILD_ID, USER_1, ADMIN_ID);
      assert.deepEqual(firstAdd, { added: true, alreadyExists: false });
      assert.equal(repo.has(GUILD_ID, USER_1), true);

      const dupAdd = repo.add(GUILD_ID, USER_1, ADMIN_ID);
      assert.deepEqual(dupAdd, { added: false, alreadyExists: true });

      repo.add(GUILD_ID, USER_2, null);
      repo.add(OTHER_GUILD_ID, USER_1, ADMIN_ID);

      const list = repo.listByGuild(GUILD_ID);
      assert.equal(list.length, 2);
      assert.deepEqual(
        list.map((m) => ({ guildId: m.guildId, userId: m.userId, addedBy: m.addedBy })),
        [
          { guildId: GUILD_ID, userId: USER_1, addedBy: ADMIN_ID },
          { guildId: GUILD_ID, userId: USER_2, addedBy: null },
        ],
      );
      assert.ok(list[0].createdAt && list[0].createdAt.length > 0);

      const removed = repo.remove(GUILD_ID, USER_1);
      assert.deepEqual(removed, { removed: true });
      assert.equal(repo.has(GUILD_ID, USER_1), false);
      assert.equal(repo.has(OTHER_GUILD_ID, USER_1), true);

      const removeMissing = repo.remove(GUILD_ID, USER_1);
      assert.deepEqual(removeMissing, { removed: false });
    } finally {
      db.close();
    }
  });

  it('rejects invalid inputs and closed DB handles with [Storage Error]', () => {
    assert.throws(() => createAzanMembersRepo(null), /\[Storage Error\]/);

    const { db } = openDatabase(':memory:');
    const repo = createAzanMembersRepo(db);
    try {
      assert.throws(() => repo.add('   ', USER_1), /\[Storage Error\]/);
      assert.throws(() => repo.add(GUILD_ID, ''), /\[Storage Error\]/);
      assert.throws(() => repo.remove('', USER_1), /\[Storage Error\]/);
      assert.throws(() => repo.listByGuild('  '), /\[Storage Error\]/);
      assert.throws(() => repo.has(GUILD_ID, null), /\[Storage Error\]/);
    } finally {
      db.close();
    }

    assert.throws(() => repo.has(GUILD_ID, USER_1), /\[Storage Error\]/);
  });
});

describe('Azan list service (src/services/azan-list.service.js)', () => {
  it('validates repo contract and Discord Snowflakes and delegates cleanly', () => {
    assert.throws(() => createAzanListService({ repo: {} }), /\[Azan List Error\]/);

    const { db } = openDatabase(':memory:');
    try {
      const repo = createAzanMembersRepo(db);
      const service = createAzanListService({ repo });

      for (const badId of ['not-a-snowflake', '12345', '123456789012345678901', '']) {
        assert.throws(
          () => service.enrollMember({ guildId: badId, userId: USER_1 }),
          /\[Azan List Error\]/,
        );
        assert.throws(
          () => service.enrollMember({ guildId: GUILD_ID, userId: badId }),
          /\[Azan List Error\]/,
        );
        assert.throws(
          () => service.enrollMember({ guildId: GUILD_ID, userId: USER_1, addedBy: badId }),
          /\[Azan List Error\]/,
        );
        assert.throws(
          () => service.unenrollMember({ guildId: badId, userId: USER_1 }),
          /\[Azan List Error\]/,
        );
        assert.throws(() => service.getEnrolledMembers(badId), /\[Azan List Error\]/);
        assert.throws(
          () => service.isMemberEnrolled({ guildId: GUILD_ID, userId: badId }),
          /\[Azan List Error\]/,
        );
      }

      const added = service.enrollMember({ guildId: GUILD_ID, userId: USER_1, addedBy: ADMIN_ID });
      assert.deepEqual(added, {
        guildId: GUILD_ID,
        userId: USER_1,
        added: true,
        alreadyExists: false,
      });

      const dup = service.enrollMember({ guildId: GUILD_ID, userId: USER_1, addedBy: ADMIN_ID });
      assert.deepEqual(dup, {
        guildId: GUILD_ID,
        userId: USER_1,
        added: false,
        alreadyExists: true,
      });

      assert.equal(service.isMemberEnrolled({ guildId: GUILD_ID, userId: USER_1 }), true);
      assert.equal(service.getEnrolledMembers(GUILD_ID).length, 1);

      const removed = service.unenrollMember({ guildId: GUILD_ID, userId: USER_1 });
      assert.deepEqual(removed, { guildId: GUILD_ID, userId: USER_1, removed: true });
      assert.equal(service.isMemberEnrolled({ guildId: GUILD_ID, userId: USER_1 }), false);
    } finally {
      db.close();
    }
  });
});

describe('/manage-member slash command (src/commands/settings/manage-member.js)', () => {
  it('enforces Guild context, ManageGuild permission, bot rejection, and add/remove flows', async () => {
    const json = manageMemberCommand.data.toJSON();
    assert.equal(json.name, 'manage-member');
    assert.ok(json.contexts.includes(InteractionContextType.Guild));
    assert.equal(json.default_member_permissions, String(PermissionFlagsBits.ManageGuild));

    const dmInteraction = createMockInteraction({
      guildId: null,
      services: { moderatorIds: [MOD_ID] },
    });
    await manageMemberCommand.execute(dmInteraction);
    assert.equal(dmInteraction.lastReply.flags, MessageFlags.Ephemeral);
    assert.match(dmInteraction.lastReply.content, new RegExp(`<@${MOD_ID}>`));
    assert.deepEqual(dmInteraction.lastReply.allowedMentions, { users: [MOD_ID] });

    const missingServiceInteraction = createMockInteraction({
      services: { moderatorIds: [MOD_ID] },
    });
    await manageMemberCommand.execute(missingServiceInteraction);
    assert.equal(missingServiceInteraction.lastReply.flags, MessageFlags.Ephemeral);
    assert.match(missingServiceInteraction.lastReply.content, new RegExp(`<@${MOD_ID}>`));

    const { db } = openDatabase(':memory:');
    try {
      const repo = createAzanMembersRepo(db);
      const azanListService = createAzanListService({ repo });
      const services = { azanListService, moderatorIds: [MOD_ID] };

      const botInteraction = createMockInteraction({
        services,
        strings: { action: 'add' },
        users: { user: { id: USER_1, bot: true, username: 'BotAccount' } },
      });
      await manageMemberCommand.execute(botInteraction);
      assert.equal(botInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(botInteraction.lastReply.content, /bot/i);
      assert.equal(azanListService.isMemberEnrolled({ guildId: GUILD_ID, userId: USER_1 }), false);

      const addInteraction = createMockInteraction({
        services,
        strings: { action: 'add' },
        users: { user: { id: USER_1, bot: false, username: 'MemberOne' } },
      });
      await manageMemberCommand.execute(addInteraction);
      assert.equal(addInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.deepEqual(addInteraction.lastReply.allowedMentions, { users: [] });
      assert.equal(azanListService.isMemberEnrolled({ guildId: GUILD_ID, userId: USER_1 }), true);

      const dupInteraction = createMockInteraction({
        services,
        strings: { action: 'add' },
        users: { user: { id: USER_1, bot: false, username: 'MemberOne' } },
      });
      await manageMemberCommand.execute(dupInteraction);
      assert.equal(dupInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(dupInteraction.lastReply.content, /already/i);

      const removeInteraction = createMockInteraction({
        services,
        strings: { action: 'remove' },
        users: { user: { id: USER_1, bot: false, username: 'MemberOne' } },
      });
      await manageMemberCommand.execute(removeInteraction);
      assert.equal(removeInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.deepEqual(removeInteraction.lastReply.allowedMentions, { users: [] });
      assert.equal(azanListService.isMemberEnrolled({ guildId: GUILD_ID, userId: USER_1 }), false);

      const removeMissingInteraction = createMockInteraction({
        services,
        strings: { action: 'remove' },
        users: { user: { id: USER_1, bot: false, username: 'MemberOne' } },
      });
      await manageMemberCommand.execute(removeMissingInteraction);
      assert.equal(removeMissingInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(removeMissingInteraction.lastReply.content, /not.*(enrolled|on|in)/i);
    } finally {
      db.close();
    }
  });
});

describe('Guild settings repository (src/storage/guild-settings.repo.js)', () => {
  it('inserts on empty DB and performs repeated updates without triggering trg_guild_settings_single_row', () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createGuildSettingsRepo(db);
      assert.equal(repo.getByGuildId(GUILD_ID), null);
      assert.deepEqual(repo.listActiveGuilds(), []);

      const inserted = repo.upsert(GUILD_ID, {
        audioMode: 'short',
        timezone: 'Asia/Singapore',
      });
      assert.equal(inserted.guildId, GUILD_ID);
      assert.equal(inserted.azanEnabled, true);
      assert.equal(inserted.audioMode, 'short');
      assert.equal(inserted.announcementChannelId, null);
      assert.equal(inserted.reminderEnabled, false);
      assert.equal(inserted.reminderMinutesBefore, 15);
      assert.equal(inserted.timezone, 'Asia/Singapore');
      assert.ok(inserted.updatedAt);

      const updated = repo.upsert(GUILD_ID, {
        audioMode: 'CHIME',
        announcementChannelId: CHANNEL_1,
        reminderEnabled: true,
        reminderMinutesBefore: 25,
      });
      assert.equal(updated.audioMode, 'chime');
      assert.equal(updated.announcementChannelId, CHANNEL_1);
      assert.equal(updated.reminderEnabled, true);
      assert.equal(updated.reminderMinutesBefore, 25);

      assert.equal(repo.listActiveGuilds().length, 1);

      const deactivated = repo.upsert(GUILD_ID, { azanEnabled: false });
      assert.equal(deactivated.azanEnabled, false);
      assert.equal(deactivated.announcementChannelId, CHANNEL_1);
      assert.deepEqual(repo.listActiveGuilds(), []);

      const rowCount = db.prepare('SELECT COUNT(*) AS count FROM guild_settings').get();
      assert.equal(Number(rowCount.count), 1);

      // Different guild_id must throw [Storage Error] cleanly instead of raw SQLite trigger ABORT
      assert.throws(
        () => repo.upsert(OTHER_GUILD_ID, { audioMode: 'long' }),
        (err) => {
          assert.match(err.message, /\[Storage Error\]/);
          assert.equal(err.message.includes('only one row'), false);
          return true;
        },
      );
      assert.equal(repo.getByGuildId(GUILD_ID).audioMode, 'chime');
    } finally {
      db.close();
    }
  });

  it('validates patch fields and rejects closed DBs', () => {
    assert.throws(() => createGuildSettingsRepo(null), /\[Storage Error\]/);

    const { db } = openDatabase(':memory:');
    const repo = createGuildSettingsRepo(db);
    try {
      assert.throws(() => repo.upsert('  ', {}), /\[Storage Error\]/);
      assert.throws(() => repo.upsert(GUILD_ID, { audioMode: 'loud' }), /\[Storage Error\]/);
      assert.throws(() => repo.upsert(GUILD_ID, { azanEnabled: 'yes' }), /\[Storage Error\]/);
      assert.throws(() => repo.upsert(GUILD_ID, { reminderEnabled: 2 }), /\[Storage Error\]/);
      assert.throws(
        () => repo.upsert(GUILD_ID, { announcementChannelId: '   ' }),
        /\[Storage Error\]/,
      );
      assert.throws(
        () => repo.upsert(GUILD_ID, { reminderMinutesBefore: -1 }),
        /\[Storage Error\]/,
      );
      assert.throws(
        () => repo.upsert(GUILD_ID, { reminderMinutesBefore: 181 }),
        /\[Storage Error\]/,
      );
      assert.throws(
        () => repo.upsert(GUILD_ID, { reminderMinutesBefore: 10.5 }),
        /\[Storage Error\]/,
      );
      assert.throws(() => repo.upsert(GUILD_ID, { timezone: 'Invalid/Zone' }), /\[Storage Error\]/);
    } finally {
      db.close();
    }

    assert.throws(() => repo.getByGuildId(GUILD_ID), /\[Storage Error\]/);
  });
});

describe('Guild settings service (src/services/guild-settings.service.js)', () => {
  it('validates Snowflakes, audio modes, channel preservation, and reminder bounds (1..120)', () => {
    assert.throws(() => createGuildSettingsService({ repo: {} }), /\[Guild Settings Error\]/);

    const { db } = openDatabase(':memory:');
    try {
      const repo = createGuildSettingsRepo(db);
      const service = createGuildSettingsService({ repo, defaultTimeZone: 'Asia/Singapore' });

      assert.throws(() => service.getSettings('bad-id'), /\[Guild Settings Error\]/);
      assert.throws(() => service.setAudioMode(GUILD_ID, 'ultra'), /\[Guild Settings Error\]/);
      assert.throws(() => service.setAzanEnabled(GUILD_ID, 'true'), /\[Guild Settings Error\]/);
      assert.throws(
        () => service.setAzanEnabled(GUILD_ID, true, 'not-snowflake'),
        /\[Guild Settings Error\]/,
      );
      assert.throws(
        () => service.setReminderSettings(GUILD_ID, { enabled: true, minutesBefore: 0 }),
        /\[Guild Settings Error\]/,
      );
      assert.throws(
        () => service.setReminderSettings(GUILD_ID, { enabled: true, minutesBefore: 121 }),
        /\[Guild Settings Error\]/,
      );

      const modeSaved = service.setAudioMode(GUILD_ID, 'short');
      assert.equal(modeSaved.audioMode, 'short');
      assert.equal(modeSaved.timezone, 'Asia/Singapore');

      const withChannel = service.setAzanEnabled(GUILD_ID, true, CHANNEL_1);
      assert.equal(withChannel.azanEnabled, true);
      assert.equal(withChannel.announcementChannelId, CHANNEL_1);

      // Passing undefined for announcementChannelId leaves it untouched
      const disabledPreserveChannel = service.setAzanEnabled(GUILD_ID, false);
      assert.equal(disabledPreserveChannel.azanEnabled, false);
      assert.equal(disabledPreserveChannel.announcementChannelId, CHANNEL_1);

      const remDefault = service.setReminderSettings(GUILD_ID, { enabled: true });
      assert.equal(remDefault.reminderEnabled, true);
      assert.equal(remDefault.reminderMinutesBefore, 15);

      const remCustom = service.setReminderSettings(GUILD_ID, {
        enabled: true,
        minutesBefore: 30,
      });
      assert.equal(remCustom.reminderMinutesBefore, 30);
    } finally {
      db.close();
    }
  });
});

describe('Settings slash commands (/mode, /manage-azan, /manage-reminder)', () => {
  it('exposes Guild context, ManageGuild permissions, and expected option definitions', () => {
    for (const cmd of [modeCommand, manageAzanCommand, manageReminderCommand]) {
      const json = cmd.data.toJSON();
      assert.ok(json.contexts.includes(InteractionContextType.Guild));
      assert.equal(json.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
    }

    const azanJson = manageAzanCommand.data.toJSON();
    const channelOpt = azanJson.options.find((opt) => opt.name === 'channel');
    assert.ok(channelOpt);
    assert.equal(channelOpt.required, false);
    assert.deepEqual(channelOpt.channel_types, [
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
    ]);

    const reminderJson = manageReminderCommand.data.toJSON();
    const statusOpt = reminderJson.options.find((opt) => opt.name === 'status');
    const minutesOpt = reminderJson.options.find((opt) => opt.name === 'minutes');
    assert.equal(statusOpt.required, true);
    assert.equal(minutesOpt.required, false);
    assert.equal(minutesOpt.min_value, 1);
    assert.equal(minutesOpt.max_value, 120);
  });

  it('guards missing guildId or missing guildSettingsService via buildErrorReplyPayload', async () => {
    for (const cmd of [modeCommand, manageAzanCommand, manageReminderCommand]) {
      const dm = createMockInteraction({
        guildId: null,
        services: { moderatorIds: [MOD_ID] },
      });
      await cmd.execute(dm);
      assert.equal(dm.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(dm.lastReply.content, new RegExp(`<@${MOD_ID}>`));

      const missingSvc = createMockInteraction({
        services: { moderatorIds: [MOD_ID] },
      });
      await cmd.execute(missingSvc);
      assert.equal(missingSvc.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(missingSvc.lastReply.content, new RegExp(`<@${MOD_ID}>`));
    }
  });

  it('/mode updates audioMode in SQLite without touching scheduler jobs', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createGuildSettingsRepo(db);
      const guildSettingsService = createGuildSettingsService({ repo });
      let refreshCount = 0;

      const interaction = createMockInteraction({
        services: {
          guildSettingsService,
          moderatorIds: [MOD_ID],
          schedulerService: {
            async refreshGuildReminders() {
              refreshCount += 1;
            },
          },
        },
        strings: { type: 'chime' },
      });

      await modeCommand.execute(interaction);
      assert.equal(interaction.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(interaction.lastReply.content, /chime/i);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).audioMode, 'chime');
      assert.equal(refreshCount, 0);
    } finally {
      db.close();
    }
  });

  it('/manage-azan enforces .env ANNOUNCEMENT_CHANNEL_ID pin guard and triggers refreshGuildReminders', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createGuildSettingsRepo(db);
      const guildSettingsService = createGuildSettingsService({ repo });
      const refreshedGuilds = [];
      let pinnedId = CHANNEL_1;

      const services = {
        guildSettingsService,
        moderatorIds: [MOD_ID],
        getPinnedAnnouncementChannelId: () => pinnedId,
        schedulerService: {
          async refreshGuildReminders(gid) {
            refreshedGuilds.push(gid);
          },
        },
      };

      // Conflicting channel rejected BEFORE mutating SQLite and without leaking raw channel IDs
      const conflictInteraction = createMockInteraction({
        services,
        strings: { action: 'activate' },
        channels: { channel: { id: CHANNEL_2 } },
      });
      await manageAzanCommand.execute(conflictInteraction);
      assert.equal(conflictInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(conflictInteraction.lastReply.content, /ANNOUNCEMENT_CHANNEL_ID/);
      assert.equal(conflictInteraction.lastReply.content.includes(CHANNEL_1), false);
      assert.equal(conflictInteraction.lastReply.content.includes(CHANNEL_2), false);
      assert.equal(guildSettingsService.getSettings(GUILD_ID), null);
      assert.deepEqual(refreshedGuilds, []);

      // Matching pinned channel succeeds
      const matchingInteraction = createMockInteraction({
        services,
        strings: { action: 'activate' },
        channels: { channel: { id: CHANNEL_1 } },
      });
      await manageAzanCommand.execute(matchingInteraction);
      assert.equal(matchingInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).azanEnabled, true);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).announcementChannelId, CHANNEL_1);
      assert.deepEqual(refreshedGuilds, [GUILD_ID]);

      // Deactivating without channel option preserves announcementChannelId
      const deactivateInteraction = createMockInteraction({
        services,
        strings: { action: 'deactivate' },
      });
      await manageAzanCommand.execute(deactivateInteraction);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).azanEnabled, false);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).announcementChannelId, CHANNEL_1);
      assert.deepEqual(refreshedGuilds, [GUILD_ID, GUILD_ID]);

      // When unpinned (returns null), any valid channel can be set even if process.env had something
      pinnedId = null;
      const unpinnedInteraction = createMockInteraction({
        services,
        strings: { action: 'activate' },
        channels: { channel: { id: CHANNEL_2 } },
      });
      await manageAzanCommand.execute(unpinnedInteraction);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).announcementChannelId, CHANNEL_2);
    } finally {
      db.close();
    }
  });

  it('/manage-reminder persists enabled/disabled and minutesBefore and refreshes scheduler', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createGuildSettingsRepo(db);
      const guildSettingsService = createGuildSettingsService({ repo });
      const refreshedGuilds = [];
      const services = {
        guildSettingsService,
        moderatorIds: [MOD_ID],
        schedulerService: {
          async refreshGuildReminders(gid) {
            refreshedGuilds.push(gid);
          },
        },
      };

      const enableInteraction = createMockInteraction({
        services,
        strings: { status: 'enabled' },
        integers: { minutes: 20 },
      });
      await manageReminderCommand.execute(enableInteraction);
      assert.equal(enableInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(enableInteraction.lastReply.content, /20/);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).reminderEnabled, true);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).reminderMinutesBefore, 20);
      assert.deepEqual(refreshedGuilds, [GUILD_ID]);

      // Disabling without specifying minutes preserves existing 20-minute lead time
      const disableInteraction = createMockInteraction({
        services,
        strings: { status: 'disabled' },
      });
      await manageReminderCommand.execute(disableInteraction);
      assert.equal(disableInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).reminderEnabled, false);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).reminderMinutesBefore, 20);
      assert.deepEqual(refreshedGuilds, [GUILD_ID, GUILD_ID]);

      // Out-of-command-range existing DB value (150, allowed by repo 0..180) clamps/falls back cleanly to 15
      repo.upsert(GUILD_ID, { reminderMinutesBefore: 150 });
      assert.equal(guildSettingsService.getSettings(GUILD_ID).reminderMinutesBefore, 150);

      const clampFallbackInteraction = createMockInteraction({
        services,
        strings: { status: 'enabled' },
      });
      await manageReminderCommand.execute(clampFallbackInteraction);
      assert.equal(clampFallbackInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.match(clampFallbackInteraction.lastReply.content, /15/);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).reminderEnabled, true);
      assert.equal(guildSettingsService.getSettings(GUILD_ID).reminderMinutesBefore, 15);
      assert.deepEqual(refreshedGuilds, [GUILD_ID, GUILD_ID, GUILD_ID]);
    } finally {
      db.close();
    }
  });
});

describe('/list-azan-members slash command (src/commands/settings/list-azan-members.js)', () => {
  it('enforces Guild context, ManageGuild permission, and pings moderators when service is missing', async () => {
    const json = listAzanMembersCommand.data.toJSON();
    assert.deepEqual(json.contexts, [InteractionContextType.Guild]);
    assert.equal(json.default_member_permissions, PermissionFlagsBits.ManageGuild.toString());

    const outsideGuild = createMockInteraction({
      guildId: null,
      services: { moderatorIds: [MOD_ID] },
    });
    await listAzanMembersCommand.execute(outsideGuild);
    assert.equal(outsideGuild.lastReply.flags, MessageFlags.Ephemeral);
    assert.match(outsideGuild.lastReply.content, new RegExp(`<@${MOD_ID}>`));

    const missingService = createMockInteraction({
      services: { moderatorIds: [MOD_ID] },
    });
    await listAzanMembersCommand.execute(missingService);
    assert.equal(missingService.lastReply.flags, MessageFlags.Ephemeral);
    assert.match(missingService.lastReply.content, new RegExp(`<@${MOD_ID}>`));
  });

  it('displays empty state, enrolled member list without pinging, and safely truncates huge lists', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createAzanMembersRepo(db);
      const azanListService = createAzanListService({ repo });
      const services = { azanListService, moderatorIds: [MOD_ID] };

      const emptyInteraction = createMockInteraction({ services });
      await listAzanMembersCommand.execute(emptyInteraction);
      assert.equal(emptyInteraction.lastReply.flags, MessageFlags.Ephemeral);
      const emptyEmbed = emptyInteraction.lastReply.embeds[0].toJSON();
      assert.equal(emptyEmbed.title, 'Enrolled Azan Members (0)');
      assert.match(emptyEmbed.description, /No members are currently enrolled/);

      azanListService.enrollMember({ guildId: GUILD_ID, userId: USER_1, addedBy: ADMIN_ID });
      azanListService.enrollMember({ guildId: GUILD_ID, userId: USER_2, addedBy: ADMIN_ID });

      const populatedInteraction = createMockInteraction({ services });
      await listAzanMembersCommand.execute(populatedInteraction);
      assert.equal(populatedInteraction.lastReply.flags, MessageFlags.Ephemeral);
      assert.deepEqual(populatedInteraction.lastReply.allowedMentions, { users: [] });
      const populatedEmbed = populatedInteraction.lastReply.embeds[0].toJSON();
      assert.equal(populatedEmbed.title, 'Enrolled Azan Members (2)');
      assert.match(populatedEmbed.description, new RegExp(`1\\. <@${USER_1}>`));
      assert.match(populatedEmbed.description, new RegExp(`2\\. <@${USER_2}>`));

      const oversizedMembers = Array.from({ length: 250 }, (_, idx) => ({
        userId: String(100000000000000000n + BigInt(idx)),
      }));
      const largeInteraction = createMockInteraction({
        services: {
          azanListService: {
            getEnrolledMembers: () => oversizedMembers,
          },
          moderatorIds: [MOD_ID],
        },
      });
      await listAzanMembersCommand.execute(largeInteraction);
      const largeEmbed = largeInteraction.lastReply.embeds[0].toJSON();
      assert.equal(largeEmbed.title, 'Enrolled Azan Members (250)');
      assert.equal(largeEmbed.description.length <= 4096, true);
      assert.match(largeEmbed.description, /\.\.\.and \d+ more member\(s\)\./);
    } finally {
      db.close();
    }
  });
});
