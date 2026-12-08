import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Events } from 'discord.js';

const EXPECTED_COMMANDS = [
  'status',
  'shahada',
  'list-azan-timings',
  'current-prayer',
  'manage-member',
  'list-azan-members',
  'mode',
  'manage-reminder',
  'manage-azan',
  'test',
];

describe('Discord.js commands and events structure', () => {
  it('exports valid SlashCommandBuilder data and execute handler for all 10 commands', async () => {
    const commandsDir = path.resolve('src/commands');
    const folders = fs.readdirSync(commandsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    const loaded = new Map();

    for (const folder of folders) {
      const folderPath = path.join(commandsDir, folder.name);
      const files = fs.readdirSync(folderPath).filter((f) => f.endsWith('.js'));

      for (const file of files) {
        const mod = await import(pathToFileURL(path.join(folderPath, file)).href);
        const cmd = mod.default ?? mod;
        assert.ok('data' in cmd && 'execute' in cmd, `${file} must export data and execute`);
        assert.equal(typeof cmd.execute, 'function');
        const json = cmd.data.toJSON();
        loaded.set(json.name, json);
      }
    }

    assert.equal(loaded.size, EXPECTED_COMMANDS.length);
    for (const name of EXPECTED_COMMANDS) {
      const json = loaded.get(name);
      assert.ok(json, `Expected command "${name}" to exist`);
      assert.ok(json.description && json.description.length > 0);
    }
  });

  it('exports valid gateway event handlers using discord.js Events enum', async () => {
    const eventsDir = path.resolve('src/events');
    const files = fs.readdirSync(eventsDir).filter((f) => f.endsWith('.js'));
    const eventNames = new Set();

    for (const file of files) {
      const mod = await import(pathToFileURL(path.join(eventsDir, file)).href);
      const evt = mod.default ?? mod;
      assert.ok('name' in evt && 'execute' in evt, `${file} must export name and execute`);
      assert.equal(typeof evt.execute, 'function');
      eventNames.add(evt.name);
    }

    assert.ok(eventNames.has(Events.ClientReady));
    assert.ok(eventNames.has(Events.InteractionCreate));
  });
});
