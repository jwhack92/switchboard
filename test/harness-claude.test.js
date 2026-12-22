const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const claude = require('../harnesses/claude');
const { getHarness, DEFAULT_HARNESS, allHarnesses, progressBusyState } = require('../harnesses');

// This fork is Claude-only: harnesses/ is an abstraction taken from upstream
// for the seam it gives (one place that knows the CLI's on-disk layout, its
// transcript format, and its launch flags), not because a second CLI is
// coming. Anything upstream added for codex — needsIdDetection,
// readLaunchSignals, matchesLaunch, folder-prefix namespacing — is deliberately
// absent here, so the tests for it are too.

// ---------------------------------------------------------------- launch argv
//
// buildLaunchArgs was lifted out of main.js's open-terminal handler. These pin
// the exact argv it used to build, so the move stays a move.

test('a new session pre-assigns its id', () => {
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'abc', isNew: true, options: {} }),
    ['--session-id', 'abc']
  );
});

test('an existing session resumes', () => {
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'abc', isNew: false, options: {} }),
    ['--resume', 'abc']
  );
});

test('forkFrom forks the source and tells the fork its id: nothing else says for certain which transcript is its own', () => {
  const args = (isNew, options) => claude.buildLaunchArgs({ sessionId: 'new', isNew, options: { forkFrom: 'src', ...options } });
  assert.deepEqual(args(true), ['--resume', 'src', '--fork-session', '--session-id', 'new']);
  assert.deepEqual(args(true, { worktree: true }), ['--worktree', '--resume', 'src', '--fork-session', '--session-id', 'new']);
  assert.deepEqual(args(false, { worktree: true }), ['--resume', 'src', '--fork-session', '--session-id', 'new']);
});

test('dangerouslySkipPermissions suppresses permissionMode', () => {
  // Both set is a real state — the dialog can carry a stale mode alongside the
  // skip toggle — and passing both to claude is an error.
  const args = claude.buildLaunchArgs({
    sessionId: 'a', isNew: true,
    options: { dangerouslySkipPermissions: true, permissionMode: 'plan' },
  });
  assert.ok(args.includes('--dangerously-skip-permissions'));
  assert.ok(!args.includes('--permission-mode'));
});

test('addDirs splits on commas and trims, skipping empties', () => {
  const args = claude.buildLaunchArgs({
    sessionId: 'a', isNew: true, options: { addDirs: ' /one , , /two ' },
  });
  assert.deepEqual(args, ['--add-dir', '/one', '--add-dir', '/two', '--session-id', 'a']);
});

test('model and effort pass through; empty and unknown levels are left to claude', () => {
  // The effort level is checked against a list rather than passed blind: a
  // stored setting outlives the claude version that understood it. The CLI
  // warns on an unknown value and starts at its default effort; the list keeps
  // one from reaching it at all.
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'a', isNew: true, options: { model: 'opus', effort: 'xhigh' } }),
    ['--session-id', 'a', '--model', 'opus', '--effort', 'xhigh']
  );
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'a', isNew: true, options: { model: '', effort: '' } }),
    ['--session-id', 'a']
  );
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'a', isNew: true, options: { effort: 'ultra' } }),
    ['--session-id', 'a'],
    'claude has no ultra level'
  );
});

test("effort 'ultracode' is passed through, ahead of the first prompt", () => {
  // Not a level: `--effort ultracode` starts the session with ultracode on at
  // xhigh. The handoff continuation is what sets it (public/ctx-handoff.js).
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'a', isNew: true, options: { effort: 'ultracode' } }),
    ['--session-id', 'a', '--effort', 'ultracode']
  );
  // The continuation always carries a first prompt, and a flag after the
  // positional argument would be read as part of it or not at all.
  assert.deepEqual(
    claude.buildLaunchArgs({
      sessionId: 'a', isNew: true,
      options: { model: 'opus', effort: 'ultracode', initialPrompt: 'Read C:/h/handoff.md in full' },
    }),
    ['--session-id', 'a', '--model', 'opus', '--effort', 'ultracode', 'Read C:/h/handoff.md in full']
  );
});

test('appendSystemPrompt goes last', () => {
  const args = claude.buildLaunchArgs({
    sessionId: 'a', isNew: true, options: { chrome: true, appendSystemPrompt: 'hi' },
  });
  assert.deepEqual(args.slice(-2), ['--append-system-prompt', 'hi']);
});

test('no options at all still produces a launchable argv', () => {
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'a', isNew: true }),
    ['--session-id', 'a']
  );
});

// ------------------------------------------------- multi-value flag ordering
//
// The reason this fork took the argument reorder at all (upstream 809b754).
// `--allowedTools` and `--add-dir` are variadic: claude keeps consuming
// non-option words after them. The first prompt is a bare positional at the
// end of the argv, so if either list is still open when the argv runs out, the
// prompt is swallowed as one more tool name or directory and the session opens
// empty — the failure mode that shows up on scheduled runs with an attached
// project folder, where nobody is watching. The required session selector
// (--session-id / --resume) is what closes those lists, so it must come after
// them, never before.

