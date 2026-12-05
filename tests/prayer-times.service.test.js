import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MessageFlags } from 'discord.js';
import currentPrayerCommand from '../src/commands/prayer/current-prayer.js';
import listAzanTimingsCommand from '../src/commands/prayer/list-azan-timings.js';
import { createPrayerTimesService } from '../src/services/prayer-times.service.js';
import { openDatabase } from '../src/storage/database.js';
import { createPrayerCacheRepo } from '../src/storage/prayer-cache.repo.js';
import {
  formatDateHeader,
  formatDurationMinutes,
  getNextMonth,
  getZonedDateParts,
  parseHhmmToMinutes,
  shiftIsoDate,
} from '../src/utils/time.js';

function buildMonthEntries(year, month, overrides = {}) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const entries = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const baseTimes = {
      subuh: '05:30',
      syuruk: '06:50',
      zohor: '13:00',
      asar: '16:20',
      maghrib: '19:00',
      isyak: '20:15',
    };
    entries.push({
      date,
      hijriDate: `${day} Jumada al-Akhirah 1448H`,
      times: { ...baseTimes, ...(overrides[date] ?? {}) },
    });
  }
  return entries;
}

describe('Time utilities (src/utils/time.js)', () => {
  it('converts UTC Date into Asia/Singapore zoned date/time parts accurately', () => {
    const utcInstant = new Date('2026-12-04T16:30:00.000Z');
    const sg = getZonedDateParts(utcInstant, 'Asia/Singapore');
    assert.equal(sg.dateStr, '2026-12-05');
    assert.equal(sg.hhmm, '00:30');
    assert.equal(sg.minutesSinceMidnight, 30);
    assert.equal(sg.year, 2026);
    assert.equal(sg.month, 12);
    assert.equal(sg.day, 5);
  });

  it('handles date shifts, month rollovers, HH:mm math, and duration formatting', () => {
    assert.equal(shiftIsoDate('2026-12-31', 1), '2027-01-01');
    assert.equal(shiftIsoDate('2027-01-01', -1), '2026-12-31');
    assert.deepEqual(getNextMonth(2026, 12), { year: 2027, month: 1 });
    assert.deepEqual(getNextMonth(2026, 5), { year: 2026, month: 6 });
    assert.equal(parseHhmmToMinutes('05:31'), 331);
    assert.equal(formatDurationMinutes(0), '< 1m');
    assert.equal(formatDurationMinutes(45), '45m');
    assert.equal(formatDurationMinutes(120), '2h');
    assert.equal(formatDurationMinutes(135), '2h 15m');
    assert.equal(formatDateHeader('2026-12-04'), 'Friday, 04 Dec 2026');
  });
});

describe('Prayer cache repository (src/storage/prayer-cache.repo.js)', () => {
  it('saves, upserts months atomically, counts remaining days, and guards closed DBs', () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createPrayerCacheRepo(db);
      assert.equal(repo.getByDate('2026-12-04'), null);

      const decEntries = buildMonthEntries(2026, 12);
      const savedCount = repo.saveMonth(decEntries, 'aladhan');
      assert.equal(savedCount, 31);

      const dec4 = repo.getByDate('2026-12-04');
      assert.equal(dec4.date, '2026-12-04');
      assert.equal(dec4.times.subuh, '05:30');
      assert.equal(repo.countRemainingCachedDays('2026-12-29'), 3);

      repo.save({
        date: '2026-12-04',
        hijriDate: '25 Jumada al-Akhirah 1448H',
        times: { ...dec4.times, zohor: '13:02' },
      });
      assert.equal(repo.getByDate('2026-12-04').times.zohor, '13:02');
    } finally {
      db.close();
    }

    const closedRepo = (() => {
      const { db: tempDb } = openDatabase(':memory:');
      const r = createPrayerCacheRepo(tempDb);
      tempDb.close();
      return r;
    })();
    assert.throws(() => closedRepo.getByDate('2026-12-04'), /\[Storage Error\]/);
  });
});

