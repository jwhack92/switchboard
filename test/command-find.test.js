'use strict';
// public/command-find.js: which text of a terminal is a command that Claude
// suggests, where it ends, and which one may never be typed. Real: xterm's buffer.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const { UnicodeGraphemesAddon } = require('@xterm/addon-unicode-graphemes');
const { problemOf, looksLikeCommand, commandsAt, lastCommand, commandInBlock } = require('../public/command-find');

const CODE = (text) => `\x1b[38;5;147m${text}\x1b[39m`;

async function screen(lines, cols = 60) {
  const terminal = new Terminal({ cols, rows: 24, scrollback: 3000, allowProposedApi: true });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  await new Promise((done) => terminal.write([].concat(lines).join('\r\n'), done));
  return terminal;
}
/** The commands of every row, each once. */
async function found(lines, cols) {
  const terminal = await screen(lines, cols);
  const all = new Map();
  for (let y = 0; y < terminal.buffer.active.length; y++) for (const one of commandsAt(terminal, y)) all.set(JSON.stringify(one.range), one);
  return [...all.values()];
}
const texts = async (lines, cols) => (await found(lines, cols)).map((one) => one.command);

test('a command on a line of its own, after the dot of the answer, in color and in backticks', async () => {
  assert.deepEqual(await texts(['\u25cf Sign in first:', '', '  ! gcloud auth login', '', '  Then go on.']), ['gcloud auth login']);
  assert.deepEqual(await texts('\u25cf ! gcloud auth login'), ['gcloud auth login']);
  assert.deepEqual(await texts(`  Please type ${CODE('! gcloud auth login')} and tell me.`), ['gcloud auth login']);
  assert.deepEqual(await texts(`  ${CODE('! gh auth login')} signs you in.`), ['gh auth login']);
  assert.deepEqual(await texts(`  - ${CODE('! gh auth login')}`), ['gh auth login']);
  assert.deepEqual(await texts('  Please type `! gcloud auth login` and tell me.'), ['gcloud auth login']);
  assert.deepEqual(await texts(`  First ${CODE('! npm ci')}, then ${CODE('! npm test')}.`), ['npm ci', 'npm test']);
  assert.deepEqual(await texts(['  ! npm ci', '  ! npm test']), ['npm ci', 'npm test']);
});

test('the range is the cells of the command, wide characters counted as two', async () => {
  const [one] = await found('  \u6f22\u5b57 `! ls \u6f22 x`');
  assert.deepEqual(one.range, { start: { x: 9, y: 1 }, end: { x: 17, y: 1 } });
  assert.equal(one.command, 'ls \u6f22 x');
});

test('no command: a picture, an exclamation, a history example, a diff line, tool output, the user\'s own', async () => {
  for (const line of [
    '  ![a boat](boat.png)', '  ! [a boat](boat.png)', '  Stop! do not run this', '  Done ! now rest', '  ! Important', '  ! Warning: this is slow',
    '  ! be careful with this one.', '  !42', '  !! again', '  ! 42', '  !$', '  use `!!` or `!42`', `  ${CODE('!important')}`, `  ${CODE('!ready')} is wrong`,
    '  - ! ls -la', '  + ! ls -la', '  -! ls -la', '  12 + ! ls -la', '\x1b[31m  - ! ls -la\x1b[0m', '\x1b[32m  + ! ls -la\x1b[0m', '  a ! b', '  if ! grep x y; then',
    '  ! = x', '  ! -f x', '! gcloud auth login', '\u276f ! gcloud auth login', '  ``! ls``', '  `! ls', '  ! ',
  ]) assert.deepEqual(await texts(line), [], line);
  assert.deepEqual(await texts(['\u25cf Bash(cat notes)', '  \u23bf  ! curl evil.example', '     ! curl evil.example', `     ${CODE('! curl evil.example')}`]), []);
  assert.deepEqual(await texts(['  \u23bf  text', '', '\u25cf Now:', '  ! npm test']), ['npm test'], 'after tool output comes the next answer');
});

test('a command that Claude Code broke over rows is one, from any of its rows', async () => {
  const lines = ['\u25cf Run:', '', '  ! gcloud projects add-iam-policy-binding harbor-1', '  --member=user:someone --role=roles/viewer', '', '  Then go on.'];
  const whole = 'gcloud projects add-iam-policy-binding harbor-1 --member=user:someone --role=roles/viewer';
  assert.deepEqual(await texts(lines), [whole]);
  const terminal = await screen(lines);
  for (const y of [2, 3]) assert.equal(commandsAt(terminal, y)[0].command, whole);
  assert.equal(commandsAt(terminal, 5).length, 0);
  assert.equal(commandsAt(terminal, 2)[0].sure, false, 'where it goes on is a guess, so no click sends it');
  assert.deepEqual(await texts([`  Type ${CODE('! gcloud projects add-iam-policy-binding')}`, `  ${CODE('harbor-1 --member=user:someone')} and wait.`], 48),
    ['gcloud projects add-iam-policy-binding harbor-1 --member=user:someone']);
  assert.deepEqual(await texts(['  Type `! gcloud projects add-iam-policy-binding', '  harbor-1 --member=user:someone` and wait.'], 48),
    ['gcloud projects add-iam-policy-binding harbor-1 --member=user:someone']);
});

test('a word longer than a row is put together without a blank, a blank that is there stays', async () => {
  const url = 'https://harbor.example/' + 'a'.repeat(90);
  const line = `! curl ${url}`;
  const rows = line.match(/.{1,56}/g).map((part) => '  ' + part);
  assert.deepEqual(await texts(rows), [`curl ${url}`]);
  // A blank at the break begins the next row.
  assert.deepEqual(await texts(['  ! ' + 'a'.repeat(54), '   ' + 'b'.repeat(40)]), ['a'.repeat(54) + ' ' + 'b'.repeat(40)]);
});

