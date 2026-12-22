'use strict';
// The texts that say what did not work, was refused, or needs a decision. This
// finds them in the scripts, and fails for one that was written for the code
// and not for the user:
//   - `error: '…'` and the like in an answer of main, with a word that only the code has
//   - a box that hands on the reason alone: it has to name what was not done
//
//   node test/said-texts.test.js --list     prints them all, to be read in one go

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');
const scripts = (dir) => fs.readdirSync(path.join(ROOT, dir)).filter((name) => name.endsWith('.js') && !/-(bundle|setup)\.js$/.test(name)).map((name) => (dir ? `${dir}/${name}` : name));

const SAYS = new Set(['error', 'why', 'problem', 'reason', 'refused']);
const BOXES = new Set(['alert', 'alertDialog', 'confirmDialog', 'sayFailure', 'showStatusNote', 'showCopyNote', 'showQuickSwitchNote', 'historySay', 'tellIn']);
const JARGON = /\b(cache|IPC|spawn|pty|CLI|boolean|null|undefined|regex|payload|handler|renderer|callback|parse|directory|invalid|unexpectedly|ISO|adopt\w*|re-key\w*)\b|^bad |[!]$/i;

// Said to the code and compared by it, or put in other words before it is shown.
const NOT_SHOWN = [
  /^bad (session id|value|request|budget)/, /^token store|^query |worker/i, // token-stats-view.js, ctx-handoff.js
  /option under cli: on a line/, // the name of a part of a schedule's file
  /^session (ended before it could be adopted|was re-keyed during the move)$/, // open-failure.js, app.js
];
// Whole files whose answers only the log or another script reads.
const INNER = /^(driver-|speech-ipc|token-usage|mcp-bridge|process-|pty-|session-transitions|usage-source|public\/(prompt-screen|terminal-diagnostics|focus-watch|ctx-handoff|session-config)\.js)/;

/** The words of a string or a template, with {} for what is put in, or null. */
function wordsOf(node) {
  if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : null;
  return node.type === 'TemplateLiteral' ? node.quasis.map((one) => one.value.cooked).join('{}') : null;
}

function saidIn(file, source) {
  const said = [];
  const bare = [];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const add = (from) => (function inside(one) { // also of "a ? 'x' : 'y'", "a || 'x'" and "'x' + a"
      if (!one || !['Literal', 'TemplateLiteral', 'ConditionalExpression', 'LogicalExpression', 'BinaryExpression'].includes(one.type)) return;
      const text = wordsOf(one);
      if (text && / /.test(text.trim())) said.push({ at: `${file}:${one.loc.start.line}`, text });
      for (const key of ['consequent', 'alternate', 'left', 'right']) inside(one[key]);
    })(from);
    if (node.type === 'Property' && SAYS.has(node.key.name)) add(node.value);
    if (node.type === 'CallExpression' && BOXES.has(node.callee.name)) {
      node.arguments.forEach(add);
      const [first, options] = node.arguments;
      const named = options?.type === 'ObjectExpression' && options.properties.some((one) => ['title', 'asIs'].includes(one.key?.name));
      if (/^alert(Dialog)?$/.test(node.callee.name) && first?.type === 'MemberExpression' && first.property.name === 'error' && !named) bare.push(`${file}:${node.loc.start.line}`);
    }
    for (const key of Object.keys(node)) if (key !== 'loc') walk(node[key]);
  })(acorn.parse(source, { ecmaVersion: 'latest', locations: true, allowHashBang: true, allowReturnOutsideFunction: true, sourceType: /^import /m.test(source) ? 'module' : 'script' }));
  return { said, bare };
}

const all = () => [...scripts(''), ...scripts('public')].filter((file) => !INNER.test(file)).map((file) => saidIn(file, fs.readFileSync(path.join(ROOT, file), 'utf8')));

if (process.argv.includes('--list')) {
  for (const { at, text } of all().flatMap((one) => one.said)) console.log(`${at}\t${text.replace(/\n/g, '\\n')}`);
} else {
  test('no text that is said has a word that only the code has', () => {
    const said = all().flatMap((one) => one.said);
    assert.ok(said.length > 400, `only ${said.length} were found`);
    assert.deepEqual(said.filter(({ text }) => JARGON.test(text) && !NOT_SHOWN.some((one) => one.test(text))).map(({ at, text }) => `${at} "${text}"`), []);
  });

  test('a box says what was not done, and not only the reason', () => {
    assert.deepEqual(all().flatMap((one) => one.bare), [], 'give it a title, or use sayFailure(what, reason, next)');
  });

  test('what is found', () => {
    const { said, bare } = saidIn('a.js', "f({ error: a ? 'bad id x' : `not ${b} here` }); alert(r.error); alertDialog(r.error, { title: 'Not saved' }); sayFailure('It is gone', e, '');");
    assert.deepEqual(said.map(({ text }) => text), ['bad id x', 'not {} here', 'It is gone']);
    assert.deepEqual(bare, ['a.js:1']);
  });
}
