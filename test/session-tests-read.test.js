'use strict';
// The last tests a session ran (session-tests-read.js), and what the details say of them.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastTests, testsIn, summaryOf } = require('../session-tests-read');
const { createFilesOfSessions } = require('../workers/session-files');
const { testsText } = require('../public/sidebar-details');

test('which commands run tests, and whether the exit code is theirs', () => {
  for (const command of [
    'npm test', 'npm run test:unit -- --watch=false', 'pnpm -s test', 'yarn test', 'cd app && npm test', 'CI=1 npx jest src', 'python -m pytest -q', '.venv/bin/pytest tests',
    'node --test test/a.test.js', 'cargo test --all', 'go test ./...', 'dotnet test App.sln', './gradlew :app:test', '.\\gradlew.bat test', 'mvn -q verify', 'timeout 60 make -j4 test',
    'npm test 2>&1', 'npm test && echo "all good"', 'npm test;', 'npm \\\n  test', '(npm test)', 'uv run pytest', 'npm --prefix app test', 'pnpm --filter web run test',
  ]) assert.equal(testsIn(command)?.isLast, true, command);
  for (const command of ['npm test | tail -5', 'npm test 2>&1 | grep fail', 'npm test; echo done', 'npm test || true', 'npm test\nls', 'npm test &', 'if npm test; then echo ok; fi', 'for i in 1 2; do npm test; done', '! npm test', `npm test && ls ${'x'.repeat(30000)}`]) {
    assert.equal(testsIn(command)?.isLast, false, command.slice(0, 40));
  }
  for (const command of [
    'npm run build', 'npm install jest', 'cat test/a.js', 'grep -rn "npm test" docs', "git commit -m 'run; npm test'", 'cat <<EOF > run.sh\nnpm test\nEOF', 'ls && echo npm test',
    'node build.js --test', 'pytest --collect-only', 'test -f a', 'git checkout test', '', undefined, 7,
  ]) assert.equal(testsIn(command), null, String(command));
});

// [command, isLast, isAlone], or null for no tests at all
const reads = (shell, ...cases) => {
  for (const [command, isLast, isAlone] of cases) assert.deepEqual(testsIn(command, shell), isLast === undefined ? null : { isLast, isAlone }, command);
};

test('text in a command is no command: comments, quotes, here-documents', () => {
  reads('Bash', ['ls # x; npm test'], ['cat > a.sh <<-"EOF"\n\tnpm test\n\tEOF'], [`cat > a.js <<EOF\n${'x\n'.repeat(20000)}npm test\nEOF`],
    ["git commit -m \"$(cat <<'EOF'\nfix\n\nnpm test\nIt's done\nEOF\n)\""], ["# don't\nnpm test", true, true], ['npm test # all of them', true, true], ['echo $((1 << 2)); npm test', true, true],
    ['"npm" run "test:unit"', true, true], ["grep 'a\\' x; npm test; echo 'b'", false, false]);
  reads('PowerShell', ["@'\nIt's\nnpm test\n'@ | Set-Content a.txt"], ['<# npm test #> ls'], ["cd 'C:\\a b\\'; npm test", true, true], ['& "C:\\Program Files\\nodejs\\npm.cmd" test', true, true], ['npm test `\n  -- a', true, true]);
});

test('an end without an error is that of all the tests, and an error may be of something else', () => {
  reads('Bash', ['npm run test:unit; npm run test:e2e', false, false], ['npm run test:unit && npm run test:e2e', true, true], ['npm run lint || npm test', false, false], ['npm run lint && npm test', true, false],
    ['npm test && git push', true, false], ['npm test && git diff | head', true, false], ['(cd a && npm test) || true', false, false], ['(npm test; true)', false, false], ['! (npm test)', false, false], ['set -e; npm run build; npm test', true, false],
    ['X=$(npm test); echo "$X"', false, false], ['echo "$(npm test)"', false, false], ['set +e; npm test; echo $?', false, false], ['mvn -Dmaven.test.failure.ignore=true test', false, true]);
  reads('PowerShell', ['Invoke-Pester', false, true], ['Invoke-Pester -Path tests -CI', true, true], ['if (Test-Path x) { npm test }', false, false], ['$out = npm test 2>&1; $out | Select-Object -Last 5', false, false], ['npm test; $LASTEXITCODE', false, false]);
});

