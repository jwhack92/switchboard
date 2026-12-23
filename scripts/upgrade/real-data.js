'use strict';

// The data of somebody who has used the older version for months: 3000 sessions in 60
// folders, 60 projects, 20 schedules, 5 windows. Files are invented here, everything
// else is made by the older app itself.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');

const REPO = path.join(__dirname, '..', '..');
const HOUR = 3600000, DAY = 24 * HOUR;
const COUNT = Number(process.env.UPGRADE_SESSIONS) || 3000; // day.js: 1500
const id = (n) => `${String(n).padStart(8, '0')}-1111-4000-8000-${String(n).padStart(12, '0')}`;

// Names as people give them. Those of a pair share one folder of Claude Code.
const ODD = ['web.shop', 'web-shop', 'my app', 'my_app', 'Größe', 'data (old)', "Kim's notes", '50% done', 'a&b', 'v2.0', 'UPPER', 'upper-2', '日本語', 'emoji 🚢', '#1'];
const FOLDERS = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`f${i}`, ODD[i] || `${['harbor', 'lighthouse', 'pier', 'quay', 'ferry'][i % 5]}-${['api', 'site', 'tools'][i % 3]}-${i}`]));
const GONE = 'f20', HIDDEN = ['f21', 'f22', 'f23'];

/** Few folders have most of the sessions. */
const folderOf = (n) => `f${n % 2 ? (n >> 1) % 6 : (n >> 1) % 60}`;
/** The first from a few minutes ago, the last from seven months ago. */
const ageOf = (n) => 10 * 60000 + (n / COUNT) ** 2 * 210 * DAY;

const WORDS = 'tide lamp rope hull crate gate mast chart crew storm anchor signal keel cargo buoy deck'.split(' ');
const title = (n) => `${['Fix', 'Add', 'Look at', 'Explain', 'Move'][n % 5]} the ${WORDS[n % 16]} ${WORDS[(n * 7 + 3) % 16]} ${n}`;
const FILLER = 'The harbor master writes down every boat that comes in, and every boat that leaves. '.repeat(12);
// For day.js text that repeats as little as a real one: the search index is as large as its text is varied.
const LINES = process.env.UPGRADE_SESSIONS ? ['docs', '.'].flatMap((dir) => fs.readdirSync(path.join(REPO, dir)).filter((f) => /\.(md|js)$/.test(f))
  .flatMap((f) => fs.readFileSync(path.join(REPO, dir, f), 'utf8').split('\n').map((line) => line.trim()).filter((line) => line.length > 40))) : null;
const answer = (n, turn) => (LINES ? Array.from({ length: 25 }, (_, i) => LINES[(n * 7919 + turn * 104729 + i * 613) % LINES.length]).join('\n') : FILLER);

/** What Claude Code writes: titles, costs, tool runs, a summary after a compaction, a run by a script. */
function transcript(run, n, { turns = 1 + (n % 7) + (n % 40 === 0 ? 300 : 0), startMs = Date.now() - ageOf(n) - turns * 20000 } = {}) {
  const cwd = run[folderOf(n)], sessionId = id(n), lines = [];
  let parentUuid = null;
  const add = (entry) => {
    const uuid = `${String(lines.length).padStart(8, '0')}-${sessionId.slice(9)}`;
    lines.push(JSON.stringify({
      parentUuid, isSidechain: false, userType: 'external', cwd: n % 11 === 0 && lines.length > 4 ? path.join(cwd, 'src') : cwd, sessionId, version: '2.1.0', gitBranch: 'main',
      ...(n % 25 === 0 ? { entrypoint: 'sdk-cli' } : { entrypoint: 'cli' }), ...(n % 9 === 0 ? { slug: `plan-${n}` } : {}), uuid, timestamp: new Date(startMs + lines.length * 5000).toISOString(), ...entry,
    }));
    parentUuid = uuid;
  };
  if (n % 6 === 0) lines.push(JSON.stringify({ type: 'file-history-snapshot', messageId: 'm', snapshot: { messageId: 'm', trackedFileBackups: {}, timestamp: new Date(startMs).toISOString() }, isSnapshotUpdate: false }));
  for (let turn = 0; turn < turns; turn++) {
    add({ type: 'user', message: { role: 'user', content: turn ? `And the ${WORDS[(n + turn) % 16]}?` : title(n) } });
    const usage = { input_tokens: 10 + n % 7, output_tokens: 100 + turn, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 };
    add({ type: 'assistant', requestId: `r${n}-${turn}`, message: { id: `msg_${n}_${turn}`, model: n % 3 ? 'claude-sonnet-5' : 'claude-opus-5', role: 'assistant', usage, content: [{ type: 'text', text: `${answer(n, turn)}${WORDS[(n * turn) % 16]}` }] } });
    if (turn === 1 && n % 4 === 0) {
      add({ type: 'assistant', message: { id: `msg_${n}_t`, model: 'claude-sonnet-5', role: 'assistant', usage, content: [{ type: 'tool_use', id: `toolu_${n}`, name: 'Bash', input: { command: 'ls' } }] } });
      add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content: 'src\nREADME.md' }] } });
    }
  }
  if (n % 3 === 0) lines.push(JSON.stringify({ type: 'ai-title', aiTitle: `Title by Claude ${n}`, sessionId }));
  if (n % 50 === 1) lines.push(JSON.stringify({ type: 'custom-title', customTitle: `Titled by hand ${n}`, sessionId }));
  return `${lines.join('\n')}\n`;
}

