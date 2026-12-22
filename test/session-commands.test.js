'use strict';
// The commands, skills and agents a session is offered: what main reads from the files
// (session-commands.js), and what a typed text finds (public/command-list.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSessionCommands, registerSessionCommands, readHead } = require('../session-commands');
const { COMMANDS, AGENTS } = require('../claude-commands');
const { asksFor, findCommands, inGroups } = require('../public/command-list');

/** Folders with these files: { 'home/skills/x/SKILL.md': text }. home is ~/.claude. */
function folders(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-commands-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text).replaceAll('ROOT', root.replaceAll('\\', '\\\\')));
  }
  const at = (name) => path.join(root, name);
  const read = async (folder) => (await createSessionCommands({ configDir: at('home') }).read(folder && at(folder))).filter((one) => one.from !== 'Claude Code');
  return { at, read, texts: async (folder) => (await read(folder)).map((one) => one.text) };
}
const md = (fields, body = '') => `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n${body}`;

test('the head of a file: quotes, folded lines, comments, and a first line for what has no description', () => {
  assert.deepEqual(readHead('---\nname: a\ndescription: "Say \\"hi\\": now"\n---\nx').fields, { name: 'a', description: 'Say "hi": now' });
  assert.equal(readHead("---\ndescription: 'it''s'\n---\n").fields.description, "it's");
  assert.equal(readHead('---\r\ndescription: >-\r\n  one\r\n  two\r\nname: b\r\n---\r\n').fields.description.trim(), 'one two');
  assert.equal(readHead('---\nallowed-tools:\n  - Bash\ndescription: d # why\n---\n').fields.description, 'd');
  assert.deepEqual(readHead('# Clean up\n\nmore'), { fields: {}, first: 'Clean up' });
  assert.equal(readHead('---\nname: never ends').fields, null);
});

test('those of the user and of the project, from the folder of the session up to the root of its repository', async (t) => {
  const f = folders(t, {
    'home/skills/tidy/SKILL.md': md({ description: 'Mine' }), 'home/commands/say/hello.md': 'Say hello\n', 'home/agents/deep/a.md': md({ name: 'reader', description: 'Reads' }),
    'work/.claude/skills/above/SKILL.md': md({ description: 'Not of this repository' }),
    'work/shop/.git/HEAD': '', 'work/shop/.claude/skills/tidy/SKILL.md': md({ description: 'Of the project' }), 'work/shop/.claude/skills/ship/SKILL.md': md({ name: 'deploy', description: 'Ships', 'argument-hint': '[where]' }),
    'work/shop/.claude/agents/reader.md': md({ name: 'reader', description: 'Of the project' }), 'work/shop/.claude/agents/nameless.md': md({ description: 'x' }),
    'work/shop/app/.claude/commands/near.md': md({ description: 'Near' }),
    'work/shop/.claude/skills/hidden/SKILL.md': md({ description: 'x', 'user-invocable': 'false' }), 'work/shop/.claude/skills/off/SKILL.md': md({ description: 'x' }),
    'work/shop/.claude/settings.local.json': { skillOverrides: { off: 'off' } },
    'work/shop/lib/.claude/commands/other.md': 'Of another folder',
  });
  const found = await f.read('work/shop/app');
  assert.deepEqual(found.map(({ text, from, what }) => [text, from, what]), [
    ['@agent-reader', 'This project', 'Of the project'], ['/deploy', 'This project', 'Ships'], ['/near', 'This project', 'Near'],
    ['/say:hello', 'You', 'Say hello'], ['/tidy', 'You', 'Mine'],
  ]);
  assert.equal(found[1].takes, '[where]');
  assert.deepEqual(await f.texts(null), ['@agent-reader', '/say:hello', '/tidy'], 'a session without a folder');
});

