import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parsePrayerProviderEnv } from '../src/config/env.js';
import { createPrayerProvider } from '../src/providers/prayer-provider.factory.js';
import { createPrayerTimesSgProvider } from '../src/providers/prayertimes-sg.provider.js';
import { createPrayerTimesService } from '../src/services/prayer-times.service.js';
import { createStatusService } from '../src/services/status.service.js';
import { openDatabase } from '../src/storage/database.js';
import { createPrayerCacheRepo } from '../src/storage/prayer-cache.repo.js';

function makeSgMonthPayload(year = 2026, month = 12) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const data = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    data.push({
      date,
      day: 'Friday',
      friendly_date: `${day} December ${year}`,
      hijri_date: `${day} Jamadilakhir 1448H`,
      times: {
        subuh: '05:31',
        syuruk: '06:54',
        zohor: '12:57',
        asar: '16:20',
        maghrib: '18:57',
        isyak: '20:12',
      },
    });
  }
  return { year, month, count: daysInMonth, data };
}

describe('PRAYER_PROVIDER env switcher & PrayerTimes.sg provider', () => {
  it('validates PRAYER_PROVIDER switching cleanly with zero fallbacks', () => {
    assert.throws(
      () => parsePrayerProviderEnv({}),
      /\[Startup Config Error\].*PRAYER_PROVIDER/,
    );
    assert.throws(
      () => parsePrayerProviderEnv({ PRAYER_PROVIDER: 'unknown' }),
      /\[Startup Config Error\].*PRAYER_PROVIDER/,
    );
    assert.throws(
      () =>
        parsePrayerProviderEnv({
          PRAYER_PROVIDER: 'prayertimes_sg',
          PRAYERTIMES_SG_BASE_URL: 'not-a-url',
          TIMEZONE: 'Invalid/Zone',
        }),
      /\[Startup Config Error\][\s\S]*PRAYERTIMES_SG_BASE_URL[\s\S]*TIMEZONE/,
    );

    const sgCfg = parsePrayerProviderEnv({
      PRAYER_PROVIDER: ' prayertimes_sg ',
      PRAYERTIMES_SG_BASE_URL: 'https://api.prayertimes.sg/',
      TIMEZONE: 'Asia/Singapore',
    });
    assert.equal(sgCfg.provider, 'prayertimes_sg');
    assert.equal(sgCfg.baseUrl, 'https://api.prayertimes.sg');
    assert.equal(sgCfg.timezone, 'Asia/Singapore');

    const aladhanCfg = parsePrayerProviderEnv({
      PRAYER_PROVIDER: 'aladhan',
      ALADHAN_BASE_URL: 'https://api.aladhan.com/v1',
      ALADHAN_CITY: 'Singapore',
      ALADHAN_COUNTRY: 'SG',
      ALADHAN_METHOD: '11',
      ALADHAN_SCHOOL: '0',
      ALADHAN_TIMEZONE: 'Asia/Singapore',
    });
    assert.equal(aladhanCfg.provider, 'aladhan');
    assert.equal(aladhanCfg.method, 11);
  });

  it('fetches and normalizes month/day responses in PrayerTimesSgProvider and factory', async () => {
    const requestedUrls = [];
    const provider = createPrayerProvider(
      {
        provider: 'prayertimes_sg',
        baseUrl: 'https://api.prayertimes.sg',
        timezone: 'Asia/Singapore',
      },
      {
        async fetchImpl(url) {
          requestedUrls.push(String(url));
          if (String(url).includes('/month/')) {
            return new Response(JSON.stringify(makeSgMonthPayload(2026, 12)), { status: 200 });
          }
          return new Response(JSON.stringify(makeSgMonthPayload(2026, 12).data[3]), {
            status: 200,
          });
        },
      },
    );

    assert.equal(provider.name, 'prayertimes_sg');

    const month = await provider.fetchCalendarByMonth(2026, 12);
    assert.equal(month.length, 31);
    assert.equal(month[3].date, '2026-12-04');
    assert.equal(month[3].times.zohor, '12:57');
    assert.equal(month[3].hijriDate, '4 Jamadilakhir 1448H');

    const byDdMm = await provider.fetchTimingsByDate('04-12-2026');
    assert.equal(byDdMm.date, '2026-12-04');
    assert.match(requestedUrls[1], /\?date=2026-12-04$/);

    const today = await provider.fetchTimingsByDate();
    assert.equal(today.times.isyak, '20:12');
    assert.match(requestedUrls[2], /\/api\/v1\/prayer-times\/today$/);

    const badProvider = createPrayerTimesSgProvider(
      { baseUrl: 'https://api.prayertimes.sg' },
      {
        async fetchImpl() {
          return new Response(JSON.stringify({ invalid: true }), { status: 200 });
        },
      },
    );
    await assert.rejects(
      () => badProvider.fetchCalendarByMonth(2026, 12),
      /\[PrayerTimesSg Schema Error\]/,
    );
  });

  it('invalidates cached rows from a different provider when switching PRAYER_PROVIDER and updates status summary', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const repo = createPrayerCacheRepo(db);
      repo.saveMonth(
        makeSgMonthPayload(2026, 12).data.map((d) => ({
          date: d.date,
          hijriDate: d.hijri_date,
          times: { ...d.times, zohor: '12:55' },
        })),
        'aladhan',
      );

      assert.equal(repo.getByDate('2026-12-04', 'aladhan').times.zohor, '12:55');
      assert.equal(repo.getByDate('2026-12-04', 'prayertimes_sg'), null);

      const sgProvider = createPrayerTimesSgProvider(
        { baseUrl: 'https://api.prayertimes.sg', timezone: 'Asia/Singapore' },
        {
          async fetchImpl() {
            return new Response(JSON.stringify(makeSgMonthPayload(2026, 12)), { status: 200 });
          },
        },
      );

      const sgService = createPrayerTimesService({
        repo,
        provider: sgProvider,
        timeZone: 'Asia/Singapore',
        source: sgProvider.name,
      });

      const refreshed = await sgService.getTimingsByDate('2026-12-04');
      assert.equal(refreshed.cacheHit, false);
      assert.equal(refreshed.times.zohor, '12:57');
      assert.equal(refreshed.source, 'prayertimes_sg');
      assert.equal(repo.getByDate('2026-12-04', 'prayertimes_sg').times.zohor, '12:57');

      const statusService = createStatusService({
        db,
        prayerProviderConfig: {
          provider: 'prayertimes_sg',
          baseUrl: 'https://secret.internal.url',
          timezone: 'Asia/Singapore',
        },
      });
      const snapshot = statusService.getHealthSnapshot();
      assert.equal(snapshot.prayerProviderSummary, 'Configured (PrayerTimes.sg / MUIS API)');
      assert.equal(snapshot.prayerProviderSummary.includes('secret.internal.url'), false);
    } finally {
      db.close();
    }
  });
});