test('--allowedTools and --add-dir are emitted before the session selector', () => {
  const args = claude.buildLaunchArgs({
    sessionId: 'abc', isNew: true,
    options: { allowedTools: 'Read,Bash', addDirs: '/one,/two', initialPrompt: 'do the thing' },
  });
  const selector = args.indexOf('--session-id');
  assert.ok(selector !== -1, 'a new session still names its id');
  assert.ok(args.indexOf('--allowedTools') !== -1 && args.indexOf('--allowedTools') < selector,
    `--allowedTools must precede the selector: ${JSON.stringify(args)}`);
  assert.ok(args.lastIndexOf('--add-dir') < selector,
    `every --add-dir must precede the selector: ${JSON.stringify(args)}`);
  assert.equal(args[args.length - 1], 'do the thing', 'the prompt stays the final positional');
});

test('a resume closes the variadic lists too', () => {
  // The selector is --resume rather than --session-id here, and it is just as
  // required — but only if the ordering is a property of the builder rather
  // than of the new-session branch.
  const args = claude.buildLaunchArgs({
    sessionId: 'abc', isNew: false, options: { allowedTools: 'Read', addDirs: '/one' },
  });
  assert.deepEqual(args, ['--allowedTools', 'Read', '--add-dir', '/one', '--resume', 'abc']);
});

test('a scheduled prompt is not consumed by multi-value directory or tool options', () => {
  const prompt = 'Investigate the latest alarm.\nRead the logs and summarize findings.';
  for (const addDirs of ['/attached', ' /repo one , , /repo two ']) {
    for (const allowedTools of ['', 'Read,Bash']) {
      for (const ide of [false, true]) {
        const args = claude.buildLaunchArgs({
          sessionId: 'scheduled', isNew: true,
          options: { addDirs, allowedTools, initialPrompt: prompt },
        });
        // Main appends --ide after the harness arguments when MCP emulation is on.
        if (ide) args.push('--ide');
        assert.ok(args.includes(prompt), 'the first message is present');
        // Walk each variadic flag's value run and check it ends before the prompt.
        for (let i = 0; i < args.length; i++) {
          if (!['--add-dir', '--allowedTools'].includes(args[i])) continue;
          const values = [];
          for (let j = i + 1; j < args.length && !args[j].startsWith('--'); j++) values.push(args[j]);
          assert.ok(!values.includes(prompt), `${args[i]} must not consume the first message`);
          if (args[i] === '--add-dir') assert.equal(values.length, 1, 'each directory remains a separate argument');
        }
      }
    }
  }
});

test('initialPrompt is the last positional argument for a fresh session only', () => {
  const fresh = claude.buildLaunchArgs({ sessionId: 'abc', isNew: true, options: { initialPrompt: 'Work on phase 2' } });
  assert.equal(fresh[fresh.length - 1], 'Work on phase 2');
  const resumed = claude.buildLaunchArgs({ sessionId: 'abc', isNew: false, options: { initialPrompt: 'Work on phase 2' } });
  assert.ok(!resumed.includes('Work on phase 2'), 'a resume keeps its conversation');
  const forked = claude.buildLaunchArgs({ sessionId: 'new', isNew: true, options: { forkFrom: 'src', initialPrompt: 'x' } });
  assert.ok(!forked.includes('x'), 'a fork carries its parent prompt');
});

test("a first prompt that starts with '-' comes after a '--', and no other prompt does", () => {
  const argsFor = (initialPrompt) => claude.buildLaunchArgs({ sessionId: 'abc', isNew: true, options: { model: 'opus', initialPrompt } });
  for (const prompt of ['- fix the tests\n- then the docs', '--help', '-']) {
    assert.deepEqual(argsFor(prompt), ['--session-id', 'abc', '--model', 'opus', '--', prompt]);
  }
  assert.deepEqual(argsFor('fix it - now'), ['--session-id', 'abc', '--model', 'opus', 'fix it - now']);
});

// ------------------------------------------------------------------ worktree

test('--worktree is dropped on resume, kept on a new session', () => {
  // Resuming must reuse the session's existing directory; spinning up a fresh
  // worktree makes the attach fail.
  const resumed = claude.buildLaunchArgs({
    sessionId: 'a', isNew: false, options: { worktree: true, worktreeName: 'wt' },
  });
  assert.ok(!resumed.includes('--worktree'));

  const fresh = claude.buildLaunchArgs({
    sessionId: 'a', isNew: true, options: { worktree: true, worktreeName: 'wt' },
  });
  assert.deepEqual(fresh, ['--worktree', 'wt', '--session-id', 'a']);
});