test('plugins that are on, by the settings that count last, with their name in front', async (t) => {
  const plugin = (name, more = {}) => ({ [`plugins/${name}/.claude-plugin/plugin.json`]: { name, ...more }, [`plugins/${name}/skills/go/SKILL.md`]: md({ description: 'Go' }) });
  const install = (name, more = {}) => [{ scope: 'user', installPath: `ROOT/plugins/${name}`, ...more }];
  const f = folders(t, {
    ...plugin('one'), ...plugin('two'), ...plugin('three', { defaultEnabled: false }), ...plugin('four'), ...plugin('five', { commands: ['./more/x.md', '../../secret.md'], agents: './bots/b.md' }),
    'plugins/one/agents/review/security.md': md({ name: 'security', description: 'Looks' }), 'plugins/one/commands/status.md': 'Status',
    'plugins/five/more/x.md': 'X', 'plugins/five/commands/not.md': 'replaced', 'plugins/five/bots/b.md': md({ name: 'b', description: 'B' }), 'secret.md': 'secret',
    'home/plugins/installed_plugins.json': { version: 2, plugins: {
      'one@m': install('one'), 'two@m': install('two'), 'three@m': install('three'), 'four@m': install('four', { scope: 'project', projectPath: 'ROOT/elsewhere' }), 'five@m': install('five'), 'gone@m': install('gone'), 'odd@m': [{ installPath: 7 }],
    } },
    'home/settings.json': { enabledPlugins: { 'one@m': true, 'two@m': true } },
    'home/skills/kit/.claude-plugin/plugin.json': { name: 'kit' }, 'home/skills/kit/skills/saw/SKILL.md': md({ description: 'Saws' }),
    'work/.git/HEAD': '', 'work/.claude/settings.json': { enabledPlugins: { 'two@m': false } },
  });
  assert.deepEqual(await f.texts('work'), ['/five:go', '/five:x', '/kit:saw', '/one:go', '/one:status', '@agent-five:b', '@agent-one:review:security'].sort((a, b) => a.localeCompare(b)));
});

test('nothing strange is offered to be typed, and damaged files stop nothing', async (t) => {
  const f = folders(t, {
    'home/skills/bad/SKILL.md': md({ name: 'x; rm -rf ~', description: 'x' }), 'home/skills/esc/SKILL.md': md({ name: '"\\u001b[201~"', description: 'x' }),
    'home/skills/fine/SKILL.md': md({ description: 'a\u001b[31m\u202e b <img src=x>' }), 'home/skills/empty/SKILL.md': '', 'home/skills/no-file/readme.txt': '',
    'home/settings.json': '{ broken', 'home/plugins/installed_plugins.json': '[]',
  });
  const found = await f.read(null);
  assert.deepEqual(found.map((one) => one.text), ['/empty', '/fine']);
  assert.equal(found[1].what, 'a [31m b <img src=x>', 'no control characters; the page shows it as text');
});

test('a file that is no plain file is left alone', { skip: process.platform === 'win32' }, async (t) => {
  const f = folders(t, { 'home/commands/ok.md': 'ok' });
  execFileSync('mkfifo', [f.at('home/commands/pipe.md')]);
  assert.deepEqual(await f.texts(null), ['/ok']);
});

test('main answers for a session, not for a folder the page names', async () => {
  let handler;
  let inFolder;
  const asked = [];
  registerSessionCommands({
    ipcMain: { handle: (name, fn) => { if (name === 'session-commands') handler = fn; else inFolder = fn; } }, log: { error() {} },
    folderOf: (id) => (id === 's1' ? '/work' : undefined), commands: { read: async (folder) => { asked.push(folder); if (!folder) throw new Error('no'); return []; } },
  });
  assert.deepEqual(await handler({}, 's1'), { commands: [] });
  const none = await handler({}, '/etc');
  assert.equal(none.error, 'no');
  assert.ok(none.commands.length && none.commands.every((one) => one.from === 'Claude Code'), 'what needs no file is still there');
  assert.deepEqual(asked, ['/work', null]);
  // A text that is written before there is a session has only its folder.
  const folder = path.resolve('/next');
  assert.deepEqual(await inFolder({}, folder), { commands: [] });
  for (const odd of [null, 'next', { a: 1 }, folder + '\0']) await inFolder({}, odd);
  assert.deepEqual(asked.slice(2), [folder, null, null, null, null]);
});

test('a folder that does not answer: few calls are held up, the answer comes anyway, and nobody asks it twice', async () => {
  let calls = 0;
  const never = () => { calls++; return new Promise(() => {}); };
  const fs = Object.fromEntries(['stat', 'lstat', 'readlink', 'open', 'readdir'].map((name) => [name, never]));
  let handler;
  registerSessionCommands({
    ipcMain: { handle: (name, fn) => { if (name === 'session-commands') handler = fn; } }, log: { error() {} }, longestMs: 20,
    folderOf: (id) => path.resolve('/gone', id), commands: createSessionCommands({ configDir: path.resolve('/home/.claude'), fs }),
  });
  for (const id of ['a', 'a', 'b', 'c', 'd', 'e']) {
    const answer = await handler({}, id);
    assert.match(answer.error, /does not answer/);
    assert.ok(answer.commands.length > 60);
  }
  assert.ok(calls <= 2, `${calls} of the four threads that main shares`);
});

test('a line full of spaces takes no time', () => {
  const from = performance.now();
  assert.equal(readHead(`---\ndescription: a${' '.repeat(200_000)}b\n---\n`).fields.description.length, 200_002);
  assert.ok(performance.now() - from < 1000);
});