describe('Prayer times service & window engine (Milestones 3 & 4)', () => {
  it('serves from SQLite cache with 0 extra API calls and deduplicates concurrent fetches', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createPrayerCacheRepo(db);
      const fetchCalls = [];
      const service = createPrayerTimesService({
        repo,
        timeZone: 'Asia/Singapore',
        provider: {
          async fetchCalendarByMonth(year, month) {
            fetchCalls.push(`${year}-${month}`);
            return buildMonthEntries(year, month);
          },
        },
      });

      const [a, b] = await Promise.all([
        service.getTimingsByDate('2026-12-04'),
        service.getTimingsByDate('2026-12-05'),
      ]);
      assert.deepEqual(fetchCalls, ['2026-12']);
      assert.equal(a.date, '2026-12-04');
      assert.equal(b.date, '2026-12-05');

      const cached = await service.getTimingsByDate('2026-12-10');
      assert.equal(cached.cacheHit, true);
      assert.deepEqual(fetchCalls, ['2026-12']);
    } finally {
      db.close();
    }
  });

  it('prefetches next month across year rollover when <= 3 cached days remain, non-fatally on error', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createPrayerCacheRepo(db);
      repo.saveMonth(buildMonthEntries(2026, 12));

      const fetchCalls = [];
      const service = createPrayerTimesService({
        repo,
        timeZone: 'Asia/Singapore',
        provider: {
          async fetchCalendarByMonth(year, month) {
            fetchCalls.push(`${year}-${month}`);
            return buildMonthEntries(year, month);
          },
        },
      });

      await service.getTimingsByDate('2026-12-28');
      assert.deepEqual(fetchCalls, []);

      await service.getTimingsByDate('2026-12-29');
      assert.deepEqual(fetchCalls, ['2027-1']);
      assert.ok(repo.getByDate('2027-01-01'));

      await service.getTimingsByDate('2026-12-30');
      assert.deepEqual(fetchCalls, ['2027-1']);

      const failingPrefetchService = createPrayerTimesService({
        repo: (() => {
          const { db: db2 } = openDatabase(':memory:');
          const r2 = createPrayerCacheRepo(db2);
          r2.saveMonth(buildMonthEntries(2026, 12));
          return r2;
        })(),
        timeZone: 'Asia/Singapore',
        provider: {
          async fetchCalendarByMonth() {
            throw new Error('AlAdhan offline');
          },
        },
      });

      const originalWarn = console.warn;
      console.warn = () => {};
      try {
        const res = await failingPrefetchService.getTimingsByDate('2026-12-30');
        assert.equal(res.date, '2026-12-30');
        assert.equal(res.cacheHit, true);
      } finally {
        console.warn = originalWarn;
      }
    } finally {
      db.close();
    }
  });

  it('computes all 7 prayer window boundaries including Syuruk -> Zohor and overnight Isyak -> Subuh', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createPrayerCacheRepo(db);
      repo.saveMonth(
        buildMonthEntries(2026, 12, {
          '2026-12-30': { isyak: '20:10' },
          '2026-12-31': { subuh: '05:32', syuruk: '06:52', zohor: '13:02', asar: '16:22', maghrib: '19:02', isyak: '20:16' },
        }),
      );
      repo.saveMonth(
        buildMonthEntries(2027, 1, {
          '2027-01-01': { subuh: '05:35' },
        }),
      );

      const service = createPrayerTimesService({
        repo,
        timeZone: 'Asia/Singapore',
        provider: {
          async fetchCalendarByMonth() {
            throw new Error('Should not fetch when already cached');
          },
        },
      });

      const beforeSubuh = await service.getCurrentPrayerWindow(new Date('2026-12-31T01:30:00+08:00'));
      assert.equal(beforeSubuh.currentPrayer, 'Isyak');
      assert.equal(beforeSubuh.isPrayerActive, true);
      assert.equal(beforeSubuh.startTime, '20:10');
      assert.equal(beforeSubuh.endTime, '05:32');
      assert.equal(beforeSubuh.nextPrayer, 'Subuh');
      assert.equal(beforeSubuh.minutesRemaining, 242);
      assert.equal(beforeSubuh.timeLeftFormatted, '4h 2m');

      const subuhWindow = await service.getCurrentPrayerWindow(new Date('2026-12-31T06:00:00+08:00'));
      assert.equal(subuhWindow.currentPrayer, 'Subuh');
      assert.equal(subuhWindow.startTime, '05:32');
      assert.equal(subuhWindow.endTime, '06:52');
      assert.equal(subuhWindow.nextPrayer, 'Zohor');
      assert.equal(subuhWindow.minutesRemaining, 52);

      const postSyuruk = await service.getCurrentPrayerWindow(new Date('2026-12-31T09:02:00+08:00'));
      assert.equal(postSyuruk.currentPrayer, 'Post-Syuruk (Waiting for Zohor)');
      assert.equal(postSyuruk.isPrayerActive, false);
      assert.equal(postSyuruk.startTime, '06:52');
      assert.equal(postSyuruk.endTime, '13:02');
      assert.equal(postSyuruk.nextPrayer, 'Zohor');
      assert.equal(postSyuruk.minutesRemaining, 240);
      assert.equal(postSyuruk.timeLeftFormatted, '4h');

      const zohorWindow = await service.getCurrentPrayerWindow(new Date('2026-12-31T14:02:00+08:00'));
      assert.equal(zohorWindow.currentPrayer, 'Zohor');
      assert.equal(zohorWindow.endTime, '16:22');
      assert.equal(zohorWindow.nextPrayer, 'Asar');

      const asarWindow = await service.getCurrentPrayerWindow(new Date('2026-12-31T17:02:00+08:00'));
      assert.equal(asarWindow.currentPrayer, 'Asar');
      assert.equal(asarWindow.endTime, '19:02');
      assert.equal(asarWindow.nextPrayer, 'Maghrib');

      const maghribWindow = await service.getCurrentPrayerWindow(new Date('2026-12-31T19:30:00+08:00'));
      assert.equal(maghribWindow.currentPrayer, 'Maghrib');
      assert.equal(maghribWindow.endTime, '20:16');
      assert.equal(maghribWindow.nextPrayer, 'Isyak');

      const afterIsyak = await service.getCurrentPrayerWindow(new Date('2026-12-31T22:16:00+08:00'));
      assert.equal(afterIsyak.currentPrayer, 'Isyak');
      assert.equal(afterIsyak.isPrayerActive, true);
      assert.equal(afterIsyak.startTime, '20:16');
      assert.equal(afterIsyak.endTime, '05:35');
      assert.equal(afterIsyak.nextPrayer, 'Subuh');
      assert.equal(afterIsyak.minutesRemaining, 439);
      assert.equal(afterIsyak.timeLeftFormatted, '7h 19m');
    } finally {
      db.close();
    }
  });
});

