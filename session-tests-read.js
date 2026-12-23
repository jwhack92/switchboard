'use strict';
// session-tests-read.js: the last tests that a session ran itself, for its details
// (public/sidebar-details.js): the command, how it ended and what it said, to compare with
// "all tests pass". Read from the end of its transcript.
//
// Only what is known is said. The exit code is that of the last command of a line, so of
// "npm test | tail -5" it says nothing about the tests. Tests that an agent ran are not
// looked for, and a script with a name of its own is not known to be one.
//
// Runs in workers/session-files.js, never on the main thread. The texts go to the page as
// one plain line each, and are only ever set as text there.

const { linesFromEnd } = require('./transcript-tail');
const { plainLine } = require('./session-notify');
const { isRecord } = require('./values');

const COMMAND_MOST = 120;
const SAID_MOST = 160;
const COMMAND_READ = 10000;          // of a longer one, a script, the beginning says enough
const OUTPUT_END = 20000;             // a summary stands at the end
const BYTES_MAX = 32 * 1024 * 1024;   // as session-asked-read.js

const CALL_ID = /"id":"([^"\\]+)"/g;
const RESULT_ID = /"tool_use_id":"([^"\\]+)"/g;
const SHELLS = ['Bash', 'PowerShell'];

// What may stand before the program: a value for it, and programs that start another one.
const BEFORE = /^(?:!|if|while|until|then|else|do|[A-Za-z_]\w*=\S*|sudo|time|env|npx|bunx|xvfb-run|-a|cross-env|timeout(?:\s+-\S+)*\s+\d+[smh]?|(?:pnpm|yarn|bundle)\s+exec|(?:uv|poetry|pipenv)\s+run|python\S*\s+-m|py\s+-m)\s+/;
const TESTS = new RegExp(`^(?:${[
  '(?:npm|pnpm|yarn|bun)(?:\\.cmd)?(?:\\s+(?:(?:--prefix|--filter|--workspace|--cwd|-w|-C|-F)\\s+\\S+|-(?!(?:-prefix|-filter|-workspace|-cwd|w|C|F)\\s)\\S+))*(?:\\s+run)?\\s+(?:t|test[\\w:.-]*)',
  'node(?:\\s+-\\S+)*?\\s+--test',
  '(?:\\S*[\\\\/])?(?:pytest|jest|vitest(?!\\s+(?:watch|dev))|mocha|ava|phpunit|rspec|ctest|unittest|nosetests|tox|vstest\\.console(?:\\.exe)?|Invoke-Pester)',
  '(?:cargo|go|deno|dotnet|mix|swift|flutter|dart|rake|playwright|bazel|make|zig\\s+build)(?:\\s+-\\S+)*\\s+(?:test|nextest)',
  'cypress\\s+run',
  '(?:\\S*[\\\\/])?(?:mvnw?|gradlew?)(?:\\.cmd|\\.bat)?\\s+(?:\\S+\\s+)*?(?:\\S*:)?(?:test|verify|check)',
].join('|')})(?=\\s|$)`);
const NO_RUN = /\s(?:--help|--version|--listTests|--list|--collect-only|--no-run)(?=\s|$)/;