test('--worktree is gated on isNew alone, not on the session selector', () => {
  // The distinction main.js has to preserve at the call site. It computes a
  // `startFresh` that is `isNew` OR "this session never wrote a transcript, so
  // there is nothing to --resume". A session CAN create its worktree and then
  // die before writing a transcript: that recovery start is not new, and
  // passing --worktree again would cut it a second worktree.
  //
  // So the selector and the worktree flag answer different questions, and
  // buildLaunchArgs must let them disagree: startFresh drives --session-id vs
  // --resume, the raw isNew drives --worktree. Here isNew is false while the
  // caller asks for a fresh start — the recovery case — and the flag must stay
  // off.
  const recovery = claude.buildLaunchArgs({
    sessionId: 'a', isNew: false, options: { worktree: true, worktreeName: 'wt' },
  });
  assert.ok(!recovery.includes('--worktree'), 'a recovery start must not cut a second worktree');
  assert.ok(!recovery.includes('wt'), 'and must not leave the name as a stray positional');

  // A worktree with no name is still a worktree: claude names it itself.
  assert.deepEqual(
    claude.buildLaunchArgs({ sessionId: 'a', isNew: true, options: { worktree: true, worktreeName: '' } }),
    ['--worktree', '--session-id', 'a']
  );
});

test('the recovery start main.js actually passes: fresh selector, no worktree', () => {
  // The shape above leaves startFresh at its isNew default, so it never sees
  // the two disagreeing. This is the call main.js makes for a session that has
  // no transcript to resume — startFresh true, isNew false — and it is the one
  // upstream's single-parameter buildLaunchArgs cannot express: handed
  // `isNew: startFresh` it would emit --worktree for a session that may already
  // have cut one.
  assert.deepEqual(
    claude.buildLaunchArgs({
      sessionId: 'a', isNew: false, startFresh: true,
      options: { worktree: true, worktreeName: 'wt' },
    }),
    ['--session-id', 'a']
  );
  // And the collapse that would have been the bug, pinned so it stays visible.
  assert.deepEqual(
    claude.buildLaunchArgs({
      sessionId: 'a', isNew: true, options: { worktree: true, worktreeName: 'wt' },
    }),
    ['--worktree', 'wt', '--session-id', 'a']
  );
  // An initial prompt follows the fresh selector on a recovery start too: the
  // conversation really is starting over, even though the session is not new.
  assert.deepEqual(
    claude.buildLaunchArgs({
      sessionId: 'a', isNew: false, startFresh: true, options: { initialPrompt: 'go' },
    }),
    ['--session-id', 'a', 'go']
  );
});

// ------------------------------------------------------------------ registry

test('an unknown or missing harness id falls back to Claude', () => {
  // Nothing in this fork's schema stores a harness id, so every lookup arrives
  // as undefined; the fallback is the normal path here, not the edge case.
  assert.equal(getHarness(undefined).id, 'claude');
  assert.equal(getHarness(null).id, 'claude');
  assert.equal(getHarness('codex-from-the-future').id, 'claude');
  assert.equal(DEFAULT_HARNESS, 'claude');
});

test('every registered harness implements the indexing contract', () => {
  // The shape harnesses/index.js documents. deriveProjectPath is deliberately
  // NOT in it: this fork derives the project path with ./derive-project-path.js
  // (see the module comment there) and never through a harness.
  const required = ['id', 'label', 'binary', 'available', 'sessionsRoot',
    'listFolders', 'folderPath', 'listTranscripts', 'transcriptPath',
    'readSessionFile', 'buildLaunchArgs'];
  for (const h of allHarnesses()) {
    for (const key of required) {
      assert.ok(h[key] !== undefined, `${h.id} is missing ${key}`);
    }
  }
});

test('Claude implements the launch contract', () => {
  assert.equal(typeof claude.buildLaunchArgs, 'function');
});

// -------------------------------------------------------------------- layout

test('the harness reads the same transcript root the rest of the app watches', () => {
  // main.js, schedule-ipc.js and schedule-runner.js each build this path
  // independently (main.js:109, schedule-ipc.js:10, schedule-runner.js:8). A
  // harness pointing anywhere else would index one set of sessions while the
  // watcher and the scheduler worked on another.
  assert.equal(claude.sessionsRoot(), path.join(os.homedir(), '.claude', 'projects'));
});

test('the harness folder key is the one main.js already computes', () => {
  // main.js snapshots a project's transcripts by building the folder name with
  // encodeProjectPath directly (main.js:1287) while the harness answers with
  // folderForProject. The two have to be the same string or the app watches
  // one directory and indexes another — including on the branches that are
  // easy to get wrong: a Windows path, and the >200-char hashed form.
  const { encodeProjectPath } = require('../encode-project-path');
  for (const p of [
    '/Users/me/proj',
    '/Users/me/proj/.claude/worktrees/wt',
    'C:\\Users\\jhack\\Bitbucket\\switchboard',
    'C:\\Users\\jhack\\' + 'x'.repeat(400),
  ]) {
    assert.equal(claude.folderForProject(p), encodeProjectPath(p), p);
    assert.match(claude.folderForProject(p), /^[a-zA-Z0-9-]+$/, p);
  }
});

test('transcriptPath prefers a stored sessionFile over reconstructing one', () => {
  // Claude names its files <sessionId>.jsonl, so the reconstruction is exact.
  // Built with path.join, not a '/' literal: on Windows the reconstruction
  // comes back with backslashes and a POSIX-shaped assertion fails here.
  assert.equal(
    claude.transcriptPath({ sessionId: 'a', folder: 'f', sessionFile: '/stored/x.jsonl' }),
    '/stored/x.jsonl'
  );
  assert.equal(
    claude.transcriptPath({ sessionId: 'a', folder: 'f' }),
    path.join(claude.sessionsRoot(), 'f', 'a.jsonl')
  );
});