test('more ways to run tests, and calls of the same programs that run none', () => {
  for (const command of ['npm run -s test', 'yarn workspace web test', 'npx --yes jest', 'pnpm dlx vitest', 'pnpm vitest run', 'yarn jest', 'node --import tsx --test x', 'py -3 -m pytest', '.venv/bin/python -m pytest',
    '.venv/Scripts/pytest.exe', 'cargo +nightly test', 'cargo nextest run', 'make -C app test', './gradlew :app:testDebugUnitTest', 'cmd /c npm test', 'nice -n 10 npm test']) assert.equal(testsIn(command)?.isLast, true, command);
  for (const command of ['pytest --co', 'pytest --fixtures', 'go test -list . ./...', 'jest --clearCache', 'make -n test', 'mvn -DskipTests verify', 'gradle build -x test', 'gradle test --dry-run', 'npm run test:watch', 'npm run test-data', 'npm run test:generate']) assert.equal(testsIn(command), null, command);
});

test('a command made to be slow to read is read at once', () => {
  const from = Date.now();
  for (const command of ['mvn ' + 'a: '.repeat(40000), '<<a\n'.repeat(40000), 'gradle ' + ':'.repeat(100000), "'".repeat(99999), 'timeout ' + '-a '.repeat(40000), 'npm ' + '-w '.repeat(40000), 'if '.repeat(40000),
    'npm test #', 'npm test;'.repeat(9999), 'npm test&&'.repeat(9999), 'test <<a\n'.repeat(9999), 'test $('.repeat(9999), 'npm test `'.repeat(9999)]) for (const shell of ['Bash', 'PowerShell']) testsIn(command, shell);
  summaryOf('1 pass '.repeat(100000));
  assert.ok(Date.now() - from < 2000, `${Date.now() - from} ms`);
});

test('the line with the numbers', () => {
  for (const [output, said] of [
    ['x\nTests:       1 failed, 23 passed, 24 total\nTime: 2 s\n', 'Tests: 1 failed, 23 passed, 24 total'],
    ['# tests 4\n# pass 3\n# fail 1\n# cancelled 0', 'pass 3, fail 1'], ['  12 passing (3s)\n  1 failing\n\n  1) it: AssertionError', '12 passing (3s), 1 failing'],
    ['======= 2 passed in 0.12s =======', '2 passed in 0.12s'], ['test result: ok. 5 passed; 0 failed; 0 ignored', 'test result: ok. 5 passed; 0 failed; 0 ignored'],
    ['Failed!  - Failed:     1, Passed:    23', 'Failed! - Failed: 1, Passed: 23'], ['Tests run: 24, Failures: 1, Errors: 0', 'Tests run: 24, Failures: 1, Errors: 0'],
    ['\x1b[32m3 passed\x1b[0m', '3 passed'], ['ok  \tharbor/pier\t0.1s', ''], ['', ''],
    ['  2 failed\n    a.spec.ts:3 \u203a opens\n  1 flaky\n  20 passed (3s)', '2 failed, 20 passed (3s)'], ['\u2139 pass 4\n\u2139 fail 1\n\n\u2716 failing tests:\n\u2716 expects 3 passed', 'pass 4, fail 1'],
    ['test result: FAILED. 1 passed; 2 failed\ntest result: ok. 0 passed; 0 failed', 'test result: FAILED. 1 passed; 2 failed'], ['Test Suites: 1 failed, 2 passed\nTests:       5 passed, 5 total', 'Test Suites: 1 failed, 2 passed'],
    [' 3 pass\n 1 fail\n 4 expect() calls', '3 pass, 1 fail'], ['     Passed: 3\n     Failed: 2', 'Passed: 3, Failed: 2'], ['a test that says 3 passed', ''],
    ['Test Files  1 failed | 3 passed (4)\n     Tests  2 failed | 20 passed (22)', 'Tests 2 failed | 20 passed (22)'],
  ]) assert.equal(summaryOf(output), said, output);
});

