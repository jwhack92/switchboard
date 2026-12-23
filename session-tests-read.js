'use strict';
// session-tests-read.js: the last tests that a session ran itself, for its details
// (public/sidebar-details.js): the command, how it ended and what it said, to compare with
// "all tests pass". Read from the end of its transcript.
//
// Only what is known is said. The exit code is that of the last command of a line, so of
// "npm test | tail -5" it says nothing about the tests, and of "npm run lint && npm test" an error
// may be that of the first. Tests that an agent ran are not
// looked for, and a script with a name of its own is not known to be one.
//
// Runs in workers/session-files.js, never on the main thread. The texts go to the page as
// one plain line each, and are only ever set as text there.

const { linesFromEnd } = require('./transcript-tail');
const { plainLine } = require('./session-notify');
const { isRecord } = require('./values');

const COMMAND_MOST = 120;
const SAID_MOST = 160;
const COMMAND_READ = 30000;          // a file can be written in front of the tests
const PROGRAM_READ = 2000;
const OUTPUT_END = 20000;             // a summary stands at the end
const BYTES_MAX = 32 * 1024 * 1024;   // as session-asked-read.js

const CALL_ID = /"id":"([^"\\]+)"/g;
const RESULT_ID = /"tool_use_id":"([^"\\]+)"/g;
const MESSAGE_ID = /"id":"(msg_[^"\\]+)"/;
const SHELLS = ['Bash', 'PowerShell'];

// What may stand before the program: a value for it, and programs that start another one.
const BEFORE = new RegExp(`^(?:${[
  '!|if|while|until|then|else|do|sudo|time|env|command|nohup|xvfb-run|-a|cross-env', '[A-Za-z_]\\w*=\\S*', '\\$[\\w:]+\\s*=', 'nice(?:\\s+-n\\s+\\d+)?',
  'timeout(?:\\s+-\\S+)*\\s+\\d+[smh]?', '(?:npx|bunx|(?:pnpm|yarn)\\s+(?:exec|dlx))(?:\\s+(?:-y|--yes|--no-install))?', 'bundle\\s+exec', '(?:uv|poetry|pipenv)\\s+run', 'cmd(?:\\.exe)?\\s+/c',
  '(?:\\S*[\\\\/])?python[\\d.]*(?:\\.exe)?(?:\\s+-(?!m\\s)\\S+)*\\s+-m', 'py(?:\\s+-[\\d.]+)?\\s+-m', 'coverage\\s+run\\s+-m',
].join('|')})\\s+`);
const RUNNERS = 'pytest|jest|vitest(?!\\s+(?:watch|dev))|mocha|ava|phpunit|rspec|ctest|unittest|nosetests|tox|vstest\\.console|Invoke-Pester';
// A script by its name: "test", "test:unit", and not "test:watch" or "test-data".
const SCRIPT = '(?:t|tests?(?!\\S*[:._-](?:watch|generate|data|setup|update|report|types|lint|build|clean|install|server|ui|open|fixtures)(?!\\w))(?:[:._-][\\w:.-]*)?)';
const TESTS = new RegExp(`^(?:${[
  `(?:\\S*[\\\\/])?(?:npm|pnpm|yarn|bun)(?:\\.cmd)?(?:\\s+(?:(?:--prefix|--filter|--workspace|--cwd|workspace|-w|-C|-F)\\s+\\S+|-(?!(?:-prefix|-filter|-workspace|-cwd|w|C|F)\\s)\\S+))*(?:(?:\\s+run(?:\\s+-\\S+)*)?\\s+${SCRIPT}|\\s+(?:${RUNNERS}|playwright\\s+test))`,
  'node(?:\\s+(?:(?:--import|--require|-r|--loader|--experimental-loader|--conditions)\\s+\\S+|-(?!(?:-import|-require|r|-loader|-experimental-loader|-conditions)\\s)\\S+))*?\\s+--test',
  `(?:\\S*[\\\\/])?(?:${RUNNERS})(?:\\.exe|\\.cmd)?`,
  'cargo(?:\\s+\\+\\S+)?(?:\\s+-\\S+)*\\s+(?:t|test|nextest\\s+run)',
  'make(?:\\s+(?:-C\\s+\\S+|-(?!C\\s)\\S+))*\\s+test',
  '(?:go|deno|dotnet|mix|swift|flutter|dart|rake|playwright|bazel|zig\\s+build)(?:\\s+-\\S+)*\\s+(?:test|vstest)',
  'cypress\\s+run',
  '(?:\\S*[\\\\/])?(?:mvnw?|gradlew?)(?:\\.cmd|\\.bat)?\\s+(?:\\S+\\s+)*?(?:\\S*:)?(?:test|\\w+Test|verify|check)',
].join('|')})(?=\\s|$)`);
const NO_RUN = /\s(?:-h|--help|--version|--listTests|--list|--list-tests|--collect-only|--co|--fixtures|--markers|--no-run|--dry-run|--showConfig|--clearCache|--init|--task|-DskipTests(?:=true)?|-Dmaven\.test\.skip(?:=true)?|-x\s+(?:\S*:)?test)(?=\s|$)|^(?:go\s.*\s-(?:list|c)|make\s(?:.*\s)?-n)(?=\s|$)/;
// These end without an error although a test failed.
const HIDES_FAILURE = /\s(?:-Dmaven\.test\.failure\.ignore(?:=true)?|-fn|--fail-never)(?=\s|$)|^make\s(?:.*\s)?-i(?=\s|$)|^Invoke-Pester\b(?!.*\s-(?:EnableExit|CI)\b)/;
const MAY_NAME_TESTS = /test|jest|mocha|ava|phpunit|rspec|pester|tox|verify|check|cypress|\bt\b/i;
// Before the tests in "cd app && npm test": when that ends with an error, the error is most likely theirs.
const PREPARES = /^(?:$|(?:cd|pushd|Set-Location|export|source|set|\.)(?=\s)|[A-Za-z_]\w*=\S*$)/;
const PLAIN = /[\w@%+=:,./\\-]/;      // in quotes: a word stays readable, and nothing else can look like a command

