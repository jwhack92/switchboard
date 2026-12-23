'use strict';
// A session whose first start failed keeps its row. A click on it does what the
// first start was meant to do (fork, first prompt, worktree), and never once
// the session has a conversation. The page's half is public/relaunch-options.js,
// main's is session-relaunch.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { cut, load } = require('../test-support/source-cut');
const { OPEN_FAILURE, panelElement } = require('../test-support/open-failure');
const RelaunchOptions = require('../public/relaunch-options');
const { relaunch, noteWorktrees } = require('../session-relaunch');
const { buildLaunchArgs } = require('../harnesses/claude');
const { encodeProjectPath } = require('../encode-project-path');

const plain = (value) => JSON.parse(JSON.stringify(value));

// --- The page ---

/** app.js's launchNewSession, openSession and exit listener. answers: what openTerminal says, one after the other. */
function page({ settings = {}, answers = [] } = {}) {
  const p = { settings, opens: [] };
  const api = {
    openTerminal: async (id, projectPath, isNew, options) => {
      p.opens.push({ id, isNew, options: options && plain(options) });
      return answers.shift() || { ok: true };
    },
    onProcessExited: (fn) => { p.exit = fn; },
    resizeTerminal() {}, renameSession: async () => {},
  };
  const openSessions = new Map();
  p.ctx = load(
    OPEN_FAILURE + cut('public/app.js', 'async function launchNewSession(', 'async function showTerminalHeader(')
      + cut('public/app.js', 'async function openSession(session, customOptions', '// --- The sessions of the last run ---')
      + cut('public/app.js', 'window.api.onProcessExited(', '// ── Session tear-off (see session-drag.js for the gesture)'),
    { file: 'public/app.js', globals: {
      window: { api }, console, StartOptions: require('../public/start-options'), RelaunchOptions,
      crypto: { randomUUID: () => 'new-id' },
      encodeProjectPath, resolveDefaultSessionOptions: async () => ({ ...p.settings }),
      pendingSessions: new Map(), sessionMap: new Map(), openSessions, cachedProjects: [], cachedAllProjects: [], gridCards: new Map(),
      activeSessionId: null, gridViewActive: false, sessionEventTimes: new Map(),
      createTerminalEntry: (session) => {
        const entry = { session, element: panelElement(), terminal: { write() {}, cols: 1, rows: 1 }, closed: false };
        openSessions.set(session.sessionId, entry);
        return entry;
      },
      destroySession: (id) => openSessions.delete(id), flushTerminalBuffer() {},
      document: { createElement: panelElement }, activePtyIds: new Set(),
      wasIntentionalExit: ({ exitCode }) => exitCode === 0,
      sizeToStartWith: () => null, takeStartSize() {}, showSession() {}, placeOpened() {}, takeViewTurn: () => () => true, fitUnseen() {}, refreshSidebar() {}, pollActiveSessions() {}, loadProjects() {},
    } },
  );
  p.click = (options) => p.ctx.openSession(p.ctx.sessionMap.get('new-id'), options);
  p.retry = () => p.ctx.retryOpen(openSessions.get('new-id'));
  return p;
}
const PROJECT = { projectPath: '/work/app', projectId: 'p1', trackId: 't1' };

test('a fork that could not be started is started as a fork by Retry', async () => {
  const p = page({ settings: { preLaunchCmd: 'broken --' }, answers: [{ ok: false, error: 'claude was not found' }] });
  await p.ctx.launchNewSession(PROJECT, { preLaunchCmd: 'broken --', forkFrom: 'source' });
  p.settings = { preLaunchCmd: 'repaired --', chrome: true };
  await p.click();
  assert.equal(p.opens.length, 1, 'the click on its row shows why');
  await p.retry();
  assert.deepEqual(p.opens[1], { id: 'new-id', isNew: false, options: {
    forkFrom: 'source', preLaunchCmd: 'repaired --', chrome: true, projectId: 'p1', trackId: 't1', relaunch: true,
  } });
  p.exit('new-id', 1, 0, false);
  await p.click();
  assert.deepEqual(p.opens[2].options, { forkFrom: 'source', preLaunchCmd: 'repaired --', chrome: true, filed: true, relaunch: true }, 'it has run by now');
});

