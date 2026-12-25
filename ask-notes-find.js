'use strict';
// ask-notes-find.js: which notes may answer a question.
//
// A knowledge folder can have a search tool of its own, _kb/kb.py. It is a program out of a folder, so
// it runs only when the user has allowed it for that folder (ask-notes-ipc.js). It gets the question as
// one argument, without a shell, and what it prints is only read for names of notes that are known here
// and for numbers of lines: titles and texts come from the notes themselves. Without the tool, or when it
// fails, the notes are found through the search index, as the search box of the Agent files tab does.

const fs = require('fs');
const path = require('path');
const { findExecutable } = require('./launch-plan');
const { wordsOf, fold, isShort } = require('./search-text');
const { tellingWords, stem } = require('./public/search-rank');
const { linesOf } = require('./ask-notes-text');

const TOOL = path.join('_kb', 'kb.py');
const TOOL_MS = 15_000;
const LEAST_MS = 1000;       // less than this is not worth a second try
const MOST_OUTPUT = 512 * 1024;
const MOST_NOTES = 8;
const MOST_LINES = 5;        // of one note
const LINE_CHARS = 300;
const ABOUT_CHARS = 300;
const MOST_WORDS = 12;       // each is a question to the index, which holds the main thread
const TITLE_COUNTS = 3;
const MOST_LOOKED_AT = 24;   // notes that are read to rank them by their lines

const short = (text, most) => (text.length > most ? text.slice(0, most).toWellFormed().trimEnd() + '\u2026' : text);

/**
 * What the tool printed: [{ name, lines: [n], state, about, texts: Map(n → text) }], as it ranked them. A line that
 * looks different is passed over. A note begins with its name at the start of a line; what is indented belongs to it.
 */
function readToolOutput(output) {
  const found = [];
  let note = null;
  for (const line of String(output).split(/\r?\n/)) {
    const head = /^(\S.*?\.md)(?:\s{2,}(?:\(\d+ of \d+ words\))?\s*(.*))?$/i.exec(line);
    if (head) {
      note = { name: head[1], state: (head[2] || '').trim(), about: '', lines: [], texts: new Map() };
      found.push(note);
      continue;
    }
    if (!/^\s+\S/.test(line)) { if (line.trim()) note = null; continue; }
    if (!note) continue;
    const numbers = /(?:^|;)\s*matching lines:\s*(\d+(?:\s*,\s*\d+)*)\s*$/i.exec(line);
    const text = /^\s+(\d{1,7}): (.*)$/.exec(line);
    if (numbers) note.lines.push(...numbers[1].split(',').map(Number));
    else if (text && note.lines.length) note.texts.set(Number(text[1]), text[2]);
    else if (!note.about && !note.lines.length) note.about = line.trim();
  }
  return found;
}

/** The programs that may be Python, by their full paths: a bare name would first be looked for in the folder it runs in. */
function pythons({ platform = process.platform, env = process.env, files = fs } = {}) {
  if (platform === 'win32') {
    return [['python', []], ['py', ['-3']]].flatMap(([name, before]) => {
      const program = findExecutable(name, { PATH: Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1], PATHEXT: '.EXE' }, files);
      return program ? [{ file: program.path, before }] : [];
    });
  }
  const dirs = String(env.PATH || '').split(':').filter((dir) => dir.startsWith('/'));
  return ['python3', 'python'].flatMap((name) => {
    const file = dirs.map((dir) => path.posix.join(dir, name)).find((one) => { try { return files.statSync(one).isFile(); } catch { return false; } });
    return file ? [{ file, before: [] }] : [];
  });
}

/** The tool of a folder, or null: a file that really lies in it, not a link that leads elsewhere. */
async function toolOf(dir) {
  const file = path.join(dir, TOOL);
  try {
    const [real, root, stat] = await Promise.all([fs.promises.realpath(file), fs.promises.realpath(dir), fs.promises.lstat(file)]);
    const inside = path.relative(root, real);
    return stat.isFile() && inside.toLowerCase() === TOOL.toLowerCase() ? file : null;
  } catch { return null; }
}