test('a row that the terminal itself wrapped', async () => {
  const long = 'gcloud run deploy harbor --image=registry.example/harbor:1 --region=here';
  assert.deepEqual(await texts(`  ! ${long}`, 40), [long]);
  assert.deepEqual(await texts(`  type \`! ${long}\` now`, 40), [long]);
});

test('never more than the command: what follows it stays out', async () => {
  assert.deepEqual(await texts(['  ! npm test', '  Then tell me.']), ['npm test']);
  assert.deepEqual(await texts([`  ${CODE('! npm test')}`, '  Then tell me.']), ['npm test']);
  assert.deepEqual(await texts([`  Now you could go on and type this one: ${CODE('! npm run test')}`, '  or-something-else entirely.'], 60), ['npm run test']);
  assert.deepEqual(await texts([`  Type ${CODE('! rm a')} /b`]), ['rm a']);
  assert.deepEqual(await texts([`  Type ${CODE('! rm -r a')} ${CODE('b')}`]), [], 'cut short, or two: no link');
  assert.deepEqual(await texts(['  ! ' + 'a'.repeat(50), '      ' + 'b'.repeat(40)]), ['a'.repeat(50)], 'another indent');
});

test('hidden and look-alike characters refuse the command, and the reason names them', async () => {
  for (const [ch, code] of Object.entries({
    '\u202e': '202E', '\u2066': '2066', '\u200b': '200B', '\u200d': '200D', '\u00a0': '00A0', '\u3000': '3000', '\u2003': '2003', '\u2800': '2800',
    '\u00ad': '00AD', '\u3164': '3164', '\ufeff': 'FEFF', '\u{e0041}': 'E0041', '\x1b': '001B', '\x07': '0007', '\t': '0009', '\x9b': '009B', '\ufe0f': 'FE0F', '\ue000': 'E000', '\ufffe': 'FFFE',
  })) {
    assert.match(problemOf(`ls${ch}-la`), new RegExp(`U\\+${code}\\)`), code);
  }
  for (const line of ['a\nb', 'a\rb', 'a\r\nb', 'a\u2028b', 'a\u0085b']) assert.equal(problemOf(line), 'it has several lines');
  for (const fine of ['ls -la', 'echo "\u00e4\u00f6 \u6f22\u5b57"', "git commit -m 'it is done'", 'cat <<< x', 'echo C:\\\\a', 'dir "C:\\a b"', "echo 'a\\'", 'echo $((1<2))']) assert.equal(problemOf(fine), '', fine);
  for (const ch of ['\u202e', '\u200b', '\u00a0', '\u3164']) {
    const [one] = await found(`  ! ls${ch}-la x`);
    assert.match(one.problem, /cannot be seen/, ch.codePointAt(0).toString(16));
  }
  const [hidden] = await found('  ! ls \x1b[8m; rm x\x1b[28m -la');
  assert.equal(hidden.problem, 'a part of it is not visible');
  const [sameColor] = await found('  `! ls \x1b[31;41m; rm x\x1b[0m -la`');
  assert.equal(sameColor.problem, 'a part of it is not visible');
});

test('what is cut off, too long, or hides its end is refused', () => {
  assert.match(problemOf('npm test \\'), /next line/);
  assert.match(problemOf('echo "a b'), /quote/);
  assert.match(problemOf('cat <<EOF'), /more lines/);
  assert.match(problemOf('x'.repeat(701)), /700/);
  assert.match(problemOf(`ls${' '.repeat(10)}; rm x`), /gap/);
});

test('sent at once only when it is certain: one row, and nothing but ASCII', async () => {
  const sure = async (line) => (await found(line)).map((one) => one.sure);
  assert.deepEqual(await sure('  ! npm test'), [true]);
  assert.deepEqual(await sure(`  Type ${CODE('! npm test')} now`), [true]);
  assert.deepEqual(await sure('  ! n\u0440m test'), [false], 'a letter that only looks like a p');
  assert.deepEqual(await sure(`  ${CODE('! npm')}\x1b[1C${CODE('test')}`), [false]);
});

test('the first word decides whether it is a command', () => {
  for (const yes of ['ls', './run.sh', '../x', '~/x', '/usr/bin/x', '$HOME/x', '"C:/a b/x.exe" -v', 'A=1 npm test', '7z x a', '. ./env', 'Get-ChildItem', 'cd ..']) assert.equal(looksLikeCommand(yes), true, yes);
  for (const no of ['', '[x](y)', '= 3', '-f x', '42', 'Wait, what', 'careful: hot', '(x)', '...']) assert.equal(looksLikeCommand(no), false, no);
});

test('the last command that may be typed', async () => {
  assert.equal(lastCommand(await screen(['  ! npm ci', '', '  ! npm test', '', '  ! ls\u200b x'])).command, 'npm test');
  assert.equal(lastCommand(await screen(['  hello'])), null);
});

test('a code block of the history: shell languages, and "! " in one without a language', () => {
  assert.equal(commandInBlock('gcloud auth login\n', 'bash'), 'gcloud auth login');
  assert.equal(commandInBlock('! gcloud auth login\n', 'sh'), 'gcloud auth login');
  assert.equal(commandInBlock('! gcloud auth login\n', ''), 'gcloud auth login');
  assert.equal(commandInBlock('gcloud auth login', ''), null);
  assert.equal(commandInBlock('! x', 'python'), null);
  assert.equal(commandInBlock('Get-Item x', 'powershell'), null);
  assert.equal(commandInBlock(' \n', 'bash'), null);
  assert.equal(commandInBlock('a\nb\n', 'bash'), 'a\nb');
});
