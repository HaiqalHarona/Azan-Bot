import { z } from 'zod';

/** Matches strict "HH:mm" returned by api.prayertimes.sg */
export const PrayerTimesSgTimeSchema = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}$/, 'Expected HH:mm');

/** Single day entry returned by /api/v1/prayer-times/today, ?date=YYYY-MM-DD, or /month/:y/:m */
export const PrayerTimesSgDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
  day: z.string().min(1),
  friendly_date: z.string().min(1),
  hijri_date: z.string().min(1),
  times: z.object({
    subuh: PrayerTimesSgTimeSchema,
    syuruk: PrayerTimesSgTimeSchema,
    zohor: PrayerTimesSgTimeSchema,
    asar: PrayerTimesSgTimeSchema,
    maghrib: PrayerTimesSgTimeSchema,
    isyak: PrayerTimesSgTimeSchema,
  }),
});

/** GET /api/v1/prayer-times/month/{year}/{month} response schema */
export const PrayerTimesSgMonthResponseSchema = z.object({
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  count: z.number().int().min(28).max(31),
  data: z.array(PrayerTimesSgDaySchema).min(28).max(31),
});