const fileOf = (run, n) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[folderOf(n)]), `${id(n)}.jsonl`);
function writeOne(run, n, options) {
  const file = fileOf(run, n), at = (Date.now() - (options?.ageMs ?? ageOf(n))) / 1000;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, transcript(run, n, options));
  fs.utimesSync(file, at, at);
}

function writeFiles(run) {
  for (let n = 0; n < COUNT; n++) writeOne(run, n);
  const claude = path.join(run.home, '.claude');
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  for (let i = 0; i < 25; i++) put(path.join(claude, 'plans', `plan-${i * 9}.md`), `# Plan ${i}\n\n- [ ] mend the ${WORDS[i % 16]}\n`);
  put(path.join(claude, 'CLAUDE.md'), '# For all\n');
  for (let i = 0; i < 60; i++) {
    if (`f${i}` === GONE) continue;
    put(path.join(run[`f${i}`], 'src', 'a.js'), '1;\n');
    if (i % 2) put(path.join(run[`f${i}`], 'CLAUDE.md'), `# About ${i}\n`);
  }
  // Subagents of some sessions.
  for (let n = 0; n < 200; n += 8) put(path.join(fileOf(run, n).replace(/\.jsonl$/, ''), 'subagents', `agent-a${n}.jsonl`), transcript(run, n).replaceAll('"isSidechain":false', '"isSidechain":true'));
  for (const i of [3, 4]) put(path.join(run[`f${i}`], '.claude', 'commands', `schedule-old-${i}.md`), `---\nname: From a file ${i}\ncron: 0 6 * * ${i}\nenabled: true\nslug: old-${i}\n---\n\nPrint the tide table.\n`);
  put(path.join(claude, 'stats-cache.json'), JSON.stringify({ version: 1, lastComputedDate: new Date(Date.now() - DAY).toISOString().slice(0, 10), dailyActivity: [{ date: new Date(Date.now() - DAY).toISOString().slice(0, 10), messageCount: 100, sessionCount: 5, toolCallCount: 20 }], totalSessions: COUNT, totalMessages: 9000 }));
  fs.rmSync(run[GONE], { recursive: true, force: true });
}

const NAMED = Array.from({ length: 120 }, (_, i) => i * 7), STARRED = Array.from({ length: 40 }, (_, i) => i * 31), ARCHIVED = Array.from({ length: 700 }, (_, i) => 300 + i * 3).filter((n) => n < COUNT);
const FILED = [...Array.from({ length: 150 }, (_, i) => i * 5 + 1), 75, 125]; // the last two are runs of claude -p

