const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { firstStartWords } = require('../public/first-start');
const { findClaude } = require('../claude-found');

// What the app says where there is nothing yet (public/first-start.js), and
// whether a session would find claude (claude-found.js). The page itself is in
// the smoke check.

const NOW = { folder: '', sessions: false, projects: false, plans: false, files: false, claude: true, reading: false, canLookAgain: true };
const words = (place, more) => firstStartWords(place, { ...NOW, ...more });
const ids = (place, more) => words(place, more).actions.map(([id]) => id);

test('an empty computer: every place says what belongs there and leads to the first step', () => {
  for (const place of ['sessions', 'projects', 'plans', 'memory', 'grid']) {
    const { title, text, actions } = words(place);
    assert.ok(title && text, place);
    assert.equal(actions[0][0], place === 'projects' ? 'project' : 'folder', place);
    assert.ok(text.split(/[.!?] /).length <= 3, `${place}: ${text}`);
  }
});

test('a folder without sessions: the button names the folder it starts in', () => {
  assert.deepEqual(words('sessions', { folder: 'work/harbor' }).actions[0], ['start', 'New session in work/harbor']);
  assert.deepEqual(words('plans', { folder: 'work/harbor' }).actions[0], ['plan', 'New session in plan mode in work/harbor']);
  assert.equal(ids('grid', { folder: 'work/harbor' })[0], 'start');
});

test('with something to choose it says so, and has no title', () => {
  const some = { folder: 'a', sessions: true, projects: true, plans: true, files: true };
  for (const place of ['sessions', 'projects', 'plans', 'memory']) {
    assert.match(words(place, some).text, /^Choose/, place);
    assert.equal(words(place, some).title, '', place);
  }
  assert.deepEqual(ids('grid', some), ['find']);
});

test('the field for a new session stands where a session is chosen, once there is a folder', () => {
  assert.equal(words('sessions', { folder: 'a', sessions: true }).box, true);
  for (const more of [{ sessions: true }, { folder: 'a' }, {}]) assert.ok(!words('sessions', more).box, JSON.stringify(more));
  assert.ok(!words('plans', { folder: 'a', sessions: true, plans: true }).box);
});

test('without claude the first thing to do is to install it', () => {
  assert.deepEqual(ids('sessions', { claude: false }), ['install', 'look']);
  assert.deepEqual(ids('sessions', { claude: false, canLookAgain: false }), ['install']);
  assert.match(words('sessions', { claude: false, canLookAgain: false }).text, /restart Switchboard/);
  assert.equal(ids('sessions', { claude: null })[0], 'folder', 'not known is not "missing"');
  assert.equal(ids('sessions', { claude: false, sessions: true, folder: 'a' })[0], 'find', 'sessions can be read without it');
  assert.equal(ids('projects', { claude: false })[0], 'project', 'a project can be made without it');
});

test('a press on "Look again" shows: it looks, and then that claude is still not there', () => {
  assert.equal(words('sessions', { claude: false, looking: true }).actions[1][1], 'Looking…');
  assert.match(words('sessions', { claude: false, stillMissing: true }).text, /^It is still not there\. Install it/);
  assert.deepEqual(ids('sessions', { claude: true, stillMissing: false })[0], 'folder', 'found: the first page');
});

test('a computer whose sessions are still read is not called empty', () => {
  assert.match(words('sessions', { reading: true }).text, /^Reading/);
  assert.deepEqual(ids('sessions', { reading: true }), []);
});

test('every action has a function', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/first-start.js'), 'utf8');
  const block = /const ACTIONS = \{([\s\S]*?)\n {2}\};/.exec(source)[1];
  const known = new Set([...block.matchAll(/^ {4}(\w+): /gm)].map((m) => m[1]));
  for (const id of ['folder', 'project', 'start', 'plan', 'find', 'keys', 'install', 'look']) assert.ok(known.has(id), id);
});

const shell = (file) => () => ({ how: 'shell', file, args: ['-c', 'x'] });
const answers = (err) => (_file, _args, _options, done) => done(err);

test('claude is looked for, and never started', async () => {
  const asked = [];
  await findClaude({ plan: (command) => { asked.push(command); return shell('/bin/bash')(); }, env: {}, platform: 'linux', execFile: answers(null) });
  assert.match(asked[0], /^command -v claude /);
  const find = (plan, platform, err) => findClaude({ plan, env: {}, platform, execFile: answers(err) });
  assert.equal(await find(shell('/bin/bash'), 'linux', null), true);
  assert.equal(await find(shell('/bin/zsh'), 'darwin', { code: 1 }), false);
  assert.equal(await find(shell('/bin/dash'), 'linux', { code: 127 }), false);
  assert.equal(await find(shell('/bin/bash'), 'linux', { killed: true, signal: 'SIGTERM', code: null }), null, 'too slow');
  assert.equal(await find(shell('/bin/bash'), 'linux', { code: 'ENOENT' }), null, 'no shell');
  assert.equal(await find(shell('/usr/bin/nu'), 'linux', { code: 1 }), null, 'a shell that cannot be asked');
  assert.equal(await find(() => ({ how: 'none' }), 'win32'), false);
  const never = () => { throw new Error('nothing is started on Windows'); };
  assert.equal(await findClaude({ plan: () => ({ how: 'direct', file: 'claude.exe' }), env: {}, platform: 'win32', execFile: never }), true);
});