const at = (n) => new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString();
const ms = (n) => Date.parse(at(n));
const line = (type, content, n, more) => JSON.stringify({ type, timestamp: at(n), cwd: '/work', message: { role: type, content }, ...more });
const runs = (id, command, n, input) => line('assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command, ...input } }], n);
const gives = (id, content, n, more = {}, entry) => line('user', [{ type: 'tool_result', tool_use_id: id, content, ...more }], n, entry);
const edits = (id, file, n) => [line('assistant', [{ type: 'tool_use', id, name: 'Edit', input: { file_path: file } }], n), gives(id, 'updated', n)];

function transcript(t, ...lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tests-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's1.jsonl');
  fs.writeFileSync(file, lines.flat().join('\n') + '\n');
  return file;
}

test('the last tests, how they ended, and nothing that is not known', async (t) => {
  const end = async (...lines) => { const found = await lastTests(transcript(t, ...lines)); return found && [found.command, found.end, found.said, found.ms]; };
  assert.deepEqual(await end(runs('a', 'npm test', 1), gives('a', 'Exit code 1\n1 failed, 2 passed', 2, { is_error: true }), runs('b', 'ls', 3), gives('b', 'x', 3)), ['npm test', 'failed', '1 failed, 2 passed', ms(2)]);
  assert.deepEqual(await end(runs('a', 'npm test', 1), gives('a', [{ type: 'text', text: '3 passed' }], 2)), ['npm test', 'ended', '3 passed', ms(2)]);
  assert.deepEqual((await end(runs('a', 'npm test | tail -1', 1), gives('a', '1 failed', 2))).slice(1, 3), ['unknown', '1 failed']);
  assert.equal((await end(runs('a', 'npm test', 1, { run_in_background: true }), gives('a', 'Command running in background with ID: x', 2)))[1], 'unknown');
  assert.equal((await end(runs('a', 'npm test', 1), gives('a', '', 2, {}, { toolUseResult: { interrupted: true } })))[1], 'stopped');
  assert.deepEqual(await end(runs('a', 'npm test', 1)), ['npm test', 'open', '', ms(1)]);
  assert.deepEqual((await end(runs('a', 'npm test', 1), gives('a', '3 passed', 2), runs('b', 'npm test', 3), gives('b', "The user doesn't want to proceed", 4, { is_error: true })))[3], ms(2), 'one that was refused never ran');
  assert.equal(await end(line('user', 'run npm test', 1), line('assistant', [{ type: 'text', text: 'All tests pass: npm test' }], 2)), null, 'what is only said is no run');
  assert.equal(await end('{"type":"assistant","tool_use","name":"Bash"', 'null'), null);
});

test('how a call ends, in the words of Claude Code', async (t) => {
  const end = async (command, content, more, entry, name = 'Bash') => {
    const call = line('assistant', [{ type: 'tool_use', id: 'a', name, input: { command } }], 1);
    const found = await lastTests(transcript(t, call, gives('a', content, 2, more, entry)));
    return found && [found.end, found.said];
  };
  const error = { is_error: true };
  assert.deepEqual(await end('npm test | grep fail', 'Exit code 1', error), ['unknown', ''], 'grep found nothing');
  assert.deepEqual(await end('npm run lint && npm test', 'Exit code 2\nno-undef', error), ['unknown', ''], 'the tests may never have run');
  assert.deepEqual(await end('npm test', 'Exit code 143\nCommand timed out after 2m 0s\nx', error), ['stopped', '']);
  assert.deepEqual(await end('timeout 60 npm test', 'Exit code 124', error), ['stopped', '']);
  assert.deepEqual(await end('npm test', 'Exit code 137\n[Request interrupted by user for tool use]', error), ['stopped', '']);
  for (const refused of ['PreToolUse:Bash hook error: [guard]: no', 'Permission for this action has been denied. Reason: x', 'Hook PreToolUse:Bash denied this tool']) assert.equal(await end('npm test', refused, error), null, refused);
  const moved = 'Tests: 3 passed\nCommand did not complete within its 120s timeout and was moved to the background (ID: b1).';
  assert.deepEqual(await end('npm test', moved, {}, { toolUseResult: { backgroundTaskId: 'b1' } }), ['unknown', ''], 'more came after these numbers');
  assert.deepEqual(await end('npm test', moved), ['unknown', '']);
  assert.deepEqual(await end('npm test', '<persisted-output>\nOutput too large (90KB). Full output saved to: /x\n\nPreview (first 2KB):\nTests: 3 passed\n...\n</persisted-output>'), ['ended', ''], 'of the first package only');
  assert.deepEqual(await end('npm test', '<persisted-output>\nPreview (start and end):\nTests: 3 passed\n[\u2026 50KB omitted \u2026]\nTests: 1 failed, 2 passed\n</persisted-output>'), ['ended', 'Tests: 1 failed, 2 passed']);
  assert.deepEqual(await end('Invoke-Pester', 'Tests Passed: 3, Failed: 1', {}, {}, 'PowerShell'), ['unknown', 'Tests Passed: 3, Failed: 1']);
});