describe('/list-azan-timings and /current-prayer commands', () => {
  it('pings moderators when prayerTimesService is unavailable and formats embeds cleanly without leaking secrets', async () => {
    const modIds = ['111111111111111111'];

    let missingListReply = null;
    await listAzanTimingsCommand.execute({
      client: { services: { moderatorIds: modIds } },
      async reply(payload) {
        missingListReply = payload;
      },
    });
    assert.equal(missingListReply.flags, MessageFlags.Ephemeral);
    assert.match(missingListReply.content, /<@111111111111111111>/);
    assert.deepEqual(missingListReply.allowedMentions, { users: modIds });

    let missingCurrentReply = null;
    await currentPrayerCommand.execute({
      client: { services: { moderatorIds: modIds } },
      async reply(payload) {
        missingCurrentReply = payload;
      },
    });
    assert.equal(missingCurrentReply.flags, MessageFlags.Ephemeral);
    assert.match(missingCurrentReply.content, /<@111111111111111111>/);

    const mockPrayerTimesService = {
      async getTodayTimings() {
        return {
          date: '2026-12-04',
          dateHeader: 'Friday, 04 Dec 2026',
          hijriDate: '24 Jumada al-Akhirah 1448H',
          times: {
            subuh: '05:31',
            syuruk: '06:51',
            zohor: '12:57',
            asar: '16:21',
            maghrib: '18:55',
            isyak: '20:09',
          },
        };
      },
      async getCurrentPrayerWindow() {
        return {
          dateHeader: 'Friday, 04 Dec 2026',
          hijriDate: '24 Jumada al-Akhirah 1448H',
          currentPrayer: 'Zohor',
          isPrayerActive: true,
          startTime: '12:57',
          endTime: '16:21',
          timeLeftFormatted: '2h 10m',
          nextPrayer: 'Asar',
          nextPrayerTime: '16:21',
        };
      },
    };

    let listDeferFlags = null;
    let listEditPayload = null;
    await listAzanTimingsCommand.execute({
      client: { services: { prayerTimesService: mockPrayerTimesService, moderatorIds: modIds } },
      async deferReply(opts) {
        listDeferFlags = opts.flags;
      },
      async editReply(payload) {
        listEditPayload = payload;
      },
    });
    assert.equal(listDeferFlags, MessageFlags.Ephemeral);
    const listFields = new Map(
      listEditPayload.embeds[0].toJSON().fields.map((f) => [f.name, f.value]),
    );
    assert.equal(listFields.get('Subuh'), '05:31');
    assert.equal(listFields.get('Syuruk'), '06:51');
    assert.equal(listFields.get('Zohor'), '12:57');
    assert.equal(listFields.get('Asar'), '16:21');
    assert.equal(listFields.get('Maghrib'), '18:55');
    assert.equal(listFields.get('Isyak'), '20:09');

    let currentDeferFlags = null;
    let currentEditPayload = null;
    await currentPrayerCommand.execute({
      client: { services: { prayerTimesService: mockPrayerTimesService, moderatorIds: modIds } },
      async deferReply(opts) {
        currentDeferFlags = opts.flags;
      },
      async editReply(payload) {
        currentEditPayload = payload;
      },
    });
    assert.equal(currentDeferFlags, MessageFlags.Ephemeral);
    const currentFields = new Map(
      currentEditPayload.embeds[0].toJSON().fields.map((f) => [f.name, f.value]),
    );
    assert.equal(currentFields.get('Current Prayer'), 'Zohor');
    assert.equal(currentFields.get('Start Time'), '12:57');
    assert.equal(currentFields.get('End Time'), '16:21');
    assert.equal(currentFields.get('Time Left'), '2h 10m');
    assert.equal(currentFields.get('Next Prayer'), 'Asar (16:21)');
  });
});
