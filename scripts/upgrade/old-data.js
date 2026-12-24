'use strict';

// What a user of the older version has: invented transcripts and folders, and
// everything that is made in the app itself, made by the older app.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('../smoke/transcripts');

const HOUR = 3600000;
const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
// "my app" and "my-app" share a folder of Claude Code. `gone` is deleted before the older app starts.
const FOLDERS = { harbor: 'harbor', lighthouse: 'lighthouse', spaced: 'my app', dashed: 'my-app', hidden: 'old pier', gone: 'gone' };
const SESSIONS = {
  named: { id: id(1), project: 'harbor', title: 'Count the red boats', hoursAgo: 2 },
  pinned: { id: id(2), project: 'harbor', title: 'Watch the gate', hoursAgo: 900 },
  archived: { id: id(3), project: 'harbor', title: 'Close the harbor', hoursAgo: 30 },
  tracked: { id: id(4), project: 'lighthouse', title: 'Mend the old lamp', hoursAgo: 3 },
  assigned: { id: id(5), project: 'lighthouse', title: 'Paint the tower', hoursAgo: 4 },
  spaced: { id: id(6), project: 'spaced', title: 'Count the spaces', hoursAgo: 5 },
  dashed: { id: id(7), project: 'dashed', title: 'Count the dashes', hoursAgo: 6 },
  hidden: { id: id(8), project: 'hidden', title: 'Look at the old pier', hoursAgo: 7 },
  gone: { id: id(9), project: 'gone', title: 'Look for the gone pier', hoursAgo: 8 },
  plain: { id: id(10), project: 'lighthouse', title: 'Write the lamp log', hoursAgo: 9 },
};
const TASKS = { version: '2.0.0', tasks: [{ label: 'build', type: 'shell', command: 'echo built' }] };
const SCHEDULE_FILE = '---\nname: Tide table\ncron: 0 6 * * 1\nenabled: true\nslug: tide\n---\n\nPrint the tide table.\n';

// Every setting of both forms, none of them the default, and off where a switch can be off.
const GLOBAL = {
  permissionMode: 'plan', dangerouslySkipPermissions: false, worktree: true, worktreeName: 'pier', chrome: true, addDirs: '/tmp', preLaunchCmd: 'env',
  projectBaseDir: '/tmp', uiScale: 1.1, terminalTheme: 'dracula', shellProfile: process.platform === 'win32' ? 'git-bash' : 'bash', speakReplies: 'off', speakAlerts: false, speechVoice: '',
  speechRate: 1.5, speechWindowSec: 45, visibleSessionCount: 7, sessionMaxAgeDays: 12, mcpEmulation: true, sidebarWidth: 410,
};
// Those that came after b5bfedf, for a version that has them.
const GLOBAL_LATER = { terminalFontSize: 14, terminalFontFamily: 'Courier New', restoreOnStartup: 'off' };
const OF_PROJECT = { permissionMode: null, dangerouslySkipPermissions: true, worktree: false, chrome: false, addDirs: '/tmp, /var', preLaunchCmd: '' };
const KEPT_BY_PAGES = {
  filePanelWidth: '612', filePanelDiffMode: 'inline', markdownPreviewMode: 'true', 'update-dismissed': '9.9.9', speechEnabled: 'true',
  speechMutedSessions: JSON.stringify([SESSIONS.plain.id]),
};

