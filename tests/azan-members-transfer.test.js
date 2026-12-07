import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DROPIN_DONE_FILENAME,
  DROPIN_IMPORT_FILENAME,
  exportAzanMembers,
  importAzanMembers,
  processDropInMembersImport,
} from '../src/storage/azan-members-transfer.js';
import { openDatabase } from '../src/storage/database.js';

describe('azan_members export & guild-override bulk import', () => {
  it('exports azan_members rows and overrides guild_id with guild_settings.guild_id on import', () => {
    const { db: sourceDb } = openDatabase(':memory:');
    const { db: targetDb } = openDatabase(':memory:');

    try {
      const oldGuildId = '111111111111111111';
      const newGuildId = '999999999999999999';
      const modId = '222222222222222222';
      const userA = '333333333333333333';
      const userB = '444444444444444444';

      sourceDb.prepare('INSERT INTO guild_settings (guild_id) VALUES (?)').run(oldGuildId);
      sourceDb
        .prepare(
          'INSERT INTO azan_members (guild_id, user_id, added_by, created_at) VALUES (?, ?, ?, ?)',
        )
        .run(oldGuildId, userA, modId, '2026-12-01 08:00:00');
      sourceDb
        .prepare(
          'INSERT INTO azan_members (guild_id, user_id, added_by, created_at) VALUES (?, ?, ?, ?)',
        )
        .run(oldGuildId, userB, null, '2026-12-02 09:00:00');

      const exported = exportAzanMembers(sourceDb);
      assert.equal(exported.sourceGuildId, oldGuildId);
      assert.equal(exported.count, 2);
      assert.equal(exported.members[0].guild_id, oldGuildId);
      assert.equal(exported.members[0].user_id, userA);

      assert.throws(
        () => importAzanMembers(targetDb, exported),
        /\[Members Import Error\].*guild_settings is empty/,
      );

      targetDb.prepare('INSERT INTO guild_settings (guild_id) VALUES (?)').run(newGuildId);
      targetDb
        .prepare('INSERT INTO azan_members (guild_id, user_id, added_by) VALUES (?, ?, ?)')
        .run(newGuildId, userA, null);

      const dryResult = importAzanMembers(targetDb, exported, { dryRun: true });
      assert.equal(dryResult.action, 'dry_run');
      assert.equal(dryResult.targetGuildId, newGuildId);
      assert.equal(dryResult.totalCount, 2);
      assert.equal(dryResult.insertedCount, 1);
      assert.equal(dryResult.skippedExistingCount, 1);

      const imported = importAzanMembers(targetDb, exported);
      assert.equal(imported.action, 'imported');
      assert.equal(imported.targetGuildId, newGuildId);
      assert.equal(imported.insertedCount, 1);
      assert.equal(imported.skippedExistingCount, 1);

      const targetRows = targetDb
        .prepare('SELECT guild_id, user_id, added_by, created_at FROM azan_members ORDER BY user_id ASC')
        .all();
      assert.equal(targetRows.length, 2);
      assert.equal(targetRows[0].guild_id, newGuildId);
      assert.equal(targetRows[0].user_id, userA);
      assert.equal(targetRows[1].guild_id, newGuildId);
      assert.equal(targetRows[1].user_id, userB);
      assert.equal(targetRows[1].created_at, '2026-12-02 09:00:00');
    } finally {
      sourceDb.close();
      targetDb.close();
    }
  });

  it('rejects malformed payloads or invalid user_ids atomically without partial writes', () => {
    const { db } = openDatabase(':memory:');
    try {
      db.prepare('INSERT INTO guild_settings (guild_id) VALUES (?)').run('111111111111111111');

      assert.throws(
        () =>
          importAzanMembers(db, [
            { guild_id: '222222222222222222', user_id: '333333333333333333' },
            { guild_id: '222222222222222222', user_id: 'not-a-snowflake' },
          ]),
        /\[Members Import Error\].*invalid Discord user_id/,
      );

      const count = db.prepare('SELECT COUNT(*) AS count FROM azan_members').get().count;
      assert.equal(count, 0);
    } finally {
      db.close();
    }
  });

  it('auto-imports drop-in azan-members-import.json once and renames to .done.json', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azan-import-'));
    const dbPath = path.join(tempDir, 'azan-bot.db');
    const { db } = openDatabase(dbPath);

    try {
      const targetGuildId = '888888888888888888';
      db.prepare('INSERT INTO guild_settings (guild_id) VALUES (?)').run(targetGuildId);

      assert.equal(processDropInMembersImport(db, ':memory:'), null);
      assert.equal(processDropInMembersImport(db, dbPath), null);

      const importPath = path.join(tempDir, DROPIN_IMPORT_FILENAME);
      const donePath = path.join(tempDir, DROPIN_DONE_FILENAME);
      fs.writeFileSync(
        importPath,
        JSON.stringify({
          members: [
            { guild_id: '111111111111111111', user_id: '555555555555555555' },
            { guild_id: '111111111111111111', user_id: '555555555555555555' },
          ],
        }),
        'utf8',
      );

      const result = processDropInMembersImport(db, dbPath);
      assert.equal(result.action, 'imported');
      assert.equal(result.targetGuildId, targetGuildId);
      assert.equal(result.insertedCount, 1);
      assert.equal(fs.existsSync(importPath), false);
      assert.equal(fs.existsSync(donePath), true);

      const rows = db.prepare('SELECT guild_id, user_id FROM azan_members').all();
      assert.deepEqual(
        rows.map((r) => ({ guild_id: r.guild_id, user_id: r.user_id })),
        [{ guild_id: targetGuildId, user_id: '555555555555555555' }],
      );
    } finally {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
