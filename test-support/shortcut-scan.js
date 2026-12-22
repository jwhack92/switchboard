'use strict';
// Finds the keys that the code acts on, for test/keyboard-keys.test.js.
//
// The handlers are spread over the page's scripts, each next to what it does. This
// reads the few forms they are written in. A form it does not know is not passed
// over: leftOver() names it, and the test fails until it is read here too.
//
// Keys are read off e, ev, evt and event; an entry of a list (item.key) is none.
//
// It sees which keys a file asks for, not with which modifiers: a second meaning of
// a key in the same file is only seen for the keys that work everywhere, which the
// test tries out.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EVENT = String.raw`\b(?:e|ev|evt|event)\.(?:key|code)`;
const TEXT = String.raw`(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")`;

const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');

/** main.js and the page's own scripts, not what is built. */
function scripts() {
  const page = fs.readdirSync(path.join(ROOT, 'public')).filter((name) => name.endsWith('.js') && !name.endsWith('-bundle.js'));
  return ['main.js', ...page.map((name) => 'public/' + name)];
}

/**
 * source → { keys: the names it asks for, left: the lines that read a key in a form not known here }.
 * main: it is main.js. byName: a function of it gets the key as `key` (file-browser.js keyAction).
 */
function keysIn(source, { main = false, byName = false } = {}) {
  const keys = new Set();
  let rest = withoutComments(source);
  /** Takes every match out of the text, so that what stays is what nobody read. */
  const take = (pattern, use) => { rest = rest.replace(new RegExp(pattern, 'g'), (...match) => { use(match); return ' '; }); };
  const texts = (list) => { for (const [, a, b] of list.matchAll(new RegExp(TEXT, 'g'))) keys.add(a ?? b); };
  const names = (body) => { for (const [, quoted, plain] of body.matchAll(/(?:^|[{,])\s*(?:'([^']+)'|([A-Za-z]\w*))\s*:/g)) keys.add(quoted ?? plain); };

  rest = rest.replace(/typeof e\.key\b/g, ' ');
  take(String.raw`${EVENT}(?:\??\.toLowerCase\(\))?\s*[!=]==?\s*${TEXT}`, ([, a, b]) => keys.add(a ?? b));
  take(String.raw`\[([^\][]*)\]\.includes\(${EVENT}\)`, ([, list]) => texts(list));
  take(String.raw`\{([^{}]*)\}\s*\[${EVENT}\]`, ([, body]) => names('{' + body));
  take(String.raw`isLetterKey\(e, ${TEXT}\)`, ([, a, b]) => keys.add(a ?? b));
  take(String.raw`\bkey:\s*'((?:Mod|Ctrl|Alt|Shift|Cmd)-[^']+)'`, ([, key]) => keys.add(key)); // CodeMirror
  if (main) {
    take(String.raw`accelerator:\s*${TEXT}`, ([, a, b]) => keys.add(a ?? b)); // the menu
    take(String.raw`\brole:\s*'(\w+)'`, ([, role]) => keys.add(role));
    take(String.raw`\bkey === '(\w|F\d+)'`, ([, key]) => keys.add(key));     // before-input-event
  }
  if (byName) {
    take(String.raw`\{([^{}]*)\}\s*\[key\]`, ([, body]) => names('{' + body));
    take(String.raw`\bkey === ${TEXT}`, ([, a, b]) => keys.add(a ?? b));
  }
  take(String.raw`keymap\.of\(\[([\s\S]*?)\]\)`, ([, list]) => { for (const [name] of list.matchAll(/\b\w+(?:Keymap|WithTab)\b/g)) keys.add(name); });
  // A table of functions by key, with arrow functions in it: const act = { n: () => ... }[e.key.toLowerCase()]
  take(String.raw`= \{\n((?:\s+\w+: \(\) => .*\n)+)\s+\}\[${EVENT}(?:\.toLowerCase\(\))?\]`, ([, body]) => { for (const [, name] of body.matchAll(/^\s+(\w+):/gm)) keys.add(name); });
  // The keys the user can change: the names of their actions (app-keys.js).
  take(String.raw`AppKeys\.actionOf\(e\)\s*[!=]==\s*'([\w-]+)'`, ([, id]) => keys.add(id));
  take(String.raw`\{([^{}]*)\}\s*\[AppKeys\.actionOf\(e(?:, \{[^{}]*\})?\)\]`, ([, body]) => names('{' + body));
  take(String.raw`(?:WINDOW_SHORTCUTS|SESSION_NAV) = \{\n([\s\S]*?)\n\};`, ([, body]) => { for (const [, name] of body.matchAll(/^ {2}'?([\w-]+)'?:/gm)) keys.add(name); });

  const left = rest.split('\n').filter((line) => new RegExp(EVENT + String.raw`\b`).test(line)).map((line) => line.trim());
  return { keys, left };
}

const readScript = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');

/** keysIn of a script of the app. */
const keysOf = (file) => keysIn(readScript(file), { main: file === 'main.js', byName: file === 'public/file-browser.js' });

module.exports = { scripts, keysIn, keysOf, ROOT };