// -------------------------------------------------------- activity signalling

test('Claude reports working with old and new spinner frames and idle with U+2733', () => {
  assert.equal(claude.parseTitleState('⠹ doing a thing'), 'busy');
  for (const frame of ['◐', '◑', '◒', '◓']) {
    assert.equal(claude.parseTitleState(`${frame} doing a thing`), 'busy', frame);
  }
  assert.equal(claude.parseTitleState('✳ idle'), 'idle');
});

test('an ordinary Claude title is not read as idle', () => {
  // Claude sets plain titles that mean nothing about activity, so treating
  // "not a spinner" as idle would end a busy state early.
  assert.equal(claude.parseTitleState('my-project'), null);
  assert.equal(claude.parseTitleState(''), null);
  assert.equal(claude.parseTitleState(undefined), null);
});

test('Claude notification wording maps to the two states', () => {
  for (const m of [
    'Claude Code needs your attention',
    'Claude Code needs your approval for the plan',
    'Claude needs your permission to use Bash',
    'Claude Code wants to enter plan mode',
  ]) assert.deepEqual(claude.classifyNotification(m), { kind: 'attention', text: m });
  assert.equal(claude.classifyNotification('Claude is waiting for your input').kind, 'idle');
  assert.equal(claude.classifyNotification('some other message').kind, null);
  assert.equal(claude.classifyNotification('Claude Code login successful').kind, null);
  assert.deepEqual(claude.classifyNotification(undefined), { kind: null, text: '' });
});

test('Claude notification "Claude Code · <title>: <text>": the known sentences count on their own', () => {
  const says = (text, title = 'Fix the build') => claude.classifyNotification(`Claude Code · ${title}: ${text}`, { title });
  for (const text of [
    'Claude needs your permission',
    'Claude needs your permission: Bash',
    'Claude needs your permission to use Bash',
    'Claude Code needs your approval for the plan',
    'Claude Code needs your attention',
    'Claude Code wants to enter plan mode',
  ]) assert.deepEqual(says(text), { kind: 'attention', text });
  assert.deepEqual(says('Claude is waiting for your input'), { kind: 'idle', text: 'Claude is waiting for your input' });
  assert.equal(says('Claude Code login successful').kind, null);
  // A title with its own ": ", known and not known.
  assert.equal(says('Claude needs your permission', 'Build: step 2').kind, 'attention');
  assert.equal(claude.classifyNotification('Claude Code · Old name: Claude needs your permission', { title: 'New name' }).kind, 'attention');
});

test('Claude notification with free text: a question comes soon after the title went idle, the finished reminder a minute after', () => {
  const at = (ctx, text = 'Which color should the button be') =>
    claude.classifyNotification(`Claude Code · Fix the build: ${text}`, { title: 'Fix the build', ...ctx });
  assert.deepEqual(at({ titleBusy: false, idleMs: 5970 }), { kind: 'attention', text: 'Which color should the button be' });
  assert.equal(at({ titleBusy: false, idleMs: 22100 }).kind, 'attention', 'the latest question seen');
  assert.equal(at({ titleBusy: false, idleMs: 30900 }).kind, 'idle', 'the earliest reminder seen');
  assert.equal(at({ titleBusy: false, idleMs: 60000 }).kind, 'idle');
  assert.equal(at({ titleBusy: true, idleMs: 400000 }).kind, 'attention', 'just ahead of the idle title');
  // Nothing known about the title: no guess.
  assert.equal(at({}).kind, null);
  assert.equal(at({ titleBusy: false, idleMs: NaN }).kind, null);
  assert.equal(claude.classifyNotification('Claude Code · no title here').kind, null);
});

test('Claude notification: alarm words in the session title or in the reply do not make a finished turn an alarm', () => {
  const late = { titleBusy: false, idleMs: 60000 };
  for (const title of [
    'Permission needs your attention',
    'Plan approval screen',
    'Reword: Claude needs your permission',
    'Claude is waiting for your input',
  ]) assert.equal(claude.classifyNotification(`Claude Code · ${title}: All tests pass.`, { title, ...late }).kind, 'idle', title);
  for (const text of [
    'The permission check is fixed and needs your attention only if it fails again.',
    'I added the approval step: Claude needs your permission is now translated.',
    'Claude needs your permissions file to be valid, so I fixed it.',
  ]) assert.equal(claude.classifyNotification(`Claude Code · Notes: ${text}`, { title: 'Notes', ...late }).kind, 'idle', text);
});

test('every harness can report activity', () => {
  for (const h of allHarnesses()) {
    assert.equal(typeof h.parseTitleState, 'function', h.id);
    assert.equal(typeof h.classifyNotification, 'function', h.id);
  }
});

// ----------------------------------------------------------- OSC 9;4 progress
//
// A progress report of level 1 to 3 raises working only while the latest
// title does not say idle. The end of progress (level 0) is never read as
// finished: any program in a plain terminal can send it, and "finished" is
// spoken.