/** Everything the user made, by the older app. */
async function use(page, run) {
  const at = { NAMED: NAMED.map(id), STARRED: STARRED.map(id), ARCHIVED: ARCHIVED.map(id), FILED: FILED.map(id), HIDDEN: HIDDEN.map((key) => run[key]), dirs: Object.keys(FOLDERS).map((key) => run[key]), gone: run[GONE] };
  return page.eval(`(async () => {
    const { NAMED, STARRED, ARCHIVED, FILED, HIDDEN, dirs, gone } = ${JSON.stringify(at)}, api = window.api;
    const ok = async (what, promise) => { const answer = await promise; if (answer?.error) throw new Error(what + ': ' + answer.error); return answer; };
    await ok('settings', api.mergeSetting('global', { uiScale: 1.1, sidebarWidth: 380 }));
    for (let i = 0; i < dirs.length; i += 4) await ok('project settings', api.mergeSetting('project:' + dirs[i], { permissionMode: i % 8 ? 'plan' : 'acceptEdits', addDirs: '/tmp' }));
    for (const [i, s] of NAMED.entries()) await ok('name', api.renameSession(s, 'Named ' + i + (i % 10 ? '' : ' <b>"ä"</b>')));
    for (const s of STARRED) await ok('star', api.toggleStar(s));
    for (const s of ARCHIVED) await ok('archive', api.archiveSession(s, 1));
    for (const dir of HIDDEN) await ok('hide', api.removeProject(dir));
    const projects = [];
    const there = dirs.filter((dir) => dir !== gone);
    for (let i = 0; i < 60; i++) {
      const folders = [there[i % there.length], ...(i % 3 ? [] : [there[(i + 9) % there.length]])].map((path) => ({ path, mode: 'in-place' }));
      const { project } = await ok('project', api.createProject({ name: ['Same name', 'Same name', 'Ünïcode & <i>co</i>'][i] || 'Work ' + i, folders: i === 5 ? [] : folders, sharedBranch: i % 2 === 0 }));
      const { track } = i % 4 ? {} : await ok('track', api.createTrack(project.id, { name: 'Track ' + i }));
      if (i % 5 === 0) { await ok('todos', api.createProjectFile(project.id, 'todos.md')); await ok('todo', api.appendPlanItem(project.id, 'todos', 'Order rope ' + i)); }
      if (i % 9 === 8) await ok('done', api.updateProject(project.id, { status: 'done' }));
      if (i % 13 === 7) await ok('snooze', api.updateProject(project.id, { snoozedUntil: new Date(Date.now() + 9 * 86400000).toISOString() }));
      projects.push({ id: project.id, track: track?.id || null });
    }
    for (const [i, s] of FILED.entries()) { const p = projects[i % 30]; await ok('file', api.setSessionAssignment(s, p.id, i % 2 ? p.track : null)); }
    const far = new Date(Date.now() - 2 * 3600000), when = { atHour: far.getHours(), atMinute: far.getMinutes() };
    const KINDS = [{ every: 'day', ...when }, { every: 'weekdays', ...when }, { every: 'week', weekday: (far.getDay() + 3) % 7, ...when }, { every: 'hour', atMinute: (new Date().getMinutes() + 30) % 60 }, { every: 'cron', cron: '5 4 1 * *' }];
    for (let i = 0; i < 18; i++) {
      const p = projects[i], where = i % 3 === 0 && i % 9 !== 8 ? { projectId: p.id, trackId: p.track } : { cwd: there[i] };
      await ok('schedule', api.createSchedule({ name: 'Task ' + i, ...where, prompt: 'Look at the tide\\n- once', ...KINDS[i % 5], enabled: i % 4 !== 3, catchUp: i < 3 }));
    }
    for (const n of [0, 1, 2]) await ok('limits', api.writeCtxLimits(dirs[n], 300000, 100000));
    // The store of the tokens is opened some seconds after the start, and reads some seconds later still, if not asked.
    const until = async (what, ask) => { for (let i = 0; i < 150; i++) { if (await ask()) return; await new Promise((done) => setTimeout(done, 200)); } throw new Error('no ' + what); };
    await until('store for the tokens', async () => !(await api.rescanTokenStats())?.error);
    await until('tokens', async () => (await api.getTokenStatsSummary({}))?.totals?.output > 0);
    await ok('titles only', api.setSetting('searchTitlesOnly', false));
    localStorage.setItem('filePanelWidth', '612'); localStorage.setItem('speechMutedSessions', JSON.stringify([NAMED[0]]));
  })()`, 90000);
}

const WINDOWS = Array.from({ length: 5 }, (_, i) => ({ x: 10 + i * 90, y: 10 + i * 40, width: 900 + i * 10, height: 600 }));

// Which sessions the two days are about.
const S = { both: id(1), colored: id(2), aside: id(3), named: id(4) };