test('a call that was cut off gets no result any more once Claude wrote on', async (t) => {
  const says = (id, content, n) => JSON.stringify({ type: 'assistant', timestamp: at(n), message: { id, role: 'assistant', content } });
  const call = (id, tool, command, n) => says(id, [{ type: 'tool_use', id: tool, name: 'Bash', input: { command } }], n);
  assert.equal((await lastTests(transcript(t, call('msg_1', 'a', 'npm test', 1), line('user', 'go on', 2), says('msg_2', [{ type: 'text', text: 'Yes.' }], 3)))).end, 'unknown');
  assert.equal((await lastTests(transcript(t, call('msg_1', 'a', 'npm test', 1), call('msg_1', 'b', 'ls', 1), gives('b', 'x', 2)))).end, 'open', 'several calls at once');
});

test('the worker says how many files were changed after them, those of agents too', async (t) => {
  const file = transcript(t, edits('e0', '/work/before.js', 0), runs('a', 'npm test', 1), gives('a', '3 passed', 2), edits('e1', '/work/a.js', 3), edits('e2', '/work/a.js', 4), line('assistant', [{ type: 'text', text: 'All tests pass.' }], 5));
  const dir = file.slice(0, -'.jsonl'.length);
  fs.mkdirSync(path.join(dir, 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'subagents', 'agent-a1.jsonl'), [...edits('e3', '/work/early.js', 1), ...edits('e4', '/work/b.js', 4)].join('\n') + '\n');
  const posted = [];
  const { handle } = createFilesOfSessions({ post: (msg) => posted.push(msg), keyFor: (one) => one });
  await handle({ type: 'asked', ask: 1, id: 's1', dir });
  const { list } = posted.find((msg) => msg.ask === 1);
  assert.deepEqual(list.tests, { command: 'npm test', end: 'ended', said: '3 passed', ms: ms(2), changed: 2 });
  assert.equal(list.said, 'All tests pass.');
  await handle({ type: 'asked', ask: 2, id: 's2', dir: dir + '-gone' });
  assert.equal(posted.find((msg) => msg.ask === 2).list, null);
});

test('details: the line of the last tests', () => {
  const text = (tests) => testsText(tests, () => '10:42 AM');
  assert.equal(text({ command: 'npm test', end: 'failed', said: '1 failed', ms: 1, changed: 2 }), '10:42 AM: npm test · ended with an error\n1 failed\n2 files changed after that');
  assert.equal(text({ command: 'npm test', end: 'ended', said: '', ms: 1, changed: 0 }), '10:42 AM: npm test · ended without an error');
  assert.equal(text({ command: 'npm test | tail', end: 'unknown', said: '', ms: 1, changed: 1 }), '10:42 AM: npm test | tail · not known whether they passed\n1 file changed after that');
  assert.equal(text({ command: 'npm test | tail', end: 'unknown', said: '1 failed, 2 passed', ms: 1, changed: 0 }), '10:42 AM: npm test | tail\n1 failed, 2 passed', 'the numbers say it');
  assert.equal(testsText({ command: 'npm test', end: 'open', said: '', ms: 0 }, null, false), 'npm test \u00b7 no result', 'none can come');
  assert.equal(text(null), '');
});