/** A sentence for the user. Never the message of the error: it has the command, and with it the question. */
class ToolFailed extends Error {}

/** What the tool prints for a question. execFile as in spawn-off-main.js. */
async function runTool({ execFile, tool, dir, question, env, programs = pythons({ env }), now = Date.now }) {
  if (!programs.length) throw new ToolFailed('Python was not found, which the search tool of this folder needs.');
  const until = now() + TOOL_MS;
  // One argument, and with a blank before it never an option of the tool, whatever it begins with.
  const words = ' ' + question.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  let last = null;
  for (const { file, before } of programs) {
    const timeout = until - now();
    if (last && timeout < LEAST_MS) break;
    const { error, stdout } = await new Promise((resolve) => execFile(file, [...before, '-X', 'utf8', tool, 'find', words], {
      cwd: dir, env: { ...env, NO_COLOR: '1' }, timeout, killSignal: 'SIGKILL', maxBuffer: MOST_OUTPUT, encoding: 'utf8', windowsHide: true, shell: false,
    }, (err, out) => resolve({ error: err, stdout: String(out || '') })));
    if (!error) return stdout;
    if (error.killed || now() >= until) throw new ToolFailed('The search tool of this folder took too long.');
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new ToolFailed('The search tool of this folder printed too much.');
    last = error;
  }
  throw new ToolFailed(typeof last.code === 'number' ? `The search tool of this folder failed (exit code ${last.code}).` : 'The search tool of this folder could not be started.');
}

