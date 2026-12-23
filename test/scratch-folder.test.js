'use strict';

// The Scratch folder (scratch-folder.js) and the session that starts in it
// (public/scratch-session.js). Its place is taken from the home folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cut, load } = require('../test-support/source-cut');
const scratch = require('../scratch-folder');

const HOME = process.platform === 'win32' ? 'C:\\Users\\someone' : '/home/someone';

test('scratchPath is the home folder plus claude-tmp', () => {
  assert.equal(scratch.scratchPath(HOME), path.join(HOME, 'claude-tmp'));
  assert.equal(scratch.scratchPath(), path.join(os.homedir(), 'claude-tmp'));
});

test('isScratchPath ignores case and a trailing separator on win32', () => {
  const is = (p) => scratch.isScratchPath(p, 'C:\\Users\\someone', 'win32');
  for (const p of ['C:\\Users\\someone\\claude-tmp', 'c:\\users\\SOMEONE\\Claude-Tmp\\', 'C:/Users/someone/claude-tmp']) assert.equal(is(p), true, p);
  for (const p of ['C:\\Users\\someone', 'C:\\Users\\someone\\claude-tmp\\sub', 'D:\\claude-tmp', '', null, undefined]) assert.equal(is(p), false, String(p));
  assert.equal(scratch.isScratchPath('/home/someone/claude-tmp/', '/home/someone', 'linux'), true);
  assert.equal(scratch.isScratchPath('/home/someone/Claude-Tmp', '/home/someone', 'linux'), false);
});

test('ensureScratchFolder creates the folder once and answers ok; a file in its place answers ok:false with the error', (t) => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-scratch-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const folder = path.join(homeDir, 'claude-tmp');
  assert.deepEqual(scratch.ensureScratchFolder({ homeDir }), { ok: true, path: folder });
  fs.writeFileSync(path.join(folder, 'kept.txt'), 'x');
  assert.deepEqual(scratch.ensureScratchFolder({ homeDir }), { ok: true, path: folder });
  assert.deepEqual(fs.readdirSync(folder), ['kept.txt']);

  const taken = path.join(homeDir, 'other');
  fs.mkdirSync(taken);
  fs.writeFileSync(path.join(taken, 'claude-tmp'), 'a file');
  const answer = scratch.ensureScratchFolder({ homeDir: taken });
  assert.equal(answer.ok, false);
  assert.match(answer.error, /claude-tmp/);
});

test('visibleHiddenSet never holds the scratch folder', () => {
  const other = path.join(HOME, 'other');
  const hidden = scratch.visibleHiddenSet([path.join(HOME, 'claude-tmp') + path.sep, other, path.join(HOME, 'claude-tmp')], HOME);
  assert.deepEqual([...hidden], [other]);
  assert.equal(scratch.visibleHiddenSet(undefined, HOME).size, 0);
});

// --- public/scratch-session.js ---

const SCRATCH = 'C:\\Users\\someone\\claude-tmp';

async function page({ ensured = { ok: true, path: SCRATCH }, options = { chrome: true }, scratchPath = SCRATCH } = {}) {
  const calls = { alerts: [], launches: [], terminals: [] };
  const ctx = load(cut('public/utils.js', 'function shortProjectPath(projectPath) {', '/**\n * Permission modes') + cut('public/scratch-session.js', '// The Scratch session'), {
    file: 'public/scratch-session.js',
    globals: {
      window: { api: { platform: 'win32', getScratchPath: async () => scratchPath, ensureScratchFolder: async () => ensured } },
      projectRootLabel: (p) => (p.endsWith('site') ? 'Shop · site' : null),
      resolveDefaultSessionOptions: async (project) => { calls.optionsFor = project.projectPath; return { ...options }; },
      launchNewSession: async (...args) => { calls.launches.push(JSON.parse(JSON.stringify(args))); return 'new-id'; },
      launchInView: async (launch) => { calls.inView = (calls.inView || 0) + 1; await launch(); },
      launchTerminalSession: async (project) => { calls.terminals.push(project.projectPath); },
      alertDialog: async (message, { title }) => { calls.alerts.push([title, message]); },
    },
  });
  await new Promise(setImmediate);
  return { ctx, calls };
}

test('startScratchSession starts one in the folder with the usual options and focus, and answers its id', async () => {
  const { ctx, calls } = await page();
  assert.equal(await ctx.startScratchSession(), 'new-id');
  assert.equal(calls.optionsFor, SCRATCH);
  assert.deepEqual(calls.launches, [[{ projectPath: SCRATCH }, { chrome: true }, { focus: true }]]);
  assert.equal(calls.inView, 1, 'from Stats or Settings too it is what comes on screen');
  assert.deepEqual(calls.alerts, []);
});

test('startScratchSession asks for no git worktree: the folder is no repository', async () => {
  const { ctx, calls } = await page({ options: { permissionMode: 'plan', worktree: true, worktreeName: 'w' } });
  await ctx.startScratchSession();
  assert.deepEqual(calls.launches[0][1], { permissionMode: 'plan' });
});

test('startScratchTerminal opens a terminal there', async () => {
  const { ctx, calls } = await page();
  await ctx.startScratchTerminal();
  assert.deepEqual(calls.terminals, [SCRATCH]);
});

test('a folder that cannot be made: a box says why and nothing starts', async () => {
  const { ctx, calls } = await page({ ensured: { ok: false, error: 'EEXIST: a file is there' } });
  assert.equal(await ctx.startScratchSession(), null);
  await ctx.startScratchTerminal();
  assert.deepEqual([...calls.launches, ...calls.terminals], []);
  assert.equal(calls.alerts.length, 2);
  assert.deepEqual(calls.alerts[0], ['Scratch', 'No session was started, because the Scratch folder could not be made. EEXIST: a file is there']);
});

test('the folder is called Scratch wherever a folder has a short name; the others keep theirs', async () => {
  const { ctx } = await page();
  assert.equal(ctx.isScratchFolder('c:\\Users\\someone\\claude-tmp\\'), true);
  assert.equal(ctx.folderDisplayName(SCRATCH), 'Scratch');
  assert.equal(ctx.shortProjectPath(SCRATCH), 'Scratch');
  assert.equal(ctx.folderDisplayName('C:\\work\\site'), 'Shop · site');
  assert.equal(ctx.folderDisplayName('C:\\work\\apps\\tool'), 'apps/tool');
  // Main did not say where it is: no folder is taken for it.
  const unknown = (await page({ scratchPath: null })).ctx;
  assert.equal(unknown.isScratchFolder(SCRATCH), false);
  assert.equal(unknown.folderDisplayName(SCRATCH), 'someone/claude-tmp');
});