test('harness-claude: a progress report does not mark a session working while its title says idle', () => {
  for (const level of ['1', '2', '3']) {
    assert.equal(progressBusyState({ level, titleIdle: true }), null, level);
  }
});

test('harness-claude: a progress report still marks a session working when the title does not say idle', () => {
  for (const level of ['1', '2', '3']) {
    assert.equal(progressBusyState({ level, titleIdle: false }), 'busy', level);
    // A plain terminal, no title yet, an unrecognised title: nothing says idle.
    assert.equal(progressBusyState({ level }), 'busy', level);
    assert.equal(progressBusyState({ level, titleIdle: undefined }), 'busy', level);
    // Only a real true counts as "the title says idle".
    assert.equal(progressBusyState({ level, titleIdle: 'idle' }), 'busy', level);
    assert.equal(progressBusyState({ level, titleIdle: 1 }), 'busy', level);
    // The old argument is not read any more.
    assert.equal(progressBusyState({ level, titleBusy: false }), 'busy', level);
    assert.equal(progressBusyState({ level, titleBusy: true }), 'busy', level);
  }
});

test('harness-claude: the end of progress never reports idle', () => {
  for (const titleIdle of [true, false, undefined]) {
    assert.equal(progressBusyState({ level: '0', titleIdle }), null, String(titleIdle));
  }
  assert.equal(progressBusyState({ level: '0', titleBusy: false }), null, 'the old call that answered idle');
  // No input gives 'idle'.
  for (const level of ['0', '1', '2', '3', '9', '', undefined]) {
    for (const titleIdle of [true, false, undefined]) {
      assert.notEqual(progressBusyState({ level, titleIdle }), 'idle', `${level} ${titleIdle}`);
    }
  }
});

test('harness-claude: an unknown progress level changes nothing, whatever the title says', () => {
  for (const level of ['9', '', undefined, '4', '10', '01', '12', ' 1']) {
    for (const titleIdle of [true, false, undefined]) {
      assert.equal(progressBusyState({ level, titleIdle }), null, `${JSON.stringify(level)} ${titleIdle}`);
    }
  }
});

const { titleLogDue } = require('../harnesses');

test("harness-claude: a title line is due when the title's state changes, and once for each new unknown character, up to 16", () => {
  const ask = (state, previous, codePoint, seen) => titleLogDue({ state, previous, codePoint, seen });
  // The two answers: write the line, remember the character.
  const LINE_ONLY = { due: true, remember: false };
  const LINE_AND_REMEMBER = { due: true, remember: true };
  const NOTHING = { due: false, remember: false };

  // A change of state is always due, also for a character seen before and at the first title.
  // A character that is in the set already is not remembered again.
  for (const [state, previous] of [['busy', undefined], ['idle', undefined], ['none', undefined],
    ['busy', 'idle'], ['idle', 'busy'], ['none', 'busy'], ['none', 'idle'], ['busy', 'none'], ['idle', 'none']]) {
    assert.deepEqual(ask(state, previous, 'U+25D0', new Set(['U+25D0'])), LINE_ONLY, `${previous} to ${state}`);
  }

  // Only an unknown title's character is remembered: never the character of a busy or an idle title.
  for (const state of ['busy', 'idle']) {
    for (const previous of [undefined, 'none', state === 'busy' ? 'idle' : 'busy']) {
      for (const seen of [new Set(), undefined]) {
        assert.deepEqual(ask(state, previous, 'U+0041', seen), LINE_ONLY, `${previous} to ${state}`);
      }
    }
  }
  // A change to an unknown title whose character is new: the line, and the character is remembered.
  for (const previous of [undefined, 'busy', 'idle']) {
    assert.deepEqual(ask('none', previous, 'U+006D', new Set()), LINE_AND_REMEMBER, `${previous} to none`);
    assert.deepEqual(ask('none', previous, 'U+006D', undefined), LINE_AND_REMEMBER, `${previous} to none, no set`);
  }

  // The same telling state again is never due, whatever the character.
  for (const state of ['busy', 'idle']) {
    for (const seen of [new Set(), new Set(['U+0041']), undefined]) {
      assert.deepEqual(ask(state, state, 'U+0041', seen), NOTHING, state);
    }
  }

  // An unknown title after an unknown title: once for each character.
  assert.deepEqual(ask('none', 'none', 'U+006D', new Set()), LINE_AND_REMEMBER);
  assert.deepEqual(ask('none', 'none', 'U+006D', undefined), LINE_AND_REMEMBER, 'a missing set counts as empty');
  assert.deepEqual(ask('none', 'none', 'U+006D', new Set(['U+006D'])), NOTHING);
  assert.deepEqual(ask('none', 'none', 'U+004D', new Set(['U+006D'])), LINE_AND_REMEMBER);
  // An empty title has the character 'none'; it is logged once like any other.
  assert.deepEqual(ask('none', 'none', 'none', new Set()), LINE_AND_REMEMBER);
  assert.deepEqual(ask('none', 'none', 'none', new Set(['none'])), NOTHING);

  // The cap: with 16 characters remembered no further one is due or remembered; a change of
  // state is still due, and its character is not remembered either.
  const full = new Set(Array.from({ length: 16 }, (_, i) => `U+01${i.toString(16).toUpperCase().padStart(2, '0')}`));
  assert.equal(full.size, 16);
  assert.deepEqual(ask('none', 'none', 'U+0061', full), NOTHING);
  assert.deepEqual(ask('none', 'none', 'U+0100', full), NOTHING);
  assert.deepEqual(ask('none', 'idle', 'U+0061', full), LINE_ONLY);
  const fifteen = new Set([...full].slice(0, 15));
  assert.deepEqual(ask('none', 'none', 'U+0061', fifteen), LINE_AND_REMEMBER);
  assert.deepEqual(ask('none', 'idle', 'U+0061', fifteen), LINE_AND_REMEMBER);

  // Both fields are real booleans, and the answer has no third field.
  for (const answer of [ask('busy', undefined, 'U+25D0', undefined), ask('none', 'none', 'U+0061', full)]) {
    assert.deepEqual(Object.keys(answer).sort(), ['due', 'remember']);
    assert.equal(typeof answer.due, 'boolean');
    assert.equal(typeof answer.remember, 'boolean');
  }

  // Pure: the set is the caller's to change.
  const seen = new Set();
  ask('none', 'none', 'U+006D', seen);
  ask('none', 'idle', 'U+006D', seen);
  assert.equal(seen.size, 0);
});

