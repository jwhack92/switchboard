'use strict';
// After how many days Claude Code deletes a transcript, from its settings (claude-retention.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readRetention, deletesAt } = require('../claude-retention');

function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-retention-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = { claudeDir: path.join(root, 'home', '.claude'), projectPath: path.join(root, 'work'), managedDir: path.join(root, 'managed') };
  return {
    at,
    write(where, name, value) {
      const file = path.join({ user: at.claudeDir, project: path.join(at.projectPath, '.claude'), managed: at.managedDir }[where], name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    },
    read: async (more) => { const { days, from, paused } = await readRetention({ ...at, ...more }); return [days, from, paused]; },
  };
}
const days = (n) => ({ cleanupPeriodDays: n });

test('30 days when nothing is set, else what the user has set', async (t) => {
  const f = folders(t);
  assert.deepEqual(await f.read(), [30, 'default', false]);
  f.write('user', 'settings.json', { theme: 'dark' });
  assert.deepEqual(await f.read(), [30, 'default', false]);
  f.write('user', 'settings.json', '\uFEFF' + JSON.stringify(days(90)));
  assert.deepEqual(await f.read(), [90, 'user', false]);
});

test('a project counts when it says less, its local file first', async (t) => {
  const f = folders(t);
  f.write('user', 'settings.json', days(20));
  f.write('project', 'settings.json', days(5));
  assert.deepEqual(await f.read(), [5, 'project', false]);
  assert.deepEqual(await f.read({ projectPath: null }), [20, 'user', false]);
  f.write('project', 'settings.local.json', days(300)); // but a session of another project deletes after 20
  assert.deepEqual(await f.read(), [20, 'user', false]);
});

test('managed settings come first, the later of their files counts', async (t) => {
  const f = folders(t);
  f.write('user', 'settings.json', days(20));
  f.write('managed', 'managed-settings.json', days(60));
  assert.deepEqual(await f.read(), [60, 'managed', false]);
  f.write('managed', 'managed-settings.d/10-more.json', days(70));
  assert.deepEqual(await f.read(), [70, 'managed', false]);
  f.write('user', 'remote-settings.json', days(80));
  assert.deepEqual(await f.read(), [80, 'managed', false]);
  f.write('user', 'settings.json', '{');
  assert.deepEqual(await f.read(), [80, 'managed', false], 'also when the file of the user is broken');
});

test('with a broken file or a wrong value nothing is deleted', async (t) => {
  const f = folders(t);
  for (const wrong of ['{', days(0), days(1.5), days('30'), days(null)]) {
    f.write('user', 'settings.json', wrong);
    assert.deepEqual(await f.read(), [null, 'user', true], JSON.stringify(wrong));
  }
});

test('its time counts from the last write', () => {
  assert.equal(deletesAt(Date.UTC(2026, 0, 1), 30), Date.UTC(2026, 0, 31));
});