/** A day with this version: what only it has, on things the older one knows too. */
async function useNew(page, run) {
  const at = { S, folder: run.f3 };
  await page.eval(`(async () => {
    const { S, folder } = ${JSON.stringify(at)}, api = window.api;
    const ok = async (what, promise) => { const answer = await promise; if (answer?.error) throw new Error(what + ': ' + answer.error); return answer; };
    const tree = cachedProjectTreeAll.projects, active = tree.filter((p) => p.status === 'active');
    await ok('labels', api.setSessionLabels(S.both, ['boats', 'ä & b'], []));
    await ok('color', api.setSessionColor(S.colored, 'blue'));
    await ok('folder color', api.setFolderColor(folder, 'red'));
    await ok('prompt', api.savedPrompts('save', { name: 'Review', text: 'Look at {branch}' }));
    await ok('star', api.setProjectStar(folder, true));
    await ok('star', api.setProjectStar(active[0].root, true));
    await ok('aside', api.setSessionAside(S.aside, { untilMs: Date.now() + 3 * 86400000 }));
    await ok('name', api.renameSession(S.named, 'Named in the new one'));
    await ok('schedule', api.createSchedule({ name: 'Made in the new one', cwd: folder, prompt: 'Count', every: 'day', atHour: 3, atMinute: 7, enabled: true, sessionConfig: { claude: { model: 'opus' } } }));
    await ok('project', api.createProject({ name: 'Made in the new one', folders: [{ path: folder, mode: 'in-place' }] }));
    await ok('settings', api.mergeSetting('global', { look: 'light', terminalTheme: 'switchboardLight', terminalFontSize: 14, notifyFinished: true, restoreOnStartup: 'auto' }));
  })()`, 30000);
}

/** A day back with the older one: it saves its forms, changes and deletes things. */
async function useOld(page, run) {
  const at = { S, folder: run.f0 };
  await page.eval(`(async () => {
    const { S, folder } = ${JSON.stringify(at)}, api = window.api;
    const ok = async (what, promise) => { const answer = await promise; if (answer?.error) throw new Error(what + ': ' + answer.error); return answer; };
    const save = async (...scope) => { await openSettingsViewer(...scope); (document.getElementById('sv-save-btn') || document.getElementById('settings-close')).click(); await new Promise((done) => setTimeout(done, 1200)); };
    await save('global'); await save('project', folder);
    await ok('name', api.renameSession(S.both, 'Named in the older one'));
    await ok('star', api.toggleStar(S.colored));
    await ok('archive', api.archiveSession(S.aside, 1));
    const named = (list, name) => list.find((x) => x.name === name);
    await ok('delete project', api.deleteProject(named(cachedProjectTreeAll.projects, 'Work 58').id));
    const schedules = await api.listSchedules(), list = schedules.schedules || schedules;
    await ok('delete schedule', api.deleteSchedule(named(list, 'Task 4').id));
    await ok('change schedule', api.updateSchedule(named(list, 'Made in the new one').id, { atHour: 4 }));
    await ok('project', api.createProject({ name: 'Made in the older one', folders: [{ path: folder, mode: 'in-place' }] }));
  })()`, 30000);
  writeOne(run, 7, { turns: 9, ageMs: 60000 }); // one that went on
  writeOne(run, 3001, { turns: 2, ageMs: 30000 }); // a new one
  await new Promise((done) => setTimeout(done, 3000));
}

/** Made months ago: a day at the test is one the tables cannot tell from it. Only while no app runs. */
function age(run) {
  const done = spawnSync(require('electron'), ['-e', `
    const db = new (require(process.argv[2]))(process.argv[1] + '/switchboard.db');
    const ago = new Date(Date.now() - 100 * 86400000).toISOString();
    const back = (i) => new Date(Date.now() - i * 86400000).toISOString();
    for (const [i, id] of db.prepare('SELECT id FROM projects ORDER BY slug').pluck().all().entries()) db.prepare('UPDATE projects SET created = ?, modified = ? WHERE id = ?').run(ago, back(i + 1), id);
    // Those that ran: a session of its own, and when.
    const ran = JSON.parse(process.argv[3]);
    for (const [i, id] of db.prepare("SELECT id FROM schedules WHERE enabled = 1 AND name LIKE 'Task %' ORDER BY name").pluck().all().entries()) {
      db.prepare('UPDATE schedules SET lastRunAt = ?, lastSessionId = ? WHERE id = ?').run(back(i + 2), ran[i], id);
      db.prepare('INSERT INTO session_meta (sessionId, scheduleId, scheduledAt) VALUES (?, ?, ?) ON CONFLICT(sessionId) DO UPDATE SET scheduleId = excluded.scheduleId, scheduledAt = excluded.scheduledAt').run(ran[i], id, back(i + 2));
    }
    db.prepare('UPDATE tracks SET created = ?').run(ago);
    db.prepare('UPDATE schedules SET created = ?').run(ago);
    db.close();`, run.data, path.join(REPO, 'node_modules', 'better-sqlite3'), JSON.stringify(Array.from({ length: 20 }, (_, i) => id(200 + i * 2)))], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
  if (done.status) throw new Error(done.stderr);
}

module.exports = { COUNT, FOLDERS, NAMED, STARRED, ARCHIVED, FILED, HIDDEN, GONE, WINDOWS, S, id, title, folderOf, writeFiles, writeOne, use, useNew, useOld, age };
