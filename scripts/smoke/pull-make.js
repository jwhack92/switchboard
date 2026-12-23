'use strict';

// A set of its own with `--all`: "Make a pull request…" out of the Git tab and out of the
// menu of a session, and the log of a failed check. Alone: npm run smoke -- --pull-make
//
// Nothing leaves this computer. The address of origin is one on github.com, and its ssh is
// a script that leads to a bare repository on the disk (test-support/ssh-standin.sh); every
// other way is forbidden to git there. gh is a script that answers out of files. The rules
// themselves: test/pull-make.test.js, test/pull-log.test.js.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, shown, choose, openOlder, screenOf, says, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = {
  pier: { id: 'f1111111-1111-4111-8111-111111111111', project: 'pier', title: 'Build the pier' },
  buoy: { id: 'f2222222-2222-4222-8222-222222222222', project: 'buoy', title: 'Lay the buoy' },
};
const { pier, buoy } = SESSIONS;
const ADDRESS = 'git@github.com:acme/harbor.git';
const OTHER = 'git@github.com:other/harbor.git';
const SSH = path.join(__dirname, '..', '..', 'test-support', 'ssh-standin.sh');
const slashes = (file) => file.split(path.sep).join('/');
const LOG = [
  ...Array.from({ length: 400 }, (_, i) => `ok ${i} - a boat comes in`),
  '\x1b[31mnot ok 400 - the gate <b>opens</b>\x1b[0m', '  expected 1, got 2', '  @secrets.txt',
  '##[error]Process completed with exit code 1.',
].map((line) => `test\tRun the tests\t2026-12-01T10:00:00.1234567Z ${line}`).join('\n');

const gitIn = (run, dir, ...args) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: dir, env: run.env, stdio: 'pipe' }).toString().trim();