test('what is chosen in the Resume dialog replaces the choice of the first start for good', async () => {
  const p = page();
  await p.ctx.launchNewSession({ projectPath: '/work/app' }, { dangerouslySkipPermissions: true, forkFrom: 'source' });
  p.exit('new-id', 1, 0, false);
  const chosen = { permissionMode: 'plan', dangerouslySkipPermissions: false };
  RelaunchOptions.chose(p.ctx.pendingSessions.get('new-id').launch, chosen, Promise.resolve({}));
  await p.click(chosen);
  p.exit('new-id', 1, 0, false);
  await p.click();
  const { permissionMode, dangerouslySkipPermissions, forkFrom } = p.opens[2].options;
  assert.deepEqual([permissionMode, dangerouslySkipPermissions, forkFrom], ['plan', false, 'source']);
  assert.match(cut('public/dialogs.js', 'async function showResumeSessionDialog(', '// Settings viewer is in'), /RelaunchOptions\.chose\(pendingSessions\.get\(session\.sessionId\)\?\.launch, options, settings\)/);
});

test('a fork that ran for a moment says that it is filed already: main leaves it where the user moved it', async () => {
  const p = page();
  await p.ctx.launchNewSession(PROJECT, { forkFrom: 'source' });
  for (const _again of [1, 2]) {
    p.exit('new-id', 1, 0, false);
    await p.click();
    assert.deepEqual(p.opens.at(-1).options, { forkFrom: 'source', filed: true, relaunch: true });
  }
});

test('a prompted session that ended with an error gets its prompt again, and is not written down twice', async () => {
  const p = page();
  await p.ctx.launchNewSession(PROJECT, { initialPrompt: 'do it', planItem: { itemText: 'x' }, scheduleId: 'n', worktree: true });
  for (const _again of [1, 2]) {
    p.exit('new-id', 1, 0, false);
    await p.click();
    assert.deepEqual(p.opens.at(-1).options, { initialPrompt: 'do it', worktree: true, relaunch: true });
  }
  p.ctx.pendingSessions.delete('new-id'); // its transcript is in the list now
  p.exit('new-id', 1, 0, false);
  await p.click();
  assert.deepEqual(p.opens.at(-1).options, {}, 'an ordinary resume');
});

test('a program that Windows refused after open-terminal had answered ok: the panel says why, and Retry is the first start again', async () => {
  const p = page();
  await p.ctx.launchNewSession(PROJECT, { initialPrompt: 'do it', scheduleId: 'n' });
  const entry = p.ctx.openSessions.get('new-id');
  p.exit('new-id', 193, undefined, false, 'The terminal could not be started: Cannot create process, error code: 193');
  assert.ok(entry.openFailure, 'the panel, not the line of a session that ended');
  assert.equal(entry.closed, true);
  assert.equal(p.ctx.pendingSessions.get('new-id').exited, true);
  await p.click();
  assert.equal(p.opens.length, 1, 'a click shows the panel');
  await p.retry();
  assert.deepEqual(p.opens[1].options, { initialPrompt: 'do it', scheduleId: 'n', relaunch: true }, 'its schedule has no run yet');
  assert.equal(entry.openFailure, null);
});

test('what was chosen for the first start stays, what came from the settings follows them', async () => {
  const again = (first, then, now, chosen) => RelaunchOptions.again(RelaunchOptions.remember(first, () => then), now, chosen);
  const cases = [
    ['chosen in the dialog', { model: 'opus', permissionMode: 'plan' }, {}, { dangerouslySkipPermissions: true }, { model: 'opus', permissionMode: 'plan' }],
    ['a permission from the settings', { permissionMode: 'plan' }, { permissionMode: 'plan' }, { dangerouslySkipPermissions: true }, { dangerouslySkipPermissions: true }],
    ['the dialog says off, the settings leave it out', { worktree: false, worktreeName: '', chrome: false }, {}, { worktree: true, worktreeName: 'w' }, { worktree: true, worktreeName: 'w' }],
    ['taken out for this start', { effort: 'ultracode' }, { worktree: true }, { worktree: true }, { effort: 'ultracode' }],
    ['IDE emulation, on when left out', { mcpEmulation: true, model: 'x' }, {}, { mcpEmulation: false }, { mcpEmulation: false, model: 'x' }],
  ];
  for (const [what, first, then, now, expected] of cases) {
    assert.deepEqual(await again(first, then, now, null), { ...expected, relaunch: true }, what);
  }
  assert.deepEqual(await again({ forkFrom: 's', model: 'a', worktree: true }, {}, null, { model: 'b' }),
    { forkFrom: 's', model: 'b', worktree: true, relaunch: true }, 'the Resume dialog');
  assert.deepEqual(await again({ forkFrom: 's' }, {}, null, { hasTranscript: true }), { hasTranscript: true });
  assert.deepEqual(await RelaunchOptions.again(undefined, { chrome: true }), { chrome: true });
  const noSettings = RelaunchOptions.remember({ forkFrom: 's' }, () => { throw new Error('no answer'); });
  assert.deepEqual(await RelaunchOptions.again(noSettings, {}), { forkFrom: 's', relaunch: true });
});