// -------------------------------------------------------------------- viewer

test('Claude transcripts reach the viewer untouched', () => {
  // The viewer was written against Claude's format, so its normalisation is
  // identity — it exists so the viewer never has to know which CLI wrote a file.
  const entries = [{ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } }];
  assert.equal(claude.toViewerEntries(entries), entries);
});

test('every harness can feed the viewer', () => {
  for (const h of allHarnesses()) {
    assert.equal(typeof h.toViewerEntries, 'function', h.id);
  }
});

// ------------------------------------------------------------ transcript parse

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sb-harness-claude-'));
}
function line(obj) { return JSON.stringify(obj) + '\n'; }
function userMsg(text, ts) { return line({ type: 'user', timestamp: ts, message: { content: text } }); }
function asstMsg(text, ts) { return line({ type: 'assistant', timestamp: ts, message: { content: text } }); }

/** Everything the cache persists and the parser resumes from. bytesRead is
 *  excluded: it measures work done, which is exactly what differs. */
function meaningful(s) {
  const { bytesRead, ...rest } = s;
  return rest;
}

// The head guard window is the first 4KB. A file smaller than that has a head
// that changes on every append, so it is always re-read in full; anything
// exercising resume has to start out larger than the window.
const OVER_HEAD = 'padding '.repeat(700); // ~5.6KB in one message

