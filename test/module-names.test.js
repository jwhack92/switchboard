'use strict';
// Every name the app takes from one of its own modules is there. Two branches that are
// each right can be wrong together: one takes a name out of an export list that nothing
// uses, the other begins to use it. Git sees no conflict, and the app says "is not a
// function" when somebody gets there.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', 'public', 'test', 'test-support', 'dist', 'build']);

function sources(dir = ROOT) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

const withoutComments = (text) => text.replace(/\/\*[^]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

/** [{ from, name }] a file takes from modules by a relative path. */
function taken(text) {
  const found = [];
  const add = (from, name) => found.push({ from, name });
  for (const [, names, from] of text.matchAll(/\{([^{}]*)\}\s*=\s*require\(\s*'(\.[^']+)'\s*\)(?!\s*[.(])/g)) {
    for (const part of names.split(',')) {
      const name = /^\s*(\w+)/.exec(part)?.[1];
      if (name) add(from, name);
    }
  }
  for (const [, from, name] of text.matchAll(/require\(\s*'(\.[^']+)'\s*\)\s*\.(\w+)/g)) add(from, name);
  for (const [, as, from] of text.matchAll(/(?:const|let)\s+(\w+)\s*=\s*require\(\s*'(\.[^']+)'\s*\)\s*;/g)) {
    // Not `x.as.name`, and not a parameter or a variable of the same name further in.
    if (new RegExp(`(?:const|let|var)\\s+${as}\\s*=(?!\\s*require)|[(,{]\\s*${as}\\s*[,})]\\s*(?:=>|\\{)`).test(text)) continue;
    for (const [, name] of text.matchAll(new RegExp(`(?<![\\w.$'"\`/-])${as}\\??\\.(\\w+)\\b(?!\\s*=[^=>])`, 'g'))) add(from, name);
  }
  return found;
}

test('the scan finds the ways a name is taken', () => {
  const names = (text) => taken(text).map(({ name }) => name);
  assert.deepEqual(names("const { a, b: c, d = 1 } = require('./x');"), ['a', 'b', 'd']);
  assert.deepEqual(names("require('./x').go();"), ['go']);
  assert.deepEqual(names("const it = require('./x');\nit.go(); that.it.no(); it.set = 1; it?.maybe();"), ['go', 'maybe']);
  assert.deepEqual(names("const { a } = require('./x').make(b);"), ['make']);
});

test('every name taken from a module of the app is one it has', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'module-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const wanted = new Map(); // module -> Map(name -> the files that take it)
  for (const file of sources()) {
    for (const { from, name } of taken(withoutComments(fs.readFileSync(file, 'utf8')))) {
      let module;
      try { module = require.resolve(path.resolve(path.dirname(file), from)); } catch { continue; }
      if (!module.endsWith('.js')) continue;
      if (!wanted.has(module)) wanted.set(module, new Map());
      const names = wanted.get(module);
      names.set(name, [...(names.get(name) || []), path.relative(ROOT, file)]);
    }
  }
  assert.ok(wanted.size > 100, `only ${wanted.size} modules were found`);
  // In a process of its own: a module can open the database when it is loaded.
  const script = `
    const wanted = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    const answer = wanted.map(([file, names]) => {
      let it;
      try { it = require(file); } catch (err) { return { file, error: err.message }; }
      return { file, missing: names.filter((name) => !(name in Object(it))) };
    });
    require('fs').writeSync(1, '\\nANSWER' + JSON.stringify(answer) + '\\n');
    process.exit(0);`;
  const out = execFileSync(process.execPath, ['-e', script], {
    cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], timeout: 60_000, windowsHide: true,
    input: JSON.stringify([...wanted].map(([file, names]) => [file, [...names.keys()]])),
    env: { ...process.env, SWITCHBOARD_DATA_DIR: dir },
  });
  const answers = JSON.parse(/\nANSWER(.*)\n/.exec(out)[1]);
  const missing = answers.flatMap(({ file, missing: names = [] }) => names.map((name) => (
    `${path.relative(ROOT, file)} has no ${name}, which ${wanted.get(file).get(name).join(', ')} takes`)));
  assert.deepEqual(missing, []);
  // Those that need Electron itself cannot be asked here. No other is left out.
  assert.deepEqual(answers.filter(({ error }) => error).map(({ file, error }) => `${path.relative(ROOT, file)}: ${error.split('\n')[0]}`), []);
});
