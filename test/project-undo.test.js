'use strict';
// Undo of a project, a track and a folder that were taken away: the rows are
// as before (project-undo-db.js with the real db.js, and projects.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { load } = require('../test-support/source-cut');
const { createThreadHost } = require('../test-support/thread-host');

const ROOT = path.join(__dirname, '..');
// db.js needs better-sqlite3, which is built for Electron.
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: ROOT, env });

async function run(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-project-undo-'));
  try {
    const answer = await host.run({ env: { ...env, SWITCHBOARD_DATA_DIR: dir }, code: `
      const db = require(${JSON.stringify(path.join(ROOT, 'db.js'))});
      const projects = require(${JSON.stringify(path.join(ROOT, 'projects.js'))});
      const root = ${JSON.stringify(path.join(dir, 'harbor'))};
      projects.init({ db, log: { info() {}, warn() {}, error() {} } });
      const at = '2026-01-01T00:00:00.000Z';
      db.insertProject({ id: 'p', name: 'Harbor', slug: 'harbor', root, status: 'active', sharedBranch: 1, created: at, modified: at });
      db.updateProject('p', { defaultCwd: '/w/api/src' });
      db.upsertProjectFolder({ projectId: 'p', path: '/w/api', mode: 'worktree', sourcePath: '/s/api', branch: 'b', sortOrder: 3 });
      db.noteOwnTop('/w/api'); db.noteOwnTop('/w/none');
      db.insertTrack({ id: 't', projectId: 'p', name: 'Build', cwd: '/w/api', cli: 'claude', status: 'done', sortOrder: 2, created: at });
      db.insertSchedule({ id: 's', name: 'Nightly', projectId: 'p', trackId: 't', prompt: 'x', every: 'day', atHour: 3, enabled: false, lastRunAt: at, created: at, sessionConfig: { model: 'm' } });
      db.insertPlanLink({ projectId: 'p', file: 'plan.md', itemText: 'i', sessionId: 'one', kind: 'start', at });
      db.setSessionAssignment('one', 'p', 't'); db.setSessionAssignment('two', 'p', 't'); db.setSessionAssignment('three', 'p', null);
      db.setArchived('two', 1);
      const all = () => ({ projects: db.listProjects().map(({ modified, ...row }) => row), folders: db.listAllProjectFolders(), tracks: db.listAllTracks(), schedules: db.listSchedules(),
        links: db.listPlanLinks('p'), sessions: ['one', 'two', 'three'].map((id) => { const { projectId, trackId, formerTrackName, archived } = db.getMeta(id); return { id, projectId, trackId, formerTrackName, archived }; }) });
      (async () => { ${body} })().then((out) => { console.log(JSON.stringify(out)); db.closeDb(); }, (err) => { console.error(err); process.exitCode = 1; });
    ` });
    assert.equal(answer.status, 0, answer.stderr);
    return JSON.parse(answer.stdout.trim().split('\n').pop());
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

// A folder and a thread of its own each, and most of the time a disk or a clock is waited for: some at a time.
test.describe('back again', { concurrency: 4 }, () => {

test('a removed project comes back with its folders, tracks, tasks and sessions, once', async () => {
  const { before, gone, undone, after, again } = await run(`
    const before = all();
    const { undo } = projects.deleteProject('p');
    const gone = all();
    const undone = await projects.undoRemoval(undo);
    return { before, gone, undone, after: all(), again: await projects.undoRemoval(undo) };`);
  assert.deepEqual([gone.projects, gone.tracks, gone.schedules, gone.sessions[0].projectId], [[], [], [], null]);
  assert.equal(undone.ok, true);
  assert.deepEqual(after, before);
  assert.match(again.error, /no longer be undone/);
});

test('a deleted scheduled task comes back with its settings and its sessions, and does not make up for the time it was gone', async () => {
  const { before, gone, after, armed, general, noProject } = await run(`
    db.updateSchedule('s', { enabled: true, catchUp: true });
    db.recordScheduleRun('s', 'one', at);
    const linked = () => ['one', 'two'].map((id) => { const { scheduleId, scheduledAt } = db.getMeta(id); return [scheduleId, scheduledAt]; });
    const task = () => { const { armedAt, ...row } = db.getSchedule('s') || {}; return row; };
    const before = [task(), linked()];
    let { undo } = projects.deleteSchedule('s');
    const gone = [db.listSchedules(), linked()];
    await projects.undoRemoval(undo);
    const after = [task(), linked()], armed = db.getSchedule('s').armedAt;
    ({ undo } = projects.deleteSchedule('s'));
    projects.deleteTrack('t');
    await projects.undoRemoval(undo);
    const general = db.getSchedule('s').trackId;
    ({ undo } = projects.deleteSchedule('s'));
    projects.deleteProject('p');
    return { before, gone, after, armed, general, noProject: await projects.undoRemoval(undo) };`);
  assert.deepEqual(gone, [[], [[null, null], [null, null]]]);
  assert.deepEqual(after, before);
  assert.deepEqual(after[1][0], ['s', '2026-01-01T00:00:00.000Z']);
  assert.ok(Date.parse(armed) > Date.now() - 60000);
  assert.equal(general, null, 'its track is gone: in General');
  assert.match(noProject.error, /project is gone/);
});

test('a session that was filed elsewhere since stays there, and a name that is taken is said', async () => {
  const { session, error, projects, again, back } = await run(`
    let { undo } = projects.deleteProject('p');
    db.insertProject({ id: 'q', name: 'Other', slug: 'other', root: root + '2', status: 'active', created: at, modified: at });
    db.setSessionAssignment('one', 'q', null);
    await projects.undoRemoval(undo);
    const session = all().sessions[0];
    ({ undo } = projects.deleteProject('p'));
    db.insertProject({ id: 'r', name: 'Harbor', slug: 'harbor', root, status: 'active', created: at, modified: at });
    const { error } = await projects.undoRemoval(undo);
    const ids = all().projects.map(({ id }) => id).sort();
    db.deleteProject('r');
    const again = await projects.undoRemoval(undo);
    return { session, error, projects: ids, again: again.ok, back: all().tracks.length };`);
  assert.equal(session.projectId, 'q');
  assert.match(error, /another one with this name now/);
  assert.deepEqual(projects, ['q', 'r'], 'nothing is half there');
  assert.deepEqual([again, back], [true, 1], 'once the name is free, Undo has all of it still');
});

test('a deleted track comes back under its sessions and tasks; what was archived with it is not archived again', async () => {
  for (const archiveSessions of [false, true]) {
    const { before, gone, undone, after } = await run(`
      const before = all();
      const { undo } = projects.deleteTrack('t', { archiveSessions: ${archiveSessions} });
      const gone = all();
      const undone = await projects.undoRemoval(undo);
      return { before, gone, undone, after: all() };`);
    assert.deepEqual(gone.sessions.map(({ trackId, formerTrackName, archived }) => [trackId, formerTrackName, !!archived]),
      [[null, 'Build', archiveSessions], [null, 'Build', true], [null, null, false]]);
    assert.equal(gone.schedules[0].trackId, null);
    assert.deepEqual([undone.trackId, undone.sessionIds.sort()], ['t', ['one', 'two']]);
    assert.deepEqual(after, before);
  }
});

test('of a track deleted with its sessions, one that was taken out of the archive since is not put back into it', async () => {
  const { sessions } = await run(`
    const { undo } = projects.deleteTrack('t', { archiveSessions: true });
    db.setArchived('two', 0);
    await projects.undoRemoval(undo);
    return all();`);
  assert.deepEqual(sessions.map(({ trackId, archived }) => [trackId, archived]), [['t', 0], ['t', 0], [null, 0]]);
});

test('a session that went on under another id while its track, project or task was gone comes back into it', async () => {
  const removals = { track: "projects.deleteTrack('t')", project: "projects.deleteProject('p')", task: "projects.deleteSchedule('s')" };
  for (const [what, remove] of Object.entries(removals)) {
    const { row, task, links } = await run(`
      db.recordScheduleRun('s', 'one', at);
      const { undo } = ${remove};
      db.copySessionAssignment('one', 'next'); db.rekeyPlanLinks('one', 'next'); db.rekeyScheduleSession('one', 'next'); projects.sessionGoesOn('one', 'next');
      await projects.undoRemoval(undo);
      return { row: db.getMeta('next'), task: db.getSchedule('s'), links: db.listPlanLinks('p') };`);
    assert.deepEqual([row?.projectId, row?.trackId], ['p', 't'], what);
    if (what !== 'track') assert.equal(task.lastSessionId, 'next', what);
    if (what === 'task') assert.equal(row.scheduleId, 's');
    assert.deepEqual(links.map(({ sessionId }) => sessionId), ['next'], what);
  }
});

test('a track and one of its tasks, both deleted, are together again whichever comes back first', async () => {
  for (const [first, second] of [['Track', 'Schedule'], ['Schedule', 'Track']]) {
    for (const undos of ['[a, b]', '[b, a]']) {
      const { schedules } = await run(`
        const [a, b] = [projects.delete${first}('${first[0].toLowerCase()}').undo, projects.delete${second}('${second[0].toLowerCase()}').undo];
        for (const undo of ${undos}) await projects.undoRemoval(undo);
        return all();`);
      assert.deepEqual(schedules.map(({ trackId }) => trackId), ['t'], `${first}, ${second}, undone ${undos}`);
    }
  }
});

test('what one window deleted can still be undone after another one deleted twenty things', async () => {
  const { ok } = await run(`
    const { undo } = projects.deleteTrack('t');
    for (let i = 0; i < 25; i++) { db.insertTrack({ id: 'x' + i, projectId: 'p', name: 'x', status: 'active', sortOrder: 9, created: at }); projects.deleteTrack('x' + i); }
    return projects.undoRemoval(undo);`);
  assert.equal(ok, true);
});

test('a detached folder comes back, with the places sessions started in unless they were set again', async () => {
  const { before, gone, after, kept } = await run(`
    const before = all();
    let { undo } = await projects.detachFolder('p', '/w/api', {});
    const gone = all();
    await projects.undoRemoval(undo);
    const after = all();
    ({ undo } = await projects.detachFolder('p', '/w/api', {}));
    db.updateProject('p', { defaultCwd: '/w/new' });
    await projects.undoRemoval(undo);
    return { before, gone, after, kept: all().projects[0].defaultCwd };`);
  assert.deepEqual([gone.folders, gone.projects[0].defaultCwd, gone.tracks[0].cwd], [[], null, null]);
  assert.deepEqual(after, before);
  assert.equal(kept, '/w/new');
});

test('Undo of a detach leaves the folder alone that was attached again since', async () => {
  const { folders } = await run(`
    const { undo } = await projects.detachFolder('p', '/w/api', {});
    db.upsertProjectFolder({ projectId: 'p', path: '/w/api', mode: 'in-place', sortOrder: 7 });
    await projects.undoRemoval(undo);
    return all();`);
  assert.deepEqual(folders.map(({ mode, sortOrder }) => [mode, sortOrder]), [['in-place', 7]]);
});

test('of two removals one after the other each keeps its Undo', () => {
  const notes = [];
  const page = load(fs.readFileSync(path.join(ROOT, 'public/project-undo.js'), 'utf8'), { file: 'public/project-undo.js', globals: { showStatusNote: (note) => notes.push(note) } });
  page.noteRemoved('one', 'u1');
  page.noteRemoved('two', 'u2');
  assert.ok(!notes[0].key || notes[0].key !== notes[1].key, 'a later line with the same key takes the place of the earlier one');
});

});
