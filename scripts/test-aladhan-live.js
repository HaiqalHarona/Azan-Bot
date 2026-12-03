import 'dotenv/config';
import { parseAladhanEnv } from '../src/config/env.js';
import { createAladhanProvider } from '../src/providers/aladhan.provider.js';

/**
 * Live endpoint verification script (reads local .env; excluded from CI `npm test`).
 * Run manually via: npm run test:aladhan
 */
async function main() {
  const config = parseAladhanEnv(process.env);
  const provider = createAladhanProvider(config);

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const ddMmYyyy = `${dd}-${mm}-${year}`;

  console.log(
    `Testing AlAdhan live endpoints (city=${config.city}, country=${config.country}, method=${config.method}, school=${config.school}, timezone=${config.timezone})...`,
  );

  const singleDay = await provider.fetchTimingsByDate(ddMmYyyy);
  console.log('\n[timingsByCity OK]', {
    date: singleDay.date,
    hijriDate: singleDay.hijriDate,
    methodName: singleDay.methodName,
    times: singleDay.times,
  });

  const calendarDays = await provider.fetchCalendarByMonth(year, month);
  console.log(`\n[calendarByCity OK] Received ${calendarDays.length} days for ${year}-${mm}.`);
  console.log('First day sample:', calendarDays[0]);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