/** The command without what stands in quotes or in a here-document: that is text, not a command. */
const withoutQuotes = (command) => command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?(?:\n\s*\2(?=\s|$)|$)/g, ' ')
  .replace(/\\\r?\n/g, ' ').replace(/\\[\s'"]/g, '_').replace(/'[^']*'|"[^"]*"/g, '_');

/** Does this line of a shell run tests? { isLast }: is its exit code theirs, or null. */
function testsIn(command) {
  if (typeof command !== 'string') return null;
  const isWhole = command.length <= COMMAND_READ;
  // "2>&1" and "&>" are no ends of a command.
  const parts = withoutQuotes(command.slice(0, COMMAND_READ)).replace(/\d*>&\d|&>/g, ' ').split(/(&&|\|\||[;|&\n])/);
  let found = null;
  for (let i = 0; i < parts.length; i += 2) {
    let part = parts[i].trim().replace(/^[({]\s*/, '').replace(/\s*[)}]$/, '');
    const isTurned = part.startsWith('! ');
    for (let more = part.replace(BEFORE, ''); more !== part; more = part.replace(BEFORE, '')) part = more;
    if (!TESTS.test(part) || NO_RUN.test(part)) continue;
    // After "&&" the next one runs only when they passed. A ";" at the very end changes nothing.
    const rest = parts.slice(i + 1);
    const isEnd = (n) => /[;\n]/.test(rest[n]) && !rest.slice(n + 1).some((text) => /[^;\s]/.test(text));
    found = { isLast: isWhole && !isTurned && rest.every((sign, n) => n % 2 || sign === '&&' || isEnd(n)) };
  }
  return found;
}

const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((block) => isRecord(block) && typeof block.text === 'string').map((block) => block.text).join('\n') : '');

/** The line of the output with the numbers, such as "Tests: 1 failed, 23 passed", or ''. */
function summaryOf(output) {
  // eslint-disable-next-line no-control-regex
  const lines = output.slice(-OUTPUT_END).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').split(/\r?\n/);
  const isCount = (line) => line.length < 400 && /\b\d+ (?:tests? |specs? )?(?:pass|fail|succeeded)|\b(?:pass|fail)[a-z]*(?::\s*|\s+)\d/i.test(line);
  const at = lines.findLastIndex(isCount);
  if (at < 0) return '';
  // Some give each number a line of its own: "# pass 12", "# fail 0".
  const own = /^\W*(?:(?:pass|fail)(?:ed|ing)?\s+\d+|\d+\s+(?:passing|failing))\b/i;
  const both = own.test(lines[at]) && at > 0 && own.test(lines[at - 1]) ? `${lines[at - 1].trim()}, ${lines[at].trim()}` : lines[at];
  return plainLine(both.replace(/^[\s#=\u2139-]+|[\s=-]+$/g, '').replace(/, [#\u2139]\s*/, ', '), SAID_MOST);
}

/** How the call ended: 'failed', 'ended', 'unknown', 'stopped', 'open' (no result), or null when it never ran. */
function endOf(result, { isLast, background }) {
  if (!result) return 'open';
  const { block, entry } = result;
  const text = textOf(block.content);
  if (/^(?:The user doesn't want|Permission to use|Claude requested permissions|<tool_use_error>)/.test(text)) return null;
  if (entry.toolUseResult?.interrupted === true || text.startsWith('[Request interrupted')) return 'stopped';
  if (background || entry.toolUseResult?.backgroundTaskId || text.startsWith('Command running in background')) return 'unknown';
  if (block.is_error === true) return 'failed';
  return isLast ? 'ended' : 'unknown';
}

/** { command, end, said, ms } of the last tests, or null. ms: when they ended. end: endOf(). */
async function lastTests(file) {
  const results = new Map();          // id -> its line, until the call is met, which stands before it
  let left = BYTES_MAX;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) return null;
    if (line.includes('"type":"user"')) {
      for (const [, id] of line.matchAll(RESULT_ID)) results.set(id, line);
      continue;
    }
    if (!line.includes('"tool_use"') || !line.includes('"type":"assistant"')) continue;
    if (SHELLS.some((name) => line.includes(`"name":"${name}"`))) {
      const found = testsOfLine(line, results);
      if (found) return found;
    }
    for (const [, id] of line.matchAll(CALL_ID)) results.delete(id);
  }
  return null;
}

function testsOfLine(line, results) {
  let entry;
  try { entry = JSON.parse(line); } catch { return null; } // it is being written
  if (!isRecord(entry) || entry.isSidechain === true || !Array.isArray(entry.message?.content)) return null;
  for (const block of entry.message.content.filter(isRecord).reverse()) {
    if (block.type !== 'tool_use' || !SHELLS.includes(block.name) || !isRecord(block.input)) continue;
    const tests = testsIn(block.input.command);
    if (!tests) continue;
    const result = resultOf(results.get(block.id), block.id);
    const end = endOf(result, { ...tests, background: block.input.run_in_background === true });
    if (!end) continue;
    return {
      command: plainLine(block.input.command, COMMAND_MOST), end,
      said: result ? summaryOf(textOf(result.block.content)) : '',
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
