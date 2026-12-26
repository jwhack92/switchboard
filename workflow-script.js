'use strict';
// workflow-script.js: what a workflow says of itself at the start of its script:
//
//   export const meta = { description: '...', phases: [{ title: '...', detail: '...' }] }
//
// A script is code that came with a transcript. It is never run or evaluated: the
// literal is read letter by letter, and what is no plain text, list or object in
// it is left out. What is asked for is the same whatever else stands there.
//
// Pure Node: no Electron.

const fs = require('fs');

const HEAD_BYTES = 16 * 1024;     // meta stands at the start
const SCRIPT_MOST = 1024 * 1024;  // a larger file is no script
const DEEPEST = 20;

const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
const NAME = /[\p{ID_Start}$_][\p{ID_Continue}$]*/uy;
const PAIR = { '{': '}', '[': ']', '(': ')' };

/** The literal that begins at text[at] as Map, Array or string. What cannot be read is undefined. */
function readLiteral(text, at) {
  const is = (what) => text.startsWith(what, at);

  function skipBlanks() {
    for (;;) {
      while (at < text.length && /\s/.test(text[at])) at++;
      if (is('//')) at = endOf('\n'); else if (is('/*')) at = endOf('*/', at + 2); else return;
    }
  }
  function endOf(what, from = at) {
    const end = text.indexOf(what, from);
    return end === -1 ? text.length : end + what.length;
  }

  /** In quotes of any kind. undefined when it does not end, or has a value of the program in it. */
  function readText(depth = 0) {
    const quote = text[at++];
    let said = '', isPlain = true;
    for (; at < text.length; at++) {
      const c = text[at];
      if (c === quote) { at++; return isPlain ? said : undefined; }
      if (c === '\n' && quote !== '`') return undefined;
      if (quote === '`' && is('${')) { isPlain = false; at++; skipPart(depth + 1); at--; continue; }
      if (c !== '\\') { said += c; continue; }
      const [all, hex] = /^\\(?:x([\da-f]{2})|u([\da-f]{4})|u\{([\da-f]{1,6})\})/i.exec(text.slice(at, at + 11))?.filter(Boolean) || [];
      if (all) {
        const code = parseInt(hex, 16);
        if (code <= 0x10FFFF) said += String.fromCodePoint(code);
        at += all.length - 1;
        continue;
      }
      const next = text[++at];
      if (next === '\r' && text[at + 1] === '\n') at++;
      else if (next !== '\n' && next !== undefined) said += Object.hasOwn(ESCAPES, next) ? ESCAPES[next] : next;
    }
    return undefined;
  }

  /** Over a bracket and all that is in it. */
  function skipPart(depth) {
    const close = PAIR[text[at++]];
    while (at < text.length) {
      skipBlanks();
      const c = text[at];
      if (c === close) { at++; return; }
      if (PAIR[c] && depth < 200) skipPart(depth + 1); else if (/['"`]/.test(c) && depth < 200) readText(depth + 1); else at++;
    }
  }

  /** To the end of what stands between two commas. */
  function skipRest() {
    while (at < text.length) {
      skipBlanks();
      const c = text[at];
      if (c === ',' || c === '}' || c === ']' || c === ')') return;
      if (PAIR[c]) skipPart(0); else if (/['"`]/.test(c)) readText(); else at++;
    }
  }

  function readValue(depth) {
    skipBlanks();
    const c = text[at];
    let value;
    if (depth < DEEPEST && (c === '{' || c === '[')) value = readList(depth + 1);
    else if (/['"`]/.test(c)) {
      value = readText();
      // A long one is often written in pieces.
      for (skipBlanks(); value !== undefined && text[at] === '+'; skipBlanks()) {
        at++;
        skipBlanks();
        const more = /['"`]/.test(text[at]) ? readText() : undefined;
        value = more === undefined ? undefined : value + more;
      }
    }
    skipBlanks();
    // More comes: it was only the beginning of an expression.
    if (at < text.length && !/[,}\]]/.test(text[at])) { value = undefined; skipRest(); }
    return value;
  }

  function readKey() {
    if (/['"]/.test(text[at])) return readText();
    NAME.lastIndex = at;
    const name = NAME.exec(text)?.[0];
    if (name) at += name.length;
    return name;
  }

  function readList(depth) {
    const isObject = text[at++] === '{', close = isObject ? '}' : ']';
    const found = isObject ? new Map() : [];
    while (at < text.length) {
      skipBlanks();
      if (text[at] === close) { at++; break; }
      if (text[at] === ',') { at++; continue; }
      const from = at;
      if (isObject) {
        const key = readKey();
        skipBlanks();
        if (key !== undefined && text[at] === ':') {
          at++;
          const value = readValue(depth);
          if (value !== undefined) found.set(key, value);
        } else skipRest();
      } else found.push(readValue(depth));
      if (at === from) at++; // a bracket that closes nothing
    }
    return found;
  }

  return readList(0);
}

const textOf = (value) => (typeof value === 'string' ? value : '');

/** { name, description, phases: [{ title, detail }] } in the start of a script, each '' or empty when it is not there. */
function metaOf(script) {
  const none = { name: '', description: '', phases: [] };
  const text = textOf(script).slice(0, HEAD_BYTES);
  const start = /^[ \t]*(?:export[ \t]+)?const[ \t]+meta\s*=\s*(?=\{)/m.exec(text);
  if (!start) return none;
  const meta = readLiteral(text, start.index + start[0].length);
  const phases = meta.get('phases');
  return {
    name: textOf(meta.get('name')), description: textOf(meta.get('description')),
    phases: (Array.isArray(phases) ? phases : []).filter((phase) => phase instanceof Map && textOf(phase.get('title')).trim())
      .map((phase) => ({ title: phase.get('title'), detail: textOf(phase.get('detail')) })),
  };
}

/** Only a script on a drive of this computer. A path of another one would be asked with the name and the password of the user. */
function isLocalScript(file, platform = process.platform) {
  if (typeof file !== 'string' || file.length > 1024 || !/\.js$/i.test(file) || file.includes('\0')) return false;
  return platform === 'win32' ? /^[a-z]:[\\/](?![\\/])[^:]*$/i.test(file) : /^\/(?!\/)/.test(file);
}

/** The start of the script at a path that a transcript names, or ''. */
function readScript(file) {
  if (!isLocalScript(file)) return '';
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > SCRIPT_MOST) return '';
    const opened = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(HEAD_BYTES);
      return head.toString('utf8', 0, fs.readSync(opened, head, 0, HEAD_BYTES, 0));
    } finally { fs.closeSync(opened); }
  } catch { return ''; }
}

module.exports = { metaOf, readScript, isLocalScript, HEAD_BYTES };