/**
 * What a shell makes of a line, read once from left to right: { parts, inner }. parts: text, sign, text, ...
 * with the signs && || | & ; ( ). inner: the same of each $(...) in it, whose exit code nobody sees.
 * Quoted text is no command, nor are a comment and a here-document.
 */
function partsOf(command, isPowerShell) {
  const inner = [];
  const frame = (close) => ({ parts: [''], close, isQuoted: false, depth: 0, heredocs: [] });
  const outer = frame('');
  const frames = [outer];
  const past = (what, from) => { const at = command.indexOf(what, from); return at < 0 ? command.length : at + what.length; };
  const lineEnd = (from) => { const at = command.indexOf('\n', from); return at < 0 ? command.length : at; };
  for (let i = 0; i < command.length; i++) {
    const now = frames.at(-1), c = command[i], two = command.slice(i, i + 2);
    const put = (text) => { now.parts[now.parts.length - 1] += text; };
    const sign = (text) => now.parts.push(text, '');
    const close = () => { inner.push(frames.pop().parts); frames.at(-1).parts[frames.at(-1).parts.length - 1] += '_'; };
    if (c === (isPowerShell ? '`' : '\\')) {
      const next = command.startsWith('\r\n', i + 1) ? '\r\n' : command[i + 1] || '';
      i += next.length;
      put(/^\s/.test(next) && next !== ' ' ? ' ' : PLAIN.test(next) ? c + next : '_');
    } else if (two === '$(' || (!now.isQuoted && /^[<>]\($/.test(two))) { frames.push(frame(')')); i++; }
    else if (c === '`') { if (now.close === '`') close(); else frames.push(frame('`')); }
    else if (c === '"') now.isQuoted = !now.isQuoted;
    else if (now.isQuoted) put(PLAIN.test(c) ? c : '_');
    else if (isPowerShell && /^@['"]$/.test(two)) { i = past(`\n${two[1]}@`, i + 2) - 1; put('_'); }
    else if (isPowerShell && two === '<#') i = past('#>', i + 2) - 1;
    else if (c === "'") {
      const end = past("'", i + 1);
      put(command.slice(i + 1, end - 1).replace(/[^\w@%+=:,./\\-]/g, '_'));
      i = end - 1;
    } else if (c === '#' && !now.parts.at(-1).slice(-1).trim()) i = lineEnd(i) - 1;
    else if (two === '<<' && !isPowerShell && command[i + 2] !== '<') {
      const [all, , word] = /^<<-?[ \t]*(['"]?)([A-Za-z_][\w.-]*)\1/.exec(command.slice(i, i + 100)) || ['<<'];
      if (word) now.heredocs.push(word);
      i += all.length - 1;
      put(' ');
    } else if (c === '\n') {
      sign(';');
      for (const word of now.heredocs.splice(0)) {
        let at = i + 1;
        while (at < command.length && command.slice(at, lineEnd(at)).trim() !== word) at = lineEnd(at) + 1;
        i = lineEnd(at) - 1;
      }
    } else if (two === '&&' || two === '||') { sign(two); i++; }
    else if (two === '>&' || two === '&>') { put(' '); i++; }     // of "2>&1", which ends no command
    else if (c === '|' || c === ';') { sign(c); if (two === '|&') i++; }
    else if (c === '&') { if (!isPowerShell || now.parts.at(-1).trim()) sign(c); }    // PowerShell calls a program with it
    else if (c === '(') { now.depth++; sign(c); }
    else if (c === ')') { if (!now.depth && now.close === ')') close(); else { now.depth--; sign(c); } }
    else put(c);
  }
  return { parts: outer.parts, inner: [...inner, ...frames.slice(1).map(({ parts }) => parts)] };
}

/** Is the end of the line without an error one of the command before `rest` too? rest: sign, text, ... */
function endsWith(rest) {
  let isPassed = false;    // after "&&" the next one runs only when it passed
  for (let n = 0; n < rest.length; n += 2) {
    if (rest[n] === '&&') isPassed = true;
    else if (rest[n] === ')') { isPassed = false; if (!/^\s*(?:\d?>.*)?$/.test(rest[n + 1])) return false; }
    else if (rest[n] === ';') { if (rest.slice(n + 1).some((text, m) => (m % 2 ? !/^[;)]$/.test(text) : text.trim()))) return false; }
    else if (rest[n] !== '(' && !(rest[n] === '|' && isPassed)) return false;
  }
  return true;
}

/**
 * Does this line of a shell run tests? Null, or { isLast, isAlone }.
 *   isLast   when it ends without an error, so did they, all of them
 *   isAlone  when it ends with an error, that is theirs
 */
function testsIn(command, shell = 'Bash') {
  if (typeof command !== 'string' || !MAY_NAME_TESTS.test(command)) return null;
  const { parts, inner } = partsOf(command.slice(0, COMMAND_READ), shell === 'PowerShell');
  let found = null;
  let isMaybe = false;     // after "||": it may not have run
  let isPrepared = true;   // nothing before it in "a && b" can have failed but tests
  const stopsAtError = parts.some((part, n) => n % 2 === 0 && /^\s*set\s+-\w*e/.test(part));
  for (let i = 0, depth = 0; i < parts.length; i += 2) {
    const before = parts[i - 1];
    if (before === '(') depth++;
    else if (before === ')') depth--;
    if (before === '||') isMaybe = true;
    if (/^[;&]$/.test(before) && depth <= 0) { isMaybe = false; if (!stopsAtError) isPrepared = true; }
    const { program, isTurned, isBlock } = programOf(parts[i]);
    if (program === '!') isMaybe = true;    // of a whole ( )
    if (!TESTS.test(program) || NO_RUN.test(program)) { isPrepared &&= PREPARES.test(program); continue; }
    if (found && !found.isLast) { found.isAlone = false; continue; }
    const rest = parts.slice(i + 1);
    const isWhole = command.length <= COMMAND_READ && !isTurned && !isBlock && !isMaybe;
    found = {
      isLast: isWhole && !HIDES_FAILURE.test(program) && endsWith(rest),
      isAlone: isWhole && isPrepared && rest.every((text) => /^(?:\)|;|\s*)$/.test(text)),
    };
  }
  if (inner.some((texts) => texts.some((text, n) => n % 2 === 0 && testsAlone(text)))) return { isLast: false, isAlone: false };
  return found;
}

/** The command without what stands before the program. isBlock: it is in { }, which may belong to an "if". */
function programOf(part) {
  let program = part.trim().slice(0, PROGRAM_READ);
  const isBlock = /^\{|\}$/.test(program);
  program = program.replace(/^\{\s*/, '').replace(/\s*\}$/, '');
  const isTurned = program.startsWith('! ');
  for (let more = program.replace(BEFORE, ''); more !== program; more = program.replace(BEFORE, '')) program = more;
  return { program, isTurned, isBlock };
}
const testsAlone = (part) => { const { program } = programOf(part); return TESTS.test(program) && !NO_RUN.test(program); };

const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((block) => isRecord(block) && typeof block.text === 'string').map((block) => block.text).join('\n') : '');

/** What the call gave, or '' when only the beginning of a long output was kept: a summary stands at the end. */
function outputOf({ block, entry }) {
  const text = textOf(block.content);
  if (isInBackground(text, entry)) return '';    // more came after that
  if (!text.includes('<persisted-output>')) return text;
  const at = text.lastIndexOf('omitted \u2026]');
  return at < 0 ? '' : text.slice(at);
}

const MARK = /^[\s#=\u2139-]+|[\s=-]+$/g;
const COUNT = '(?:pass|fail|error|succeeded|skip|flaky|ignored|pending|todo|did not run)';
// "3 passed (2s)", "Tests: 1 failed, 2 passed", "test result: ok. 5 passed", and not a test with the name "expects 3 passed".
const SUMMARY = new RegExp(`^(?:All )?\\d+ (?:of \\d+ )?(?:tests? |specs? )?(?:completed, \\d+ )?${COUNT}\\w*(?=$|[,;|]| \\(| in | \\d)`
  + '|^(?:pass|fail)(?:ed|ing)?:?\\s+\\d+$|^\\d+% tests passed|^(?:Passed|Failed)!\\s+-'
  + '|(?:^|[\\s\\]:])(?:Tests?(?: Files| Suites| run| Passed)?:?\\s+\\d|test result: \\w|Summary \\[)', 'i');
const HAS_COUNT = /\b\d+ (?:tests? |specs? )?(?:pass|fail|succeeded)|\b(?:pass|fail)[a-z]*!?(?::\s*|\s+)\d/i;
const HAS_FAILURE = /\b[1-9]\d* (?:tests? |specs? )?(?:fail|error)|\b(?:fail|error)[a-z]*!?(?::\s*|\s+)[1-9]/i;
const IS_TEST = /^[\s#]*(?:[\u2713\u2714\u2715\u2716\u00d7\u2717\u2718\u221a\u25cf\u25cb]|(?:not )?ok\b)/;    // the line of one test
// Some give each number a line of its own: "# pass 12", "# fail 0", "2 failed".
const ONE_COUNT = /^(?:(pass|fail)(?:ed|ing)?:?\s+\d+|\d+ (pass|fail)(?:ed|ing)?)(?: \([^()]*\))?$/i;
const kindOf = (line) => { const found = ONE_COUNT.exec(line); return (found?.[1] || found?.[2] || '').toLowerCase(); };

/**
 * The line of the output with the numbers, such as "Tests: 1 failed, 23 passed", or ''. Of several, for
 * several packages, the last that tells of a failure, else the last that counted any.
 */
function summaryOf(output) {
  const found = [];
  // eslint-disable-next-line no-control-regex
  for (const raw of output.slice(-OUTPUT_END).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').split(/\r?\n/)) {
    if (raw.length >= 400 || IS_TEST.test(raw)) continue;
    const line = raw.replace(MARK, '');
    if (!SUMMARY.test(line) || !HAS_COUNT.test(line)) continue;
    const kind = kindOf(line), last = found.at(-1);
    if (kind && last?.kind && last.kind !== kind) found.splice(-1, 1, { line: `${last.line}, ${line}`, kind: '' });
    else found.push({ line, kind });
  }
  const best = found.findLast(({ line }) => HAS_FAILURE.test(line)) || found.findLast(({ line }) => /[1-9]/.test(line)) || found.at(-1);
  return best ? plainLine(best.line, SAID_MOST) : '';
}

const isInBackground = (text, entry) => !!entry.toolUseResult?.backgroundTaskId
  || /(?:^|\n)Command (?:running in background with ID|did not complete within [^\n]{0,40}moved to the background|was (?:manually backgrounded|moved to the background))/.test(text);

/** How the call ended: 'failed', 'ended', 'unknown', 'stopped', 'open' (no result), or null when it never ran. */
function endOf(result, { isLast, isAlone, background, command }) {
  if (!result) return 'open';
  const { block, entry } = result;
  const text = textOf(block.content);
  const [, code, why] = /^(?:Error: )?(?:Exit code (\d+)\s*)?(\[Request interrupted|Command timed out after)?/.exec(text);
  if (entry.toolUseResult?.interrupted === true || why || (code === '124' && /\btimeout\s/.test(command))) return 'stopped';
  // One that ran and failed begins with its exit code. Else it was refused, by the user, a rule or a hook.
  if (block.is_error === true && !code) return null;
  if (background || isInBackground(text, entry)) return 'unknown';
  if (block.is_error === true) return isAlone ? 'failed' : 'unknown';
  return isLast ? 'ended' : 'unknown';
}

/** { command, end, said, ms } of the last tests, or null. ms: when they ended. end: endOf(). */
async function lastTests(file) {
  const results = new Map();          // id -> its line, until the call is met, which stands before it
  let left = BYTES_MAX;
  let isOver = false;                 // Claude wrote more after it: a call without a result gets none any more
  let lastId = null;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) return null;
    if (line.includes('"type":"user"')) {
      for (const [, id] of line.matchAll(RESULT_ID)) results.set(id, line);
      continue;
    }
    if (!line.includes('"type":"assistant"') || line.includes('"isSidechain":true')) continue;
    const [, id] = MESSAGE_ID.exec(line) || [];
    isOver ||= lastId !== null && id !== lastId;
    lastId = id;
    if (!line.includes('"tool_use"')) continue;
    if (SHELLS.some((name) => line.includes(`"name":"${name}"`))) {
      const found = testsOfLine(line, results, isOver);
      if (found) return found;
    }
    for (const [, id] of line.matchAll(CALL_ID)) results.delete(id);
  }
  return null;
}

function testsOfLine(line, results, isOver) {
  let entry;
  try { entry = JSON.parse(line); } catch { return null; } // it is being written
  if (!isRecord(entry) || entry.isSidechain === true || !Array.isArray(entry.message?.content)) return null;
  for (const block of entry.message.content.filter(isRecord).reverse()) {
    if (block.type !== 'tool_use' || !SHELLS.includes(block.name) || !isRecord(block.input)) continue;
    const tests = testsIn(block.input.command, block.name);
    if (!tests) continue;
    const result = resultOf(results.get(block.id), block.id);
    const end = endOf(result, { ...tests, background: block.input.run_in_background === true, command: block.input.command });
    if (!end) continue;
    return {
      command: plainLine(block.input.command, COMMAND_MOST), end: end === 'open' && isOver ? 'unknown' : end,
      said: result ? summaryOf(outputOf(result)) : '',
      ms: Date.parse((result?.entry || entry).timestamp) || 0,
    };
  }
  return null;
}

function resultOf(line, id) {
  if (!line) return null;
  try {
    const entry = JSON.parse(line);
    const block = entry.message.content.find((one) => one?.type === 'tool_result' && one.tool_use_id === id);
    return block ? { entry, block } : null;
  } catch { return null; }
}

module.exports = { lastTests, testsIn, summaryOf };
