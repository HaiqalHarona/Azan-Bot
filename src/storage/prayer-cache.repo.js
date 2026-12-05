const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_REGEX = /^\d{2}:\d{2}$/;
const REQUIRED_PRAYER_KEYS = ['subuh', 'syuruk', 'zohor', 'asar', 'maghrib', 'isyak'];

/**
 * @param {unknown} db
 */
function assertOpenDatabase(db) {
  if (
    !db ||
    db.isOpen === false ||
    typeof db.prepare !== 'function' ||
    typeof db.exec !== 'function'
  ) {
    throw new Error('[Storage Error] Open database handle is required.');
  }
}

/**
 * @param {string} dateSg
 */
function assertIsoDate(dateSg) {
  if (typeof dateSg !== 'string' || !ISO_DATE_REGEX.test(dateSg)) {
    throw new Error(`[Storage Error] Invalid prayer cache date key: ${String(dateSg)}`);
  }
}

/**
 * Validates and normalizes the 6 required prayer time strings.
 * @param {Record<string, unknown>} times
 */
function normalizeTimes(times) {
  if (!times || typeof times !== 'object') {
    throw new Error('[Storage Error] Prayer timings object is required.');
  }

  /** @type {Record<string, string>} */
  const normalized = {};
  for (const key of REQUIRED_PRAYER_KEYS) {
    const value = times[key];
    if (typeof value !== 'string' || !HHMM_REGEX.test(value)) {
      throw new Error(`[Storage Error] Invalid time value for "${key}".`);
    }
    normalized[key] = value;
  }

  return normalized;
}

/**
 * @param {{ date_sg: string, hijri_date: string | null, source: string, timings_json: string, fetched_at?: string }} row
 */
function deserializeRow(row) {
  let parsedJson;
  try {
    parsedJson = JSON.parse(row.timings_json);
  } catch (error) {
    throw new Error(
      `[Storage Error] Corrupted timings_json for ${row.date_sg}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  return {
    date: row.date_sg,
    hijriDate: row.hijri_date ?? null,
    source: row.source,
    times: normalizeTimes(parsedJson),
    fetchedAt: row.fetched_at ?? null,
  };
}

/**
 * Creates a SQLite repository for `prayer_times_cache`.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createPrayerCacheRepo(db) {
  assertOpenDatabase(db);

  const UPSERT_SQL = `
    INSERT INTO prayer_times_cache (date_sg, hijri_date, source, timings_json, fetched_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(date_sg) DO UPDATE SET
      hijri_date = excluded.hijri_date,
      source = excluded.source,
      timings_json = excluded.timings_json,
      fetched_at = datetime('now')
  `;

  return {
    /**
     * Retrieves a cached prayer entry by YYYY-MM-DD date key (optionally scoped by provider source).
     * @param {string} dateSg
     * @param {string} [source]
     */
    getByDate(dateSg, source) {
      assertOpenDatabase(db);
      assertIsoDate(dateSg);

      const cleanSource = typeof source === 'string' && source.trim() ? source.trim() : null;
      const row = cleanSource
        ? db
            .prepare(
              'SELECT date_sg, hijri_date, source, timings_json, fetched_at FROM prayer_times_cache WHERE date_sg = ? AND source = ?',
            )
            .get(dateSg, cleanSource)
        : db
            .prepare(
              'SELECT date_sg, hijri_date, source, timings_json, fetched_at FROM prayer_times_cache WHERE date_sg = ?',
            )
            .get(dateSg);

      return row ? deserializeRow(row) : null;
    },

    /**
     * Upserts a single normalized prayer day entry.
     * @param {{ date: string, hijriDate?: string | null, times: Record<string, string> }} entry
     * @param {string} [source]
     * @returns {number}
     */
    save(entry, source = 'aladhan') {
      assertOpenDatabase(db);
      if (!entry || typeof entry !== 'object') {
        throw new Error('[Storage Error] Prayer entry object is required.');
      }
      assertIsoDate(entry.date);

      const cleanTimes = normalizeTimes(entry.times);
      const cleanSource = typeof source === 'string' && source.trim() ? source.trim() : 'aladhan';
      const hijriDate =
        typeof entry.hijriDate === 'string' && entry.hijriDate.trim() ? entry.hijriDate.trim() : null;

      db.prepare(UPSERT_SQL).run(
        entry.date,
        hijriDate,
        cleanSource,
        JSON.stringify(cleanTimes),
      );
      return 1;
    },

    /**
     * Atomically upserts a month of normalized prayer entries.
     * @param {Array<{ date: string, hijriDate?: string | null, times: Record<string, string> }>} entries
     * @param {string} [source]
     * @returns {number}
     */
    saveMonth(entries, source = 'aladhan') {
      assertOpenDatabase(db);
      if (!Array.isArray(entries)) {
        throw new Error('[Storage Error] entries must be an array.');
      }
      if (entries.length === 0) {
        return 0;
      }

      const cleanSource = typeof source === 'string' && source.trim() ? source.trim() : 'aladhan';
      const stmt = db.prepare(UPSERT_SQL);

      db.exec('BEGIN;');
      try {
        for (const entry of entries) {
          if (!entry || typeof entry !== 'object') {
            throw new Error('[Storage Error] Prayer entry object is required.');
          }
          assertIsoDate(entry.date);
          const cleanTimes = normalizeTimes(entry.times);
          const hijriDate =
            typeof entry.hijriDate === 'string' && entry.hijriDate.trim()
              ? entry.hijriDate.trim()
              : null;

          stmt.run(entry.date, hijriDate, cleanSource, JSON.stringify(cleanTimes));
        }
        db.exec('COMMIT;');
      } catch (error) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore if transaction already rolled back
        }
        throw error;
      }

      return entries.length;
    },

    /**
     * Counts cached days from `fromDateSg` (inclusive) onward (optionally scoped by provider source).
     * @param {string} fromDateSg
     * @param {string} [source]
     * @returns {number}
     */
    countRemainingCachedDays(fromDateSg, source) {
      assertOpenDatabase(db);
      assertIsoDate(fromDateSg);

      const cleanSource = typeof source === 'string' && source.trim() ? source.trim() : null;
      const row = cleanSource
        ? db
            .prepare(
              'SELECT COUNT(*) AS count FROM prayer_times_cache WHERE date_sg >= ? AND source = ?',
            )
            .get(fromDateSg, cleanSource)
        : db
            .prepare('SELECT COUNT(*) AS count FROM prayer_times_cache WHERE date_sg >= ?')
            .get(fromDateSg);

      return Number(row?.count ?? 0);
    },

    /**
     * Deletes cached prayer entries strictly older than `cutoffDateSg` (`YYYY-MM-DD`).
     * @param {string} cutoffDateSg
     * @returns {number} Number of deleted rows.
     */
    pruneOlderThan(cutoffDateSg) {
      assertOpenDatabase(db);
      assertIsoDate(cutoffDateSg);

      const result = db
        .prepare('DELETE FROM prayer_times_cache WHERE date_sg < ?')
        .run(cutoffDateSg);

      return Number(result?.changes ?? 0);
    },
  };
}