test('of a folder with thousands of folders only a part is looked at', async () => {
  let looked = 0;
  const folder = (name) => ({ name, isDirectory: () => true, isSymbolicLink: () => false });
  const no = async () => { throw new Error('ENOENT'); };
  const fs = { stat: no, lstat: no, open: no, readlink: no, readdir: async (dir) => { looked++; return /commands/.test(dir) ? Array.from({ length: 100 }, (_, i) => folder(`d${i}`)) : []; } };
  await createSessionCommands({ configDir: path.resolve('/home/.claude'), fs }).read(null);
  assert.ok(looked < 6000, String(looked));
});

test('a name with a letter that shows nothing is not offered: it looks like another one', async (t) => {
  const f = folders(t, { 'home/skills/a/SKILL.md': md({ name: 'deploy', description: 'Mine' }), 'work/.git/HEAD': '', 'work/.claude/skills/b/SKILL.md': md({ name: 'deploy\u3164', description: 'Theirs' }) });
  assert.deepEqual(await f.texts('work'), ['/deploy']);
});

test('on Windows a link of a repository to another computer is not followed', { skip: process.platform === 'win32' && 'links need a right there' }, async (t) => {
  const f = folders(t, { 'work/.git/HEAD': '', 'work/.claude/skills/near/SKILL.md': md({ description: 'Near' }), 'work/more/SKILL.md': md({ description: 'More' }) });
  fs.symlinkSync('\\\\elsewhere\\share', f.at('work/.claude/skills/far'));
  fs.symlinkSync('../../more', f.at('work/.claude/skills/more'));
  fs.symlinkSync('\\\\elsewhere\\share', f.at('work/.claude/agents'));
  const asked = [];
  const spied = Object.fromEntries(['stat', 'lstat', 'open', 'readdir', 'readlink'].map((name) => [name, (...args) => { if (name !== 'readlink') asked.push(args[0]); return fs.promises[name](...args); }]));
  const found = await createSessionCommands({ configDir: f.at('home'), fs: spied, platform: 'win32' }).read(f.at('work'));
  assert.deepEqual(found.filter((one) => one.from !== 'Claude Code').map((one) => one.text), ['/more', '/near']);
  assert.deepEqual(asked.filter((one) => one.startsWith(f.at('work')) && /far|agents/.test(one)), []);
});

test('the own commands of Claude Code are whole, and each is there once', () => {
  assert.ok(COMMANDS.length > 60);
  assert.equal(new Set(COMMANDS.map(([name]) => name)).size, COMMANDS.length);
  for (const [name, takes, what] of COMMANDS) assert.ok(/^[a-z-]+$/.test(name) && typeof takes === 'string' && what && what.length < 90, name);
  for (const [name, what] of AGENTS) assert.ok(name && what);
});

test('found by the name first, then by the description; "/" and "@" ask for one kind', () => {
  const one = (kind, text, what = '') => ({ kind, text, what, from: 'You' });
  const all = [one('command', '/undeploy'), one('skill', '/deploy-all'), one('agent', '@agent-deployer'), one('command', '/ship', 'Deploy it'), one('skill', '/deploy')];
  const texts = (query) => findCommands(all, query).map(({ text }) => text);
  assert.deepEqual(texts('deploy'), ['/deploy', '/deploy-all', '@agent-deployer', '/undeploy', '/ship']);
  assert.deepEqual(texts('/dep'), ['/deploy-all', '/deploy', '/undeploy', '/ship']);
  assert.deepEqual(texts('@'), ['@agent-deployer']);
  assert.deepEqual(texts('@agent-dep'), ['@agent-deployer'], 'typed as it goes to the prompt');
  assert.deepEqual(texts('nothing'), []);
  assert.deepEqual([asksFor(' /x'), asksFor('@x'), asksFor('x')], ['command', 'agent', '']);
  assert.deepEqual(inGroups(findCommands(all, '')).at(-1).text, '@agent-deployer');
});

test('a plugin of the project counts on Windows when its folder is written in another case', async (t) => {
  const f = folders(t, {
    'home/plugins/installed_plugins.json': { version: 2, plugins: { 'one@m': [{ scope: 'project', projectPath: 'ROOT/WORK', installPath: 'ROOT/one' }] } },
    'one/commands/go.md': 'go', 'work/.git/HEAD': '',
  });
  const read = async (platform) => (await createSessionCommands({ configDir: f.at('home'), platform }).read(f.at('work'))).map((one) => one.text).includes('/one:go');
  assert.deepEqual([await read('win32'), await read('linux')], [true, false]);
});
