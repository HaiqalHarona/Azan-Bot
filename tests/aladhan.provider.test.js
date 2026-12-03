import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseAladhanEnv } from '../src/config/env.js';
import { createAladhanProvider, extractHhmm } from '../src/providers/aladhan.provider.js';

const VALID_MOCK_ENV = {
  ALADHAN_BASE_URL: 'https://api.aladhan.com/v1',
  ALADHAN_CITY: 'Singapore',
  ALADHAN_COUNTRY: 'SG',
  ALADHAN_METHOD: '11',
  ALADHAN_SCHOOL: '0',
  ALADHAN_TIMEZONE: 'Asia/Singapore',
};

function getCurrentDateContext(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const daysInMonth = new Date(year, month, 0).getDate();

  return {
    year,
    month,
    daysInMonth,
    ddMmYyyy: `${dd}-${mm}-${year}`,
    isoDate: `${year}-${mm}-${dd}`,
    firstDayDdMmYyyy: `01-${mm}-${year}`,
    firstDayIso: `${year}-${mm}-01`,
    timestamp: String(Math.floor(now.getTime() / 1000)),
  };
}

function makeDayEntry(ddMmYyyy, timestamp = String(Math.floor(Date.now() / 1000))) {
  const [dd, mm, yyyy] = ddMmYyyy.split('-');
  return {
    timings: {
      Fajr: '05:25 (+08)',
      Sunrise: '06:44 (+08)',
      Dhuhr: '12:50 (+08)',
      Asr: '16:13 (+08)',
      Sunset: '18:55 (+08)',
      Maghrib: '18:55 (+08)',
      Isha: '20:05 (+08)',
      Imsak: '05:15 (+08)',
      Midnight: '00:50 (+08)',
    },
    date: {
      readable: `${dd} ${mm} ${yyyy}`,
      timestamp,
      gregorian: {
        date: ddMmYyyy,
        day: dd,
        weekday: { en: 'Day' },
        month: { number: Number(mm), en: 'Month' },
        year: yyyy,
      },
      hijri: {
        date: '21-06-1448',
        day: '21',
        month: { number: 6, en: 'Jumādā al-ākhirah' },
        year: '1448',
      },
    },
    meta: {
      latitude: 1.352083,
      longitude: 103.819836,
      timezone: 'Asia/Singapore',
      method: {
        id: 11,
        name: 'Majlis Ugama Islam Singapura, Singapore',
      },
      school: 'STANDARD',
    },
  };
}

describe('AlAdhan env validation (no fallbacks)', () => {
  it('throws Startup Config Error listing missing variables when env is empty', () => {
    assert.throws(
      () => parseAladhanEnv({}),
      (error) => {
        assert.match(error.message, /Startup Config Error/);
        assert.match(error.message, /ALADHAN_BASE_URL/);
        assert.match(error.message, /ALADHAN_CITY/);
        assert.match(error.message, /ALADHAN_METHOD/);
        return true;
      },
    );
  });

  it('rejects empty string or non-integer method/school values', () => {
    assert.throws(
      () =>
        parseAladhanEnv({
          ...VALID_MOCK_ENV,
          ALADHAN_METHOD: 'abc',
          ALADHAN_CITY: '   ',
        }),
      /ALADHAN_METHOD|ALADHAN_CITY/,
    );
  });

  it('parses valid AlAdhan env parameters cleanly', () => {
    const cfg = parseAladhanEnv(VALID_MOCK_ENV);
    assert.equal(cfg.baseUrl, 'https://api.aladhan.com/v1');
    assert.equal(cfg.city, 'Singapore');
    assert.equal(cfg.country, 'SG');
    assert.equal(cfg.method, 11);
    assert.equal(cfg.school, 0);
    assert.equal(cfg.timezone, 'Asia/Singapore');
  });
});

describe('AlAdhan provider & response schemas', () => {
  it('strips timezone suffixes cleanly with extractHhmm', () => {
    assert.equal(extractHhmm('05:25 (+08)'), '05:25');
    assert.equal(extractHhmm('5:30'), '05:30');
  });

  it('parses calendarByCity data[] array for current month using exact env parameters', async () => {
    const cfg = parseAladhanEnv(VALID_MOCK_ENV);
    const current = getCurrentDateContext();
    const mm = String(current.month).padStart(2, '0');
    let requestedUrl = '';

    const days = Array.from({ length: current.daysInMonth }, (_, idx) =>
      makeDayEntry(`${String(idx + 1).padStart(2, '0')}-${mm}-${current.year}`, current.timestamp),
    );

    const provider = createAladhanProvider(cfg, {
      fetchImpl: async (url) => {
        requestedUrl = String(url);
        return new Response(JSON.stringify({ code: 200, status: 'OK', data: days }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const result = await provider.fetchCalendarByMonth(current.year, current.month);
    assert.equal(result.length, current.daysInMonth);
    assert.equal(result[0].date, current.firstDayIso);
    assert.equal(result[0].times.subuh, '05:25');
    assert.match(requestedUrl, new RegExp(`/calendarByCity/${current.year}/${current.month}\\?`));
    assert.match(requestedUrl, /city=Singapore/);
    assert.match(requestedUrl, /country=SG/);
    assert.match(requestedUrl, /method=11/);
    assert.match(requestedUrl, /school=0/);
    assert.match(requestedUrl, /timezonestring=Asia%2FSingapore/);
  });

  it('parses timingsByCity single-day response for current date and time', async () => {
    const cfg = parseAladhanEnv(VALID_MOCK_ENV);
    const current = getCurrentDateContext();
    let requestedUrl = '';

    const provider = createAladhanProvider(cfg, {
      fetchImpl: async (url) => {
        requestedUrl = String(url);
        return new Response(
          JSON.stringify({
            code: 200,
            status: 'OK',
            data: makeDayEntry(current.ddMmYyyy, current.timestamp),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const result = await provider.fetchTimingsByDate(current.ddMmYyyy);
    assert.equal(result.date, current.isoDate);
    assert.equal(result.times.isyak, '20:05');
    assert.equal(result.methodName, 'Majlis Ugama Islam Singapura, Singapore');
    assert.match(requestedUrl, new RegExp(`date=${current.ddMmYyyy}`));
  });

  it('throws clear schema error when API payload violates schema', async () => {
    const cfg = parseAladhanEnv(VALID_MOCK_ENV);
    const current = getCurrentDateContext();
    const provider = createAladhanProvider(cfg, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ code: 200, status: 'OK', data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    await assert.rejects(
      () => provider.fetchCalendarByMonth(current.year, current.month),
      /AlAdhan Schema Error/,
    );
  });
});
