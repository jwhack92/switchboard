'use strict';

// A set of its own with `--all`: what a real day brings together. An attempt that is
// cleared, handed off and archived; a session at a usage limit with next messages whose
// work goes on in a new one; one that is taken over from the cloud with a pin and a place
// in a set; a scheduled run in a worktree that is to go; a terminal with a name over a
// restart; a file with text that is not
// saved while a branch is merged into its folder. Alone: npm run smoke -- --seams
//
// The rules of each part are in its own test.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, shown, openOlder, newWindow, programs, isAlive, hasKeyboard, says, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSION = { id: 'e2222222-2222-4222-8222-222222222222', title: 'Paint the pier' };
const TASK = 'Mend the large net at the left side of the pier';
const CLOUD = 'session_01SmokeSeams';
const SCHEDULE = '---\nname: Nightly look\ncron: 0 3 * * *\ncli:\n  allowed-tools: Read\n---\nLook at the net.\n';
const js = JSON.stringify;

const git = (run, cwd, ...args) => execFileSync('git', args, { cwd, env: run.env, stdio: 'pipe' }).toString().trim();

function fill(run) {
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(run.harbor, name)), { recursive: true }); fs.writeFileSync(path.join(run.harbor, name), text); };
  write('net.txt', 'one\ntwo\nthree\n');
  write('.claude/commands/schedule-look.md', SCHEDULE);
  git(run, run.harbor, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false'], ['core.autocrlf', 'false']]) git(run, run.harbor, 'config', key, value);
  git(run, run.harbor, 'add', '-f', '.');
  git(run, run.harbor, 'commit', '-q', '-m', 'Tie the net');
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'));
  fs.writeFileSync(path.join(dir, `${SESSION.id}.jsonl`), makeTranscript({ sessionId: SESSION.id, cwd: run.harbor, title: SESSION.title, startMs: Date.now() - 3600000, turns: 3 }));
}

