import { z } from 'zod';

/** Matches "05:25" or "05:25 (+08)" returned by AlAdhan endpoints */
export const AladhanTimeFieldSchema = z
  .string()
  .trim()
  .regex(/^\d{1,2}:\d{2}(?:\s*\([^)]+\))?$/, 'Expected HH:mm or HH:mm (+TZ)');

export const AladhanTimingsSchema = z.object({
  Fajr: AladhanTimeFieldSchema,
  Sunrise: AladhanTimeFieldSchema,
  Dhuhr: AladhanTimeFieldSchema,
  Asr: AladhanTimeFieldSchema,
  Sunset: AladhanTimeFieldSchema,
  Maghrib: AladhanTimeFieldSchema,
  Isha: AladhanTimeFieldSchema,
  Imsak: AladhanTimeFieldSchema,
  Midnight: AladhanTimeFieldSchema,
  Firstthird: AladhanTimeFieldSchema.optional(),
  Lastthird: AladhanTimeFieldSchema.optional(),
});

export const AladhanDateSchema = z.object({
  readable: z.string().min(1),
  timestamp: z.string().min(1),
  gregorian: z.object({
    date: z.string().regex(/^\d{2}-\d{2}-\d{4}$/),
    format: z.string().optional(),
    day: z.string(),
    weekday: z.object({ en: z.string() }),
    month: z.object({ number: z.number().int(), en: z.string() }),
    year: z.string(),
  }),
  hijri: z.object({
    date: z.string(),
    day: z.string(),
    weekday: z.object({ en: z.string(), ar: z.string().optional() }).optional(),
    month: z.object({ number: z.number().int(), en: z.string(), ar: z.string().optional() }),
    year: z.string(),
  }),
});

export const AladhanMetaSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string().min(1),
  method: z.object({
    id: z.number().int(),
    name: z.string().min(1),
  }),
  school: z.string().optional(),
});

/** Single day entry inside data[] (calendarByCity) or data (timingsByCity) */
export const AladhanDayEntrySchema = z.object({
  timings: AladhanTimingsSchema,
  date: AladhanDateSchema,
  meta: AladhanMetaSchema,
});

/** GET /v1/calendarByCity/{year}/{month} response schema */
export const AladhanCalendarResponseSchema = z.object({
  code: z.literal(200),
  status: z.literal('OK'),
  data: z.array(AladhanDayEntrySchema).min(28).max(31),
});

/** GET /v1/timingsByCity response schema */
export const AladhanTimingsResponseSchema = z.object({
  code: z.literal(200),
  status: z.literal('OK'),
  data: AladhanDayEntrySchema,
});