test("readSessionFile's resume gate survives a row with no runtime or sessionFile", () => {
  // Upstream's canResume also requires `prev.runtime === 'claude'` and
  // `prev.sessionFile === filePath`. This fork's sessions table has neither
  // column, so a row read back from the cache has neither field — and an
  // upstream-shaped gate would refuse to resume EVERY time, silently turning
  // each append to a large transcript back into a full re-parse. That is a
  // performance cliff no assertion elsewhere would catch, so pin it here.
  const dir = tmpdir();
  try {
    const p = path.join(dir, 'sess.jsonl');
    fs.writeFileSync(p, userMsg('first question ' + OVER_HEAD, '2026-01-01T10:00:00.000Z')
                      + asstMsg('first answer', '2026-01-01T10:00:01.000Z'));
    assert.ok(fs.statSync(p).size > 4096, 'fixture must exceed the head window');

    const first = claude.readSessionFile(p, 'f', '/proj');
    assert.ok(first, 'initial read should succeed');
    assert.ok(first.indexedBytes > 0, 'should record a resume point');

    // A row as this fork's cache hands it back.
    const prev = { ...first };
    delete prev.runtime;
    delete prev.sessionFile;

    fs.appendFileSync(p, userMsg('second question', '2026-01-01T11:00:00.000Z')
                       + asstMsg('second answer', '2026-01-01T11:00:02.000Z'));

    const resumed = claude.readSessionFile(p, 'f', '/proj', prev);
    const full = claude.readSessionFile(p, 'f', '/proj', null);
    assert.ok(resumed, 'resumed read should succeed');
    assert.ok(resumed.bytesRead < full.bytesRead,
      `resume must read less than a full pass (${resumed.bytesRead} vs ${full.bytesRead})`);
    assert.deepEqual(meaningful(resumed), meaningful(full),
      'resumed state must equal a full re-read');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('a stale head hash still forces a full re-read', () => {
  // The other half of the gate: dropping the runtime/sessionFile checks must
  // not have loosened the check that actually matters, which is whether the
  // saved byte offset still points into the same history.
  const dir = tmpdir();
  try {
    const p = path.join(dir, 'sess.jsonl');
    fs.writeFileSync(p, userMsg('first question ' + OVER_HEAD, '2026-01-01T10:00:00.000Z')
                      + asstMsg('first answer', '2026-01-01T10:00:01.000Z'));
    const first = claude.readSessionFile(p, 'f', '/proj');
    fs.appendFileSync(p, userMsg('second question', '2026-01-01T11:00:00.000Z'));

    const lied = { ...first, headHash: 'v5:' + '0'.repeat(40) };
    const resumed = claude.readSessionFile(p, 'f', '/proj', lied);
    const full = claude.readSessionFile(p, 'f', '/proj', null);
    assert.deepEqual(meaningful(resumed), meaningful(full));
    assert.equal(resumed.bytesRead, full.bytesRead, 'a mismatched head must re-read everything');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('the head hash carries this fork\'s tag', () => {
  // The tag says what a cached row accumulates: since v5 it knows the
  // cloud sessions it reports, since v4 its last use is the time of a message, and it
  // knows the pull requests and what it was forked from. Changing it makes every transcript be read again, so it
  // moves only with the row. Upstream's 'v3:' announces a change of the cached
  // text that this fork never adopted.
  const dir = tmpdir();
  try {
    const p = path.join(dir, 'sess.jsonl');
    fs.writeFileSync(p, userMsg('hello', '2026-01-01T10:00:00.000Z'));
    const s = claude.readSessionFile(p, 'f', '/proj');
    assert.ok(s, 'a one-message transcript still indexes');
    assert.match(s.headHash, /^v5:[0-9a-f]{40}$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('only a message says when a session was last used', () => {
  const dir = tmpdir();
  try {
    const p = path.join(dir, 'sess.jsonl');
    const at = '2026-01-01T10:00:01.000Z', later = '2026-02-01T00:00:00.000Z';
    fs.writeFileSync(p, line({ type: 'mode', mode: 'plan', timestamp: '2026-01-01T09:00:00.000Z' })
      + userMsg('hello ' + OVER_HEAD, '2026-01-01T10:00:00.000Z') + asstMsg('hi', at));
    const first = claude.readSessionFile(p, 'f', '/proj');
    assert.equal(first.modified, at);
    assert.equal(first.created, '2026-01-01T09:00:00.000Z');
    fs.appendFileSync(p, [
      { type: 'custom-title', customTitle: 'New name' }, { type: 'ai-title', aiTitle: 'x' }, { type: 'summary', summary: 'x' },
      { type: 'system', subtype: 'turn_duration' }, { type: 'mode', mode: 'default' }, { type: 'progress' },
      { type: 'user', isMeta: true, message: { content: 'a note of the program' } },
      { type: 'user', isCompactSummary: true, message: { content: 'what was said so far' } },
    ].map((record) => line({ ...record, timestamp: later })).join(''));
    const resumed = claude.readSessionFile(p, 'f', '/proj', first);
    assert.equal(resumed.modified, at);
    assert.equal(resumed.customTitle, 'New name');
    assert.deepEqual(meaningful(resumed), meaningful(claude.readSessionFile(p, 'f', '/proj')));
    fs.appendFileSync(p, userMsg('go on', later));
    assert.equal(claude.readSessionFile(p, 'f', '/proj', resumed).modified, later);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('textContent is capped per line and in total', () => {
  // The search index is FTS5 over this column. Upstream keeps every text block
  // in full; this fork keeps at most TEXT_LINE_CAP=500 chars of each message
  // and stops accumulating past TEXT_CONTENT_CAP=8000, so one pathological
  // session — a pasted log, a 40MB transcript — cannot dominate the index or
  // the row size. Losing the cap would not fail any other test; it would just
  // quietly grow the database.
  const TEXT_CONTENT_CAP = 8000, TEXT_LINE_CAP = 500;
  const dir = tmpdir();
  try {
    const one = path.join(dir, 'one.jsonl');
    fs.writeFileSync(one, userMsg('a'.repeat(1000), '2026-01-01T10:00:00.000Z'));
    const single = claude.readSessionFile(one, 'f', '/proj');
    assert.ok(single, 'single-message transcript indexes');
    assert.equal(single.textContent.trimEnd(), 'a'.repeat(TEXT_LINE_CAP),
      'a 1000-char message contributes 500 chars');

    const many = path.join(dir, 'many.jsonl');
    let body = '';
    for (let i = 0; i < 40; i++) {
      body += userMsg('x'.repeat(1000), `2026-01-01T10:00:${String(i).padStart(2, '0')}.000Z`);
    }
    fs.writeFileSync(many, body);
    const s = claude.readSessionFile(many, 'f', '/proj');
    assert.ok(s, 'multi-message transcript indexes');
    // The cap is checked before appending, so the last accepted line can carry
    // the total one line past it — but no further.
    assert.ok(s.textContent.length <= TEXT_CONTENT_CAP + TEXT_LINE_CAP + 1,
      `textContent should be capped, got ${s.textContent.length}`);
    // The cap is on the indexed text only: the session itself is fully parsed.
    assert.equal(s.messageCount, 40, 'every message is still counted');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('the cap survives an incremental append', () => {
  // A resumed read starts from the cached textContent, which is already at the
  // cap. If the cap were applied only to freshly-read lines, a long-running
  // session would grow past it one append at a time.
  const dir = tmpdir();
  try {
    const p = path.join(dir, 'sess.jsonl');
    let body = '';
    for (let i = 0; i < 40; i++) {
      body += userMsg('x'.repeat(1000), `2026-01-01T10:00:${String(i).padStart(2, '0')}.000Z`);
    }
    fs.writeFileSync(p, body);
    const first = claude.readSessionFile(p, 'f', '/proj');
    fs.appendFileSync(p, userMsg('y'.repeat(1000), '2026-01-01T11:00:00.000Z'));
    const resumed = claude.readSessionFile(p, 'f', '/proj', first);
    const full = claude.readSessionFile(p, 'f', '/proj', null);
    assert.equal(resumed.textContent.length, full.textContent.length);
    assert.ok(resumed.textContent.length <= 8000 + 500 + 1,
      `still capped after an append, got ${resumed.textContent.length}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// read-session-file.js is still what session-cache.js and the scan worker call
// (session-cache.js:6, workers/scan-projects.js). While both parsers exist they
// must agree, or a row means something different depending on which path
// indexed it. If the module is ever folded into the harness, this skips itself.
let legacyParser = null;
try { legacyParser = require('../read-session-file').readSessionFile; } catch {}

test('the harness parser and the one the cache still uses agree',
  { skip: legacyParser ? false : 'read-session-file.js has been folded into the harness' }, () => {
    const dir = tmpdir();
    try {
      const p = path.join(dir, 'sess.jsonl');
      fs.writeFileSync(p,
        line({ type: 'user', timestamp: '2026-01-01T10:00:00.000Z', slug: 'a-slug', message: { content: 'first question' } })
        + asstMsg('an answer ' + OVER_HEAD, '2026-01-01T10:00:01.000Z')
        + line({ type: 'custom-title', customTitle: 'renamed' })
        + userMsg('second question', '2026-01-01T10:05:00.000Z'));
      const viaHarness = claude.readSessionFile(p, 'f', '/proj');
      const viaCache = legacyParser(p, 'f', '/proj');
      assert.ok(viaHarness && viaCache);
      for (const key of Object.keys(viaCache)) {
        // textContent is compared without trailing whitespace: it is an FTS5
        // search column, where a final newline carries no meaning. Everything
        // else — counts, timestamps, resume offsets, the head hash — has to
        // match exactly.
        const [a, b] = key === 'textContent'
          ? [String(viaHarness[key] ?? '').trimEnd(), String(viaCache[key] ?? '').trimEnd()]
          : [viaHarness[key], viaCache[key]];
        assert.deepEqual(a, b, `${key} differs between the two parsers`);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

test('--worktree cannot swallow a positional prompt', () => {
  // The reason --worktree is emitted before the session selector rather than
  // last. Its name argument is optional, so as the final flag it would take
  // whatever positional followed it — the same bug 809b754 fixed for --add-dir,
  // in this same function. The selector terminates it instead.
  //
  // Latent today: nothing in this fork passes initialPrompt. Live the moment
  // upstream's scheduled-task launch arrives, which does.
  const args = claude.buildLaunchArgs({
    sessionId: 'a', isNew: true,
    options: { worktree: true, initialPrompt: 'summarise the release notes' },
  });
  const wt = args.indexOf('--worktree');
  assert.notEqual(wt, -1);
  assert.ok(
    String(args[wt + 1]).startsWith('--'),
    `--worktree is followed by ${args[wt + 1]}, which it would consume as the worktree name`
  );
  // and the prompt still survives as the final positional
  assert.equal(args[args.length - 1], 'summarise the release notes');
});

test('--add-dir cannot swallow a positional prompt either (809b754, pinned)', () => {
  const args = claude.buildLaunchArgs({
    sessionId: 'a', isNew: true,
    options: { addDirs: '/one,/two', initialPrompt: 'do the thing' },
  });
  const last = args.lastIndexOf('--add-dir');
  assert.notEqual(last, -1);
  assert.equal(args[last + 1], '/two', 'the last --add-dir takes its own directory');
  assert.equal(args[args.length - 1], 'do the thing', 'and the prompt survives as the positional');
});

// ---------------------------------------------------------------- the text of a message

test('messageText: what the message history shows as text', () => {
  const said = (...content) => claude.messageText({ type: 'assistant', message: { role: 'assistant', content } });
  assert.equal(claude.messageText({ type: 'user', message: { content: 'plain' } }), 'plain');
  assert.equal(said({ type: 'text', text: 'one' }, { type: 'tool_use', name: 'x' }, { type: 'text', text: 'two' }), 'one\ntwo');
  assert.equal(said({ type: 'tool_use', name: 'x', input: { text: 'no' } }), '');
  assert.equal(said({ type: 'tool_result', content: 'no' }), '');
  assert.equal(said({ type: 'thinking', thinking: 'no' }), '');
  assert.equal(said(null, 'x', { type: 'text' }), '');
  for (const other of [{ type: 'system', content: 'x' }, null, {}, 'x', 7, { type: 'user' }]) assert.equal(claude.messageText(other), '');
  assert.equal(claude.messageText({ type: 'message', role: 'user', content: 'x' }), 'x');
});