/** { title, about, body }: what a note says of itself; body: the number of its first line after the frontmatter. */
function aboutOf(lines) {
  let body = 0;
  const said = {};
  if (/^\uFEFF?---[ \t]*$/.test(lines[0])) {
    const end = lines.slice(0, 200).findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
    for (const line of lines.slice(1, Math.max(end, 1))) {
      const field = /^(title|description|hook|summary|about):[ \t]*(.+)$/i.exec(line);
      const value = field && field[2].trim().replace(/^(["'])(.*)\1$/, '$2');
      if (value && !/^[>|][+-]?$/.test(value)) said[field[1].toLowerCase()] ??= value;
    }
    if (end > 0) body = end + 1;
  }
  const first = lines.slice(body, body + 100).find((line) => /^[\p{L}\p{N}"'*_(]/u.test(line.trim()) && !/^(?:[*_-][ \t]|\d+[.)][ \t])/.test(line.trim()));
  return { title: said.title || '', about: short(said.description || said.hook || said.summary || said.about || first?.trim() || '', ABOUT_CHARS), body: body + 1 };
}

/** The words of a question that say something, as the index is asked for them: "posting" also finds "posted". */
function searchWords(question) {
  const words = tellingWords(wordsOf(question)).map((word) => word.replace(/^[("'\[]+|[)"'\].,;:?!]+$/g, '')).filter(Boolean);
  const long = words.filter((word) => !isShort(word));
  const stems = (long.length ? long : words).map((word) => { const root = stem(word); return isShort(root) ? word : root; });
  return [...new Set(stems)].slice(0, MOST_WORDS);
}

/** The numbers of the lines that match best, the best first. weights: word → what it counts; from: the first one that counts. */
function matchingLines(lines, weights, from = 1) {
  const points = [];
  lines.forEach((line, i) => {
    if (i + 1 < from || !line.trim()) return;
    const folded = fold(line);
    let sum = 0;
    for (const [word, weight] of weights) if (folded.includes(word)) sum += weight;
    if (sum) points.push([/^\s*#/.test(line) ? sum / 2 : sum, i + 1]); // a heading only says what comes
  });
  return points.sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, MOST_LINES).map(([, n]) => n);
}

const breathe = () => new Promise(setImmediate);

/**
 * files: the notes of the folder, [{ path, rel, title }]; read(path): their text, as knowledge.read()
 * findRows(type, words): the ids of the search index that have all of these words
 * run(question): what the tool prints, or null when it is not to be asked
 * Answers { notes: [{ path, title, about, lines: [{ n, text }] }], by, why }.
 */
async function findNotes({ question, files, read, findRows, run = null, log }) {
  const lineOf = (lines, n) => ({ n, text: short((lines[n - 1] || '').trim(), LINE_CHARS) });
  const isLine = (lines, n) => n >= 1 && n <= lines.length && !!lines[n - 1].trim();
  const linesIn = async (file) => { const got = await read(file.path); return got.ok ? linesOf(got.content) : null; };
  let why = '';

  if (run) {
    try {
      const at = new Map(files.map((file) => [file.rel.toLowerCase(), file]));
      const hits = new Map();
      for (const hit of readToolOutput(await run(question))) {
        const file = at.get(hit.name.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase());
        if (file && !hits.has(file)) hits.set(file, hit);
      }
      const notes = [];
      for (const [file, hit] of [...hits].slice(0, MOST_NOTES)) {
        const lines = await linesIn(file);
        const own = lines ? aboutOf(lines) : { title: '', about: '' };
        const numbers = [...new Set(hit.lines)].slice(0, MOST_LINES);
        notes.push({
          path: file.path, title: own.title || file.title,
          about: short([/[A-Z]{4}/.test(hit.state) && hit.state, own.about || hit.about].filter(Boolean).join('. '), ABOUT_CHARS),
          lines: lines ? numbers.filter((n) => isLine(lines, n)).map((n) => lineOf(lines, n)) : [],
        });
      }
      if (notes.length) return { notes, by: 'tool', why: '' };
      why = 'The search tool of this folder found no note, so Switchboard looked itself.';
    } catch (err) {
      if (!(err instanceof ToolFailed)) log.warn('[ask-notes] the search tool: ' + (err.code || err.name));
      why = `${err instanceof ToolFailed ? err.message : 'What the search tool of this folder printed could not be read.'} Switchboard looked itself.`;
    }
  }

  const known = new Map(files.map((file) => [file.path, file]));
  const points = new Map();
  const weights = new Map();
  for (const word of searchWords(question)) {
    await breathe();
    const those = new Set(findRows('kb', [word]).map((id) => id.split('\u001f')[0]).filter((file) => known.has(file)));
    if (!those.size) continue;
    const weight = Math.log(1 + known.size / those.size); // a word that is everywhere says little
    weights.set(word, weight);
    for (const file of those) points.set(file, (points.get(file) || 0) + weight * (fold(known.get(file).title + ' ' + known.get(file).rel).includes(word) ? TITLE_COUNTS : 1));
  }
  const ranked = [...points].sort((a, b) => b[1] - a[1]).slice(0, MOST_LOOKED_AT);
  const looked = [];
  for (const [filePath, sum] of ranked) {
    await breathe();
    const file = known.get(filePath);
    const lines = await linesIn(file);
    if (!lines) continue;
    const own = aboutOf(lines);
    const numbers = matchingLines(lines, weights, own.body);
    // Words that stand together in one line answer sooner than the same words far apart.
    const best = numbers.length ? [...weights].reduce((all, [word, weight]) => all + (fold(lines[numbers[0] - 1]).includes(word) ? weight : 0), 0) : 0;
    looked.push({ sum: sum + best, note: { path: file.path, title: own.title || file.title, about: own.about, lines: numbers.map((n) => lineOf(lines, n)) } });
  }
  return { notes: looked.sort((a, b) => b.sum - a.sum).slice(0, MOST_NOTES).map((one) => one.note), by: 'app', why };
}

module.exports = { readToolOutput, pythons, toolOf, runTool, findNotes, aboutOf, matchingLines, searchWords, ToolFailed, TOOL_MS, MOST_NOTES };