// --- Main ---

/** A repository and a folder of transcripts. */
function disk(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-relaunch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const [project, projectsDir] = [path.join(root, 'app'), path.join(root, 'projects')];
  for (const dir of [path.join(project, '.git'), projectsDir]) fs.mkdirSync(dir, { recursive: true });
  return {
    project, projectsDir,
    tree(name) {
      const dir = path.join(project, '.claude', 'worktrees', name);
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    },
    transcript(projectPath, id) {
      fs.mkdirSync(path.join(projectsDir, encodeProjectPath(projectPath)), { recursive: true });
      fs.writeFileSync(path.join(projectsDir, encodeProjectPath(projectPath), id + '.jsonl'), '{}\n');
    },
    args(sessionId, options, more = {}) {
      const { isNew, sessionOptions } = relaunch({ sessionId, projectPath: project, projectsDir, sessionOptions: options, othersStart: false, ...more });
      return buildLaunchArgs({ sessionId, isNew, startFresh: isNew || !sessionOptions.hasTranscript, options: sessionOptions });
    },
  };
}

test('without a conversation it is the first start once more, with one it is a resume and nothing else', (t) => {
  const d = disk(t);
  const fork = { forkFrom: 'source', worktree: true, relaunch: true };
  const prompted = { initialPrompt: 'do it', model: 'opus', relaunch: true };
  assert.deepEqual(d.args('fork', fork), ['--worktree', '--resume', 'source', '--fork-session', '--session-id', 'fork']);
  assert.deepEqual(d.args('prompted', prompted), ['--session-id', 'prompted', '--model', 'opus', 'do it']);
  d.transcript(d.tree('calm-fox'), 'fork'); // the transcript of a worktree is in a folder of its own
  d.transcript(d.project, 'prompted');
  assert.deepEqual(d.args('fork', fork), ['--resume', 'fork']);
  assert.deepEqual(d.args('prompted', prompted), ['--resume', 'prompted', '--model', 'opus']);
});

test('a session that was moved to another project before it could start is started in that one', (t) => {
  const d = disk(t);
  const first = { forkFrom: 'source', projectId: 'p', trackId: 't', planItem: { itemText: 'x' }, scheduleId: 'n' };
  const go = (options, filedIn) => relaunch({ sessionId: 'a', projectPath: d.project, projectsDir: d.projectsDir, sessionOptions: options, filedIn }).sessionOptions;
  assert.deepEqual(go(first, { projectId: 'q', trackId: null }), { forkFrom: 'source', projectId: 'q', trackId: null, scheduleId: 'n' }, 'the todo is in the plan of the other one');
  assert.deepEqual(go({ forkFrom: 'source' }, { projectId: 'q', trackId: 'u' }), { forkFrom: 'source', projectId: 'q', trackId: 'u' });
  assert.deepEqual(go(first, { projectId: 'p', trackId: 'u' }), { ...first, trackId: 'u' });
  for (const filedIn of [null, { name: 'mine', projectId: null }]) assert.deepEqual(go(first, filedIn), first);
});