/** session.scripted: a run of claude -p, which says so in every line. */
function writeSession(run, session, more = {}) {
  const folder = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${session.id}.jsonl`);
  const at = Date.now() - session.hoursAgo * HOUR;
  const text = makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs: at, ...more });
  fs.writeFileSync(file, session.scripted ? text.replaceAll('"isSidechain":false', '"isSidechain":false,"entrypoint":"sdk-cli"') : text);
  fs.utimesSync(file, at / 1000, at / 1000);
}

/** The files. extra: that many more sessions, in 30 folders, for the time of a first start. */
function writeFiles(run, extra = 0) {
  for (const session of Object.values(SESSIONS)) writeSession(run, session);
  // Most are short, a few long: 160 KB each on average, as in the bench.
  const bytes = (n) => (n % 10 === 0 ? 1e6 : n % 10 < 4 ? 150e3 : 20e3);
  for (let n = 0; n < extra; n++) {
    const key = `many${n % 30}`;
    run[key] ||= path.join(path.dirname(run.harbor), `quay ${n % 30}`);
    fs.mkdirSync(run[key], { recursive: true });
    writeSession(run, { id: id(1000 + n), project: key, title: `Unload crate ${n}`, hoursAgo: 10 + n / 4 }, { minBytes: bytes(n) });
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n');
  git('init', '-q'); git('add', '.'); git('commit', '-q', '-m', 'Open the harbor');
  fs.mkdirSync(path.join(run.harbor, '.vscode'), { recursive: true });
  fs.writeFileSync(path.join(run.harbor, '.vscode', 'tasks.json'), JSON.stringify(TASKS, null, 2));
  fs.mkdirSync(path.join(run.lighthouse, '.claude', 'commands'), { recursive: true });
  fs.writeFileSync(path.join(run.lighthouse, '.claude', 'commands', 'schedule-tide.md'), SCHEDULE_FILE);
  fs.rmSync(run.gone, { recursive: true, force: true });
}

/** Everything a user makes, in the older app. The names of its window.api have to be there. */
async function use(page, run) {
  const at = { S: Object.fromEntries(Object.entries(SESSIONS).map(([key, s]) => [key, s.id])), run: Object.fromEntries(Object.keys(FOLDERS).map((key) => [key, run[key]])) };
  await page.eval(`(async () => {
    const { S, run } = ${JSON.stringify(at)}, api = window.api;
    const ok = async (what, promise) => { const answer = await promise; if (answer?.error) throw new Error(what + ': ' + answer.error); return answer; };
    await ok('settings', api.mergeSetting('global', ${JSON.stringify(GLOBAL)}));
    const has = await api.getSettingDefaults();
    await ok('later settings', api.mergeSetting('global', Object.fromEntries(Object.entries(${JSON.stringify(GLOBAL_LATER)}).filter(([key]) => key in has))));
    await ok('project settings', api.mergeSetting('project:' + run.harbor, ${JSON.stringify(OF_PROJECT)}));
    await ok('name', api.renameSession(S.named, 'My "quoted" <b>näme</b>'));
    await ok('star', api.toggleStar(S.pinned));
    await ok('archive', api.archiveSession(S.archived, 1));
    await ok('hide', api.removeProject(run.hidden));
    const { project } = await ok('project', api.createProject({ name: 'Lamp & <i>light</i>', folders: [{ path: run.lighthouse, mode: 'in-place' }, { path: run.harbor, mode: 'worktree', branch: 'lamp' }], sharedBranch: true, branchName: 'lamp' }));
    await ok('attach', api.attachProjectFolder(project.id, { path: run.spaced, mode: 'in-place' }));
    const { track } = await ok('track', api.createTrack(project.id, { name: 'Glass', cwd: run.lighthouse }));
    await ok('second track', api.createTrack(project.id, { name: 'Paint' }));
    await ok('assign', api.setSessionAssignment(S.tracked, project.id, track.id));
    await ok('assign', api.setSessionAssignment(S.assigned, project.id, null));
    for (const file of ['plan.md', 'plan-tracker.md', 'todos.md', 'memory.md']) await ok(file, api.createProjectFile(project.id, file));
    await ok('todo', api.appendPlanItem(project.id, 'todos', 'Order glass'));
    await ok('todo', api.appendPlanItem(project.id, 'todos', 'Clean the lens'));
    const plan = await ok('plan', api.getProjectPlan(project.id));
    const later = (await ok('later', api.createProject({ name: 'Later', folders: [] }))).project;
    await ok('snooze', api.updateProject(later.id, { snoozedUntil: new Date(Date.now() + 40 * 86400000).toISOString() }));
    const done = (await ok('done', api.createProject({ name: 'Done', folders: [] }))).project;
    await ok('finish', api.updateProject(done.id, { status: 'done' }));
    const far = new Date(Date.now() - 2 * 3600000), when = { atHour: far.getHours(), atMinute: far.getMinutes() };
    await ok('schedule', api.createSchedule({ name: 'Nightly', projectId: project.id, trackId: track.id, prompt: '- count\\n- report', every: 'day', ...when, enabled: true }));
    await ok('schedule', api.createSchedule({ name: 'Off', cwd: run.harbor, prompt: 'Do nothing', every: 'week', weekday: (far.getDay() + 3) % 7, ...when, enabled: false, catchUp: true }));
    await ok('limits', api.writeCtxLimits(run.harbor, 300000, 100000));
    const fingerprint = api.getTaskConfirmation && (await ok('task', api.getTaskConfirmation(run.harbor, 'build'))).fingerprint;
    if (fingerprint) await ok('trust', api.trustTask(run.harbor, 'build', fingerprint));
    else {
      // Later versions keep the answer to the question itself.
      const asked = await ok('task', api.startTask(run.harbor, 'build', {}));
      if (asked.needsConfirmation) await ok('allow', api.startTask(run.harbor, 'build', { confirmed: true, fingerprint: asked.confirmation.fingerprint }));
      // Its shell takes seconds on Windows, and a quit asks about one that runs.
      for (let i = 0; i < 300 && (i < 5 || (await api.getTaskRun?.(run.harbor, 'build'))?.state === 'running'); i++) await new Promise((done) => setTimeout(done, 300));
    }
    await ok('no handoff', api.setHandoffOff(S.plain, true));
    for (const [key, value] of Object.entries(${JSON.stringify(KEPT_BY_PAGES)})) localStorage.setItem(key, value);
  })()`, 120000);
  // The user's own lines in the file that the app keeps up to date.
  fs.appendFileSync(path.join(run.home, 'Switchboard', 'lamp-i-light-i', 'CLAUDE.md'), '\nOur own words about the lamp.\n');
}

/** The files of the projects: { path: text }, without the worktrees in them. */
function projectFiles(run) {
  const root = path.join(run.home, 'Switchboard');
  return Object.fromEntries(fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).filter((file) => !file.includes(`${path.sep}repos${path.sep}`))
    .sort().map((file) => [path.relative(root, file), fs.readFileSync(file, 'utf8')]));
}

module.exports = { FOLDERS, SESSIONS, writeFiles, writeSession, use, projectFiles };