/** What a window knows and shows, for a check that waited in vain. */
const STATE = `JSON.stringify({ hidden: document.hidden, pointer: [...document.querySelectorAll(':hover')].map((el) => el.id || el.className).join(' > ').slice(0, 160),
  known: sessionMap.size, rows: [...document.querySelectorAll('.session-item')].map((el) => el.textContent.trim().slice(0, 30)), groups: [...document.querySelectorAll('.project-group')].map((el) => el.id) })`;

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let second = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  await check('the app starts for what meets on a day', async () => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    await page.waitFor('the session in the list', shown(row(SESSION)), 15000);
    await newWindow(page);
    second = (await app.windows(2)).find((one) => one !== page);
    await openOlder(second);
    // The list holds still under a pointer, and that of whoever sits at this computer may lie on it.
    for (const one of [page, second]) await one.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 650 });
    await second.waitFor('the list in the second window', shown(row(SESSION)), 15000);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  const both = async (what, code, ms = 15000) => { for (const where of [page, second]) await where.waitFor(what, code, ms).catch(async (err) => { throw new Error(`${err.message} in the ${where === page ? 'first' : 'second'} window: ${await where.eval(STATE)}`); }); };
  const of = (id, what) => `sessionMap.get(${js(id)})?.${what}`;
  const summary = (id) => `document.querySelector(${js(`${row({ id })} .session-summary`)})?.textContent`;
  const argsOf = (id) => waitFor('its program', () => programs(run).find((one) => one.args.includes(id)), 15000).then((one) => one.args.join(' '));
  const held = path.join(run.root, 'hold');
  /** "Continue in new session", without the hook that offers it (ctx-handoff.js handoffContinue). */
  const handOff = (id) => page.eval(`(async () => {
    const target = handoffLaunchTarget(${js(id)});
    const options = await resolveDefaultSessionOptions(target, ${js(id)});
    const name = handoffContinueName(${js(id)});
    const next = await launchNewSession(target, { ...options, worktree: false, initialPrompt: 'go on from there', goesOnFrom: ${js(id)} }, { name });
    handoffNameStore().remember(next, name);
    await window.NextMessages.follow(${js(id)}, next);
    return next;
  })()`, 20000);
  let trees = [];

  await check('an attempt stays that attempt after /clear and a hand-off, with its label, color and model', async () => {
    const made = await page.eval(`window.api.sessionAttempts('make', ${js(run.harbor)}, { name: ${js(TASK)}, from: 'refs/heads/main', attempts: [{ model: 'opus', effort: '' }, { model: '', effort: '' }] })`, 30000);
    if (!made.ok) throw new Error(made.error);
    trees = made.task.attempts.map((one) => one.tree);
    const ids = [];
    for (const attempt of made.task.attempts) {
      ids.push(await page.eval(`(async () => {
        const target = { projectPath: ${js(attempt.folder)} };
        const options = { ...await resolveDefaultSessionOptions(target), worktree: false, initialPrompt: ${js(TASK)} };
        if (${js(attempt.model)}) options.model = ${js(attempt.model)};
        return launchNewSession(target, options, { name: Attempts.sessionName(${js(TASK)}, ${attempt.n}) });
      })()`, 20000));
    }
    await both('both attempts', `document.querySelectorAll('.attempts-group .session-item').length === 2`);
    const [first] = ids;
    await page.waitFor('it to be read', `${of(first, 'messageCount')} > 0`, 15000);
    await page.eval(`(async () => { await toggleSessionStar(sessionMap.get(${js(first)})); await window.api.setSessionColor(${js(first)}, 'blue'); await window.api.setSessionLabels(${js(first)}, ['net'], []); })()`);
    await both('its color and label', `${of(first, 'color')} === 'blue' && ${of(first, 'labels')}?.[0] === 'net'`);

    await page.eval(`openSession(sessionMap.get(${js(first)}))`);
    await hasKeyboard(page, first);
    await page.typeLine('/clear');
    const cleared = await page.waitFor('its new id', `activeSessionId !== ${js(first)} && activeSessionId`, 15000);
    await both('the row after /clear', `${summary(cleared)} === 'Attempt 1 · opus' && ${of(cleared, 'color')} === 'blue' && ${of(cleared, 'labels')}?.[0] === 'net'`);

    const next = await handOff(cleared);
    if (!(await argsOf(next)).includes('--model opus')) throw new Error(`the new one was started with ${await argsOf(next)}`);
    await both('the row after the hand-off', `${summary(next)} === 'Attempt 1 · opus' && ${of(next, 'color')} === 'blue' && ${of(next, 'labels')}?.[0] === 'net'`);
    await picture();
    await page.fill('#search-input', 'label:net', 'the search field');
    await page.waitFor('it to be found by its label', shown(row({ id: next })), 15000);
    // Taken off the row, it is off the part before it too, which had it first.
    await page.eval(`window.api.setSessionLabels(${js(next)}, [], ['net'])`);
    await both('the label to be off all parts', `[${js(cleared)}, ${js(next)}].every((id) => sessionMap.get(id)?.labels?.length === 0)`);
    await page.click('#search-clear', 'Clear');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 300 }); // the list waits while the pointer is over it

    // Archived it leaves the group, and Undo brings it back into it, set aside as it was.
    await page.eval(`window.api.stopSession(${js(cleared)}, { wait: true })`, 15000);
    await page.eval(`window.api.stopSession(${js(next)}, { wait: true })`, 15000);
    await page.eval(`window.api.setSessionAside(${js(next)}, { untilMs: Date.now() + 3600000 })`);
    await page.eval(`window.api.archiveSession(${js(next)}, 1, [])`);
    await both('it to be archived', `!!${of(next, 'archived')} && !document.querySelector(${js(`.attempts-group ${row({ id: next })}`)})`);
    await page.eval(`undoArchive([{ sessionId: ${js(next)} }], null)`);
    await both('it to be back, set aside', `!!document.querySelector(${js(`.attempts-group ${row({ id: next })}`)}) && stateForId(${js(next)}).state === 'aside'`);
    await page.eval(`window.api.takeSessionBack(${js(next)})`);

    // In the other window it is the same attempt.
    await second.eval(`openSession(sessionMap.get(${js(next)}))`);
    await says(second, next, 'stand-in ready', 15000);
    await both('its row, whichever window has it', `${summary(next)} === 'Attempt 1 · opus'`);
    await second.eval(`window.api.stopSession(${js(next)}, { wait: true })`, 15000);
    await page.eval(`window.api.stopSession(${js(ids[1])}, { wait: true })`, 15000);
  });

  await check('a session at a limit whose work goes on in a new one does not go on as well, and its next messages wait there', async () => {
    const { id } = SESSION;
    await page.click(`${row(SESSION)} .session-summary`, 'the session');
    await says(page, id, 'stand-in ready');
    await hasKeyboard(page, id);
    await page.typeLine('box');
    await says(page, id, '\u276f');
    await page.eval(`(async () => { await window.api.nextMessages('pause', ${js(id)}); for (const text of ['first step', 'second step']) await window.api.nextMessages('add', ${js(id)}, text); })()`);
    await page.typeLine('limit 3600');
    await both('the limit', `!!sessionSignals.get(${js(id)})?.limit`);
    const went = await page.eval(`window.api.planUseGoOn(${js(id)}, true)`);
    if (!went.ok) throw new Error(went.error);
    await both('that it goes on', `sessionSignals.get(${js(id)}).limit.goOn === true`);
    const next = await handOff(id);
    await both('that it does not any more', `sessionSignals.get(${js(id)}).limit && !sessionSignals.get(${js(id)}).limit.goOn && document.querySelector(${js(`${row(SESSION)} .session-pill.limit .pill-text`)})?.textContent.startsWith('limit until ')`);
    const lists = await page.eval(`Promise.all([${js(id)}, ${js(next)}].map((one) => window.api.nextMessages('list', one))).then((all) => all.map((v) => [v.count, v.paused]).join('|'))`);
    if (lists !== '0,false|2,true') throw new Error(`the messages are ${lists}`);
    await picture();
    for (const one of [id, next]) await page.eval(`window.api.stopSession(${js(one)}, { wait: true })`, 15000);
  });

  await check('a session taken over from the cloud keeps the pin and color it got meanwhile, and its place in a set', async () => {
    fs.writeFileSync(held, '');
    const before = await page.eval(`launchNewSession({ projectPath: ${js(run.harbor)} }, { cloud: { takeOver: ${js(CLOUD)} } })`, 20000);
    await says(page, before, 'stand-in ready', 15000);
    await page.eval(`(async () => { await toggleSessionStar(sessionMap.get(${js(before)})); await window.api.setSessionColor(${js(before)}, 'green'); await window.api.setSessionLabels(${js(before)}, ['sky'], []); })()`);
    const saved = await page.eval(`window.api.startSets('save', { name: 'Evening', all: true })`, 15000);
    if (saved.error) throw new Error(saved.error);
    fs.rmSync(held);
    const id = await page.waitFor('its own id', `activeSessionId !== ${js(before)} && activeSessionId`, 15000);
    await both('its pin, color and label', `!!${of(id, 'starred')} && ${of(id, 'color')} === 'green' && ${of(id, 'labels')}?.[0] === 'sky' && ${of(id, 'messageCount')} > 0`);
    await both('one row of it', `!!document.querySelector(${js(row({ id }))}) && !document.querySelector(${js(row({ id: before }))})`);
    await picture();
    await page.eval(`window.api.stopSession(${js(id)}, { wait: true })`, 15000);
    await page.eval(`window.api.startSets('start', ${js(saved.id)})`);
    await page.waitFor('the set to be started', `window.api.startSets('state').then((state) => state.over)`, 30000);
    const state = await page.eval(`window.api.startSets('state')`);
    if (state.problems.length || state.open !== 1) throw new Error(`the set says ${js(state)}`);
    await argsOf(id).then((args) => { if (!args.includes('--resume')) throw new Error(`it was started with ${args}`); });
    await page.eval(`window.api.stopSession(${js(id)}, { wait: true })`, 15000);
  });

  await check('a worktree that a scheduled run works in stays, and goes when that has ended', async () => {
    const [tree] = trees;
    const project = await page.eval(`window.api.createProject({ name: 'Smoke seams', folders: [{ path: ${js(run.harbor)}, mode: 'in-place' }] })`);
    if (project.error) throw new Error(project.error);
    run.project = project.id || project.project.id;
    const ask = () => page.eval(`window.api.gitWorktrees('check', ${js(run.project)}, ${js(run.harbor)}, ${js(tree)})`, 20000);
    fs.writeFileSync(held, '');
    const started = await page.eval(`window.api.runScheduleNow(${js(path.join(tree, '.claude', 'commands', 'schedule-look.md'))})`, 15000);
    if (!started.ok) throw new Error(started.error);
    const program = await waitFor('its program', () => programs(run).find((one) => one.args.includes('-p') && one.sessionId === started.sessionId), 15000);
    const busy = await ask();
    if (!busy.stays?.some((why) => why.includes('Nightly look'))) throw new Error(`with a run in it: ${js(busy)}`);
    fs.rmSync(held);
    await waitFor('the run to end', () => !isAlive(program.pid), 15000);
    let last = null;
    await waitFor('it to be free', async () => { last = await ask(); return last.stays?.length === 0; }, 15000).catch((err) => { throw new Error(`${err.message}: ${js(last)}`); });
  });

  await check('a terminal with a name comes back after a restart in its project, and set aside still', async () => {
    await page.eval(`launchTerminalSession({ projectPath: ${js(run.harbor)} })`, 20000);
    const id = await page.waitFor('the terminal', `sessionMap.get(activeSessionId)?.type === 'terminal' && activeSessionId`, 15000);
    const done = await page.eval(`(async () => {
      await window.api.renameSession(${js(id)}, 'Tide watch');
      const filed = await window.api.setSessionAssignment(${js(id)}, ${js(run.project)}, null);
      const aside = await window.api.setSessionAside(${js(id)}, { untilMs: Date.now() + 3600000 });
      return [filed.error, aside.error].filter(Boolean).join();
    })()`);
    if (done) throw new Error(done);
    await sleep(700); // the record of the open sessions is written 0.5 s after a change
    for (const window of [second, page]) await app.closeWindow(window);
    await waitFor('the process of the app to end', () => app.exit, 20000);
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await page.waitFor('the offer', shown('.restore-bar-btn--primary'), 15000);
    await sleep(3000); // the look at what is set aside comes by meanwhile, and the terminal is not there yet
    await page.click('.restore-bar-btn--primary', 'Reopen');
    await page.waitFor('it to be back', `${of(id, 'name')} === 'Tide watch' && ${of(id, 'projectId')} === ${js(run.project)} && stateForId(${js(id)}).state === 'aside'`, 15000);
    await picture();
  });

  await check('a merge into a folder leaves text that is typed there and not saved, and says so', async () => {
    const [, tree] = trees;
    fs.writeFileSync(path.join(tree, 'net.txt'), 'one\ntwo\nthree, mended\n');
    git(run, tree, 'commit', '-qam', 'Mend it');
    const branch = git(run, tree, 'branch', '--show-current');
    await page.eval('loadProjects()');
    await page.click('.sidebar-tab[data-tab="projects"]', 'the tab Projects');
    await page.eval(`selectProject(${js(run.project)}, { tab: 'git' }); 1`);
    await page.waitFor('the changes', shown('#git-workspace-view'), 15000);
    await page.eval(`openGitFile(selectedProject(), { path: ${js(run.harbor)} }, 'net.txt', 1)`);
    const text = `(document.querySelector('.git-file-viewer .cm-content')?.textContent || '')`;
    await page.waitFor('the file in the editor', `${text}.includes('three')`, 15000);
    await page.click('.git-file-viewer .cm-content', 'the editor');
    await page.key('Home', { code: 'Home', keyCode: 36, modifiers: 2 });
    await page.send('Input.insertText', { text: 'typed ' });
    await page.waitFor('what is typed', `${text}.includes('typed ')`);
    const land = (action, request) => page.eval(`window.api.gitLand(${js(action)}, { projectId: ${js(run.project)}, folderPath: ${js(run.harbor)} }, ${js(request)})`, 20000);
    const [head, source] = ['main', branch].map((name) => git(run, run.harbor, 'rev-parse', name));
    const merged = await land('merge', { into: 'main', head, sources: [{ branch, head: source, forward: false, message: 'Mend the net' }] });
    const version = git(run, run.harbor, '--version');
    const [, major, minor] = /(\d+)\.(\d+)/.exec(version).map(Number);
    if (major < 2 || (major === 2 && minor < 38)) {
      if (merged.ok || !merged.error.includes('takes Git 2.38 or newer')) throw new Error(`with ${version}: ${js(merged)}`);
      if (!await page.eval(`${text}.includes('typed ')`)) throw new Error('what was typed is gone');
      console.log(`  not tried any further: this computer has ${version}`);
      return;
    }
    if (!merged.ok) throw new Error(merged.error);
    await page.waitFor('the word that the file has changed', `document.querySelector('.git-file-viewer').textContent.includes('This file changed on disk')`, 15000);
    if (!await page.eval(`${text}.includes('typed ')`)) throw new Error('what was typed is gone');
    if (fs.readFileSync(path.join(run.harbor, 'net.txt'), 'utf8') !== 'one\ntwo\nthree, mended\n') throw new Error('the merged file was written over');
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 150000 };