test('a worktree the failed start has left is used again, one that may be another session\'s is not', (t) => {
  const d = disk(t);
  const options = { worktree: true, relaunch: true };
  const nameFor = (id, more) => { const args = d.args(id, options, more); return args[1] === '--session-id' ? null : args[1]; };
  d.tree('old-owl');
  noteWorktrees('a', d.project);
  noteWorktrees('b', d.project);
  assert.equal(nameFor('a'), null, 'it failed before it made one');
  const fox = d.tree('calm-fox');
  assert.equal(nameFor('a', { othersStart: true }), null);
  assert.equal(nameFor('a'), 'calm-fox');
  noteWorktrees('a', d.project); // the second start, which fails as well
  assert.equal(nameFor('a'), 'calm-fox');
  assert.equal(nameFor('b'), null, 'given to a');
  assert.equal(nameFor('never-started'), null);
  d.transcript(fox, 'somebody');
  assert.equal(nameFor('a'), null, 'somebody works in it');
  d.tree('red-hen');
  d.tree('blue-jay');
  assert.equal(nameFor('a'), null, 'two are new');
  assert.equal(d.args('a', { ...options, worktreeName: 'mine' })[1], 'mine');
});

test('the note of a start is kept for the last 50 of them, not for as long as the app is open', (t) => {
  const d = disk(t);
  const nameFor = (id) => { const args = d.args(id, { worktree: true, relaunch: true }); return args[1] === '--session-id' ? null : args[1]; };
  noteWorktrees('long-ago', d.project);
  for (let i = 1; i <= 49; i++) noteWorktrees(`later-${i}`, d.project);
  noteWorktrees('long-ago', d.project); // no new start of another session
  d.tree('calm-fox');
  assert.equal(nameFor('long-ago'), 'calm-fox');
  noteWorktrees('one-more', d.project);
  assert.equal(nameFor('long-ago'), null);
});

test('a worktree of another session\'s subagent is not taken for the one the failed start has left', (t) => {
  const d = disk(t);
  const options = { worktree: true, relaunch: true };
  noteWorktrees('beside-agents', d.project);
  // What Claude Code calls the ones it makes for its own work.
  for (const name of ['agent-a1b2c3d4', 'agent-a1b2c3d4e5f607182', 'wf_0a1b2c3d-4e5-1', 'wf-12', 'bridge-cse_01Ab', 'job-tidy-0a1b2c3d']) {
    const dir = d.tree(name);
    assert.deepEqual(d.args('beside-agents', options), ['--worktree', '--session-id', 'beside-agents'], name);
    fs.rmdirSync(dir);
  }
  d.tree('agent-a1b2c3d4');
  d.tree('calm-fox');
  assert.equal(d.args('beside-agents', options)[1], 'calm-fox', 'its own is still found');
});

test('the worktrees are found from a folder in the repository and from another worktree', (t) => {
  const d = disk(t);
  const inside = path.join(d.project, 'packages', 'ui');
  fs.mkdirSync(inside, { recursive: true });
  const linked = d.tree('old-owl');
  fs.writeFileSync(path.join(linked, '.git'), `gitdir: ${path.join(d.project, '.git', 'worktrees', 'old-owl').replaceAll('\\', '/')}\n`);
  for (const [i, projectPath] of [inside, linked].entries()) {
    noteWorktrees('s' + i, projectPath);
    d.tree('tree-' + i);
    assert.equal(d.args('s' + i, { worktree: true, relaunch: true }, { projectPath })[1], 'tree-' + i);
  }
});

test('a repository that is not on this computer is not asked for its worktrees', { skip: process.platform !== 'win32' && 'network paths of Windows' }, (t) => {
  const d = disk(t);
  const linked = d.tree('old-owl');
  const asked = [];
  // Nothing goes out: only the folders of this test are read.
  const { readdirSync } = fs;
  t.mock.method(fs, 'readdirSync', (dir, ...more) => { asked.push(dir); return readdirSync(dir.startsWith('\\\\') ? d.projectsDir : dir, ...more); });
  for (const link of ['//srv.invalid/share/.git/worktrees/x', '\\\\srv.invalid\\share\\.git\\worktrees\\x']) {
    fs.writeFileSync(path.join(linked, '.git'), `gitdir: ${link}\n`);
    noteWorktrees(link, linked);
  }
  assert.deepEqual(asked, Array(2).fill(path.join(linked, '.claude', 'worktrees')));
});