/** Two branches of one repository, each in a folder of its own, with a session in it. */
function fill(run) {
  const commit = (dir, name, message) => { fs.writeFileSync(path.join(dir, name), `${name}\n`); gitIn(run, dir, 'add', '.'); gitIn(run, dir, 'commit', '-q', '-m', message); };
  const { harbor, origin } = run;
  gitIn(run, harbor, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(harbor, '.github'));
  fs.writeFileSync(path.join(harbor, '.github', 'pull_request_template.md'), '## How was it tried\n');
  commit(harbor, 'README.md', 'Open the harbor');
  for (const bare of [origin, run.other]) gitIn(run, bare, 'init', '-q', '--bare', '-b', 'main');
  for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false'],
    ['protocol.allow', 'never'], ['protocol.ssh.allow', 'always'], ['ssh.variant', 'simple'], ['core.sshCommand', `SSH_STANDIN_DIR='${slashes(path.dirname(origin))}' sh '${slashes(SSH)}'`], ['remote.origin.url', ADDRESS], ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']]) gitIn(run, harbor, 'config', key, value);
  for (const address of [OTHER, ADDRESS]) { gitIn(run, harbor, 'remote', 'set-url', 'origin', address); gitIn(run, harbor, 'push', '-q', 'origin', 'main'); }
  for (const [dir, branch] of [[run.pier, 'claude/build-the-pier'], [run.buoy, 'claude/lay-the-buoy']]) {
    fs.rmdirSync(dir); // empty: git makes it
    gitIn(run, harbor, 'worktree', 'add', '-q', '-b', branch, dir);
  }
  commit(run.pier, 'pier.js', 'Drive the posts in');
  commit(run.pier, 'rail.js', 'Put up a rail');
  commit(run.buoy, 'buoy.js', 'Lay the buoy\n\nShips could not see the rock.');
  for (const session of Object.values(SESSIONS)) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs: Date.now() - 3600000 }));
  }
  if (process.platform === 'win32') return;
  // gh: an answer for each kind of call, out of the files of ghDir.
  const at = (name) => `'${path.join(run.home, 'gh', name)}'`;
  fs.mkdirSync(path.join(run.home, 'gh'));
  fs.writeFileSync(path.join(run.home, 'gh', 'log'), LOG);
  fs.writeFileSync(path.join(run.home, 'gh', 'list'), '[]');
  fs.writeFileSync(path.join(run.bin, 'gh'), `#!/bin/sh
echo "$*" >> ${at('calls')}
case "$*" in
  *"--method POST"*) cat > ${at('posted')}; if [ -f ${at('refuse')} ]; then echo 'gh: Validation Failed (HTTP 422)' >&2; exit 1; fi; echo '{"url":"https://github.com/acme/harbor/pull/77"}';;
  *"--method GET"*) cat ${at('list')};;
  "run view"*) cat ${at('log')};;
  *"--json statusCheckRollup "*) echo '[{"name":"test","flow":"CI","status":"COMPLETED","conclusion":"FAILURE","at":"2026-12-01T10:00:00Z","link":"https://github.com/acme/harbor/actions/runs/5/job/6"}]';;
  "pr view"*) echo '{"state":"OPEN","isDraft":true,"reviewDecision":"","head":"${'a'.repeat(40)}","author":"me","checks":[{"name":"test","flow":"CI","status":"COMPLETED","conclusion":"FAILURE","at":"2026-12-01T10:00:00Z"}],"comments":[],"reviews":[]}';;
  *) echo "not known here: $*" >&2; exit 1;;
esac
`, { mode: 0o755 });
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const gh = (name) => path.join(run.home, 'gh', name);
  const there = (branch, bare = run.origin) => { try { return gitIn(run, bare, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`); } catch { return ''; } };
  const saysIn = (what, selector, text) => page.waitFor(what, `(document.querySelector(${JSON.stringify(selector)})?.textContent || '').includes(${JSON.stringify(text)})`, 15000);
  const button = (text) => `[...document.querySelectorAll('.gl-dialog .add-project-actions button')].find((one) => one.textContent === ${JSON.stringify(text)} && !one.disabled && !one.hidden)`;
  const press = async (text) => {
    await page.waitFor(`the button "${text}"`, `!!${button(text)}`, 15000);
    await page.eval(`${button(text)}.focus()`);
    await page.enter();
  };
  const hasGone = () => page.waitFor('the dialog to close', `!document.querySelector('.gl-dialog')`);
  const pictures = async (name) => {
    try {
      for (const [label, width, scale] of [['100', 1280, 1], ['200', 1280, 2], ['800-at-100', 800, 1], ['800-at-200', 800, 2]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: scale, mobile: false });
        await sleep(250);
        if (await page.eval(`[...document.querySelectorAll('.gl-dialog, .pm-slot')].some((one) => one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().right > innerWidth)`)) throw new Error(`it is wider than its place at ${label}`);
        await page.screenshot(path.join(out, `pull-make-${name}-${label}.png`));
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  };
  const rowSays = (session, number) => page.waitFor(`#${number} at the session`, `window.PullRequests.linksFor(${JSON.stringify(session.id)}).some((one) => one.number === ${number})`, 15000);

  await check('the app starts for the pull requests', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of Object.values(SESSIONS)) await page.waitFor(`"${session.title}" in the list`, shown(row(session)), 15000);
  });
  if (results.at(-1).outcome !== 'PASS' || process.platform === 'win32') return; // only a gh.exe is started there, and a script is none

  let project = null;
  await check('a pull request is made in the Git tab: nothing goes before the button, and a refusal says what was done', async () => {
    const made = await page.eval(`window.api.createProject({ name: 'Smoke pier', folders: [{ path: ${JSON.stringify(run.pier)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    project = made.id || made.project?.id;
    await page.eval('loadProjects()');
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await page.eval(`selectProject(${JSON.stringify(project)}, { tab: 'git' }); 1`);
    await page.waitFor('the button', `(${shown('#git-pull-make')}) && document.getElementById('git-pull-make').textContent === 'Make a pull request…'`, 15000);
    await pictures('button');
    await page.eval(`document.getElementById('git-pull-make').focus()`);
    await page.enter();
    await saysIn('that it is pushed first', '.pm-push', '“claude/build-the-pier” is not on GitHub yet. It is pushed to acme/harbor first');
    await saysIn('the commits', '.gl-fold', '2 commits go along');
    const words = await page.eval(`[document.querySelector('.pm-title').value, document.querySelector('.pm-text').value, document.activeElement.className].join('|')`);
    if (words !== 'Build the pier|- Drive the posts in\n- Put up a rail\n\n## How was it tried|gl-text pm-title') throw new Error(`the dialog has: ${words}`);
    await saysIn('that it is not behind', '.gl-dialog .bb-text', 'Has all of origin/main'); // branch-behind.js
    await pictures('dialog');
    await picture();
    if (there('claude/build-the-pier') || fs.existsSync(gh('posted'))) throw new Error('something was published before the button');

    // What was written is there again after Escape, and after a reload.
    const written = `Ships can tie up here. ${'And stay the night. '.repeat(14)}`;
    const openAgain = async () => {
      await page.waitFor('the button again', shown('#git-pull-make'), 15000);
      await page.eval(`document.getElementById('git-pull-make').focus()`);
      await page.enter();
      await saysIn('the push again', '.pm-push', 'pushed to acme/harbor first');
      if (await page.eval(`document.querySelector('.pm-text').value`) !== written) throw new Error('what was written is gone');
      if (await page.eval(`document.querySelector('.pm-title').value`) !== 'Build the pier') throw new Error('the title that nobody changed is another one');
    };
    await page.fill('.pm-text', written, 'the text');
    await page.escape();
    await hasGone();
    await openAgain();
    await page.eval('window.beforeReload = true');
    await page.send('Page.reload');
    await page.waitFor('the new page', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && !window.beforeReload', 15000);
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await page.eval(`selectProject(${JSON.stringify(project)}, { tab: 'git' }); 1`);
    await openAgain();

    // A session gives origin another address while the dialog is open.
    gitIn(run, run.pier, 'remote', 'set-url', 'origin', OTHER);
    await press('Push and make the pull request');
    await saysIn('that origin is another one', '.gl-problem', '“origin” is other/harbor now, and not acme/harbor any more. Nothing was pushed or made.');
    await saysIn('the other one', '.pm-push', 'pushed to other/harbor first');
    await pictures('moved');
    gitIn(run, run.pier, 'remote', 'set-url', 'origin', ADDRESS);
    await press('Push and make the pull request');
    await saysIn('the first one again', '.pm-push', 'pushed to acme/harbor first');
    if (there('claude/build-the-pier') || there('claude/build-the-pier', run.other) || fs.existsSync(gh('posted'))) throw new Error('something was published that was not shown');

    fs.writeFileSync(gh('refuse'), '');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 700, deviceScaleFactor: 1, mobile: false }); // the dialog is higher than that
    await press('Push and make the pull request');
    await saysIn('what was done and what not', '.gl-problem', '“claude/build-the-pier” was pushed, but no pull request was made. GitHub said:');
    await saysIn('what gh printed', '.gl-output', 'Validation Failed');
    const seen = await page.eval(`(() => { const at = document.querySelector('.gl-output').getBoundingClientRect(); return document.elementFromPoint(at.left + 20, at.bottom - 6)?.className; })()`);
    await page.screenshot(path.join(out, 'pull-make-refused-low.png'));
    await page.send('Emulation.clearDeviceMetricsOverride');
    if (seen !== 'gl-output') throw new Error(`what gh printed is behind something: ${seen}`);
    if (there('claude/build-the-pier') !== gitIn(run, run.pier, 'rev-parse', 'HEAD')) throw new Error('the branch is not at origin');
    await pictures('refused');
    fs.unlinkSync(gh('refuse'));
    await page.eval(`(() => { const box = document.querySelector('.pm-draft input'); box.focus(); box.click(); })()`);
    await press('Make the draft');
    await saysIn('that it is made', '.gl-status', 'Pull request #77 is made.');
    const { title, draft, base, head } = JSON.parse(fs.readFileSync(gh('posted'), 'utf8'));
    if (`${title}|${draft}|${base}|${head}` !== 'Build the pier|true|main|claude/build-the-pier') throw new Error(`gh got: ${title}, ${draft}, ${base}, ${head}`);
    await pictures('made');
    await page.escape();
    await hasGone();
    await rowSays(pier, 77);
    await saysIn('it in the Git tab', '#git-pull-make', 'Open pull request #77');
  });

  await check('out of the menu of a session one that is there already is found, and nothing is pushed', async () => {
    await page.click('.sidebar-tab[data-tab="sessions"]', 'the Sessions tab');
    fs.writeFileSync(gh('list'), JSON.stringify([{ number: 78, url: 'https://github.com/acme/harbor/pull/78', into: 'main', head: 'claude/lay-the-buoy' }]));
    const isIn = `[...document.querySelectorAll('.ctx-submenu .ctx-label')].some((el) => el.textContent === 'Make a pull request…')`;
    // What main says is there the next time, when the menu was opened too fast for it.
    await waitFor('the entry in the menu', async () => {
      await page.click(`${row(buoy)} .session-more-btn`, 'the menu of the row');
      await sleep(400);
      await page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'More')?._openSub()`);
      if (await page.eval(isIn)) return true;
      await page.escape();
      await page.escape();
      return false;
    }, 15000);
    await picture();
    await choose(page, 'Make a pull request…');
    await saysIn('the one that is there', '.gl-status', '“claude/lay-the-buoy” has an open pull request already, into “main”.');
    if (there('claude/lay-the-buoy')) throw new Error('the branch was pushed');
    await page.escape();
    await hasGone();
    await rowSays(buoy, 78);
    // The one with a pull request has no such entry.
    await page.click(`${row(pier)} .session-more-btn`, 'the menu of the row');
    await sleep(1000);
    await page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'More')._openSub()`);
    if (await page.eval(isIn)) throw new Error('a session with a pull request can make one more');
    await page.escape();
    await page.escape();
  });

  await check('what a failed check said is shown as text, and goes to an empty prompt with the message', async () => {
    await page.eval('window.api.mergeSetting("global", { pullChecks: true })');
    await page.click(`${row(pier)} .session-summary`, 'the row');
    await says(page, pier.id, 'stand-in ready');
    await hasKeyboard(page, pier.id);
    await page.typeLine('box');
    await page.waitFor('the failed check in the header', `document.querySelector('#header-pull .pull-sign')?.dataset.kind === 'failed'`, 20000);
    const openLog = async () => {
      await page.eval('document.getElementById("header-pull").focus()');
      await page.enter();
      await page.waitFor('the menu', '!!document.querySelector(".ctx-menu")');
      await choose(page, 'Show the log');
      await saysIn('the log', '.pl-text', 'not ok 400 - the gate <b>opens</b>');
    };
    await openLog();
    if (await page.eval(`!!document.querySelector('.pl-text *') || /\\x1b|2026-12/.test(document.querySelector('.pl-text').textContent)`)) throw new Error('the log is not plain text');
    await pictures('log');
    await picture();
    await press('Ask the session to repair it');
    await hasGone();
    const box = `(window.PromptScreen.promptBox(handoffScreenRead(${JSON.stringify(pier.id)})) || '').replace(/\\s/g, '')`;
    await page.waitFor('the message at the prompt', `${box}.includes('failedonpullrequest#77') && ${box}.includes('noinstruction')`, 20000);
    await sleep(700);
    if (await page.eval(`${screenOf(pier.id)}.includes('heard: The check')`)) throw new Error('it was sent');
    await page.screenshot(path.join(out, 'pull-make-asked.png'));
    // The prompt is not empty now: nothing is typed over it.
    const before = await page.eval(box);
    await openLog();
    await press('Ask the session to repair it');
    await saysIn('why not', '.copy-note', 'Nothing was typed. There is text at the prompt already.');
    if (await page.eval(box) !== before) throw new Error('the prompt was changed');
    await page.eval('window.api.mergeSetting("global", { pullChecks: false })');
  });

  await check('Escape while a push is under way stops it, and closing the app too: nothing is published after it', async () => {
    const mark = path.join(run.home, 'hook runs');
    const hooks = path.join(run.harbor, '.git', 'hooks');
    fs.mkdirSync(hooks, { recursive: true });
    fs.writeFileSync(path.join(hooks, 'pre-push'), `#!/bin/sh\ntouch '${mark}'\nsleep 8\ntouch '${mark} to its end'\n`, { mode: 0o755 });
    fs.writeFileSync(gh('list'), '[]');
    await page.eval(`window.api.mergeSetting('global', { askBeforeQuit: false })`);
    await page.eval(`window.PullMake.open({ place: { session: ${JSON.stringify(buoy.id)} }, sessions: [] }); 1`);
    await press('Push and make the pull request');
    await waitFor('the hook', () => fs.existsSync(mark), 15000);
    await page.escape();
    await page.waitFor('how far it was', `document.body.textContent.includes('Nothing was pushed, and no pull request was made. It was stopped.')`, 15000);
    await picture();
    // A message that has just opened takes no key as its answer (dialogs.js).
    await waitFor('the message to be answered', async () => {
      await page.enter();
      return page.eval(`!document.querySelector('.app-dialog-overlay')`);
    }, 8000);
    fs.unlinkSync(mark);
    await page.eval(`window.PullMake.open({ place: { session: ${JSON.stringify(buoy.id)} }, sessions: [] }); 1`);
    await press('Push and make the pull request');
    await waitFor('the hook again', () => fs.existsSync(mark), 15000);
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 20000);
    await sleep(9000);
    if (there('claude/lay-the-buoy')) throw new Error(`the branch was pushed after the app had ended${fs.existsSync(`${mark} to its end`) ? ', and the hook ran to its end' : ''}`);
  });
}

module.exports = { projects: { harbor: 'harbor', origin: 'acme-harbor.git', other: 'other-harbor.git', pier: 'pier', buoy: 'buoy' }, fill, runChecks, totalMs: 150000 };
