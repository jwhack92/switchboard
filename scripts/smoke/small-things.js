'use strict';

// Small things that only the whole app can show to work: the wiring from main to
// the page is most of each. Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { row, shown, programOf, hasKeyboard, toggleFilter, openOlder } = require('./checks');
const { waitFor } = require('./app');
const { makeTranscript } = require('./transcripts');
const { encodeProjectPath } = require('../../encode-project-path');

/** A PNG of one color. */
function png(width, height, color) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(width).fill(Buffer.from(color)))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(line)))), chunk('IEND', Buffer.alloc(0))]);
}

const SCRIPTED = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', title: 'Count the crates by script' };

function smallThings({ run, out, SESSIONS, tab, open, sleep, page: now, git }) {
  // With what is behind "More".
  const menuLabels = '([...document.querySelectorAll(".ctx-menu .ctx-item")].find((el) => el.querySelector(".ctx-label").textContent === "More")?._openSub(), document.querySelector(".ctx-menu") && [...document.querySelectorAll(".ctx-menu .ctx-label")].map((el) => el.textContent).join())';

  return [
    ['a scripted run is listed only with its filter', async (picture) => {
      const page = now();
      await tab('sessions');
      if (await page.eval('scriptedRuns.count')) throw new Error('there is such a run already');
      const text = makeTranscript({ sessionId: SCRIPTED.id, cwd: run.harbor, title: SCRIPTED.title, startMs: Date.now() - 60000 });
      fs.writeFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${SCRIPTED.id}.jsonl`),
        text.replaceAll('"isSidechain":false', '"isSidechain":false,"entrypoint":"sdk-cli"'));
      await page.waitFor('it to be counted', 'scriptedRuns.count === 1', 15000);
      if (await page.eval(`!!document.querySelector(${JSON.stringify(row(SCRIPTED))})`)) throw new Error('it is listed');
      await toggleFilter(page, 'Scripted runs');
      await openOlder(page);
      await page.waitFor('it in the list', shown(row(SCRIPTED)));
      await picture();
      await toggleFilter(page, 'Scripted runs');
      await page.waitFor('it to leave the list', `!document.querySelector(${JSON.stringify(row(SCRIPTED))})`);
    }],

    ['an archived session that is opened leaves the archive', async () => {
      const page = now();
      const { id } = SESSIONS.read;
      await page.eval(`window.api.archiveSession(${JSON.stringify(id)}, 1).then(() => loadProjects())`);
      await page.waitFor('it to leave the list', `!document.querySelector(${JSON.stringify(row(SESSIONS.read))})`);
      await toggleFilter(page, 'Archived');
      await page.waitFor('it among the archived', `(${shown(row(SESSIONS.read))}) && sessionMap.get(${JSON.stringify(id)}).archived === 1`);
      await open(SESSIONS.read);
      await toggleFilter(page, 'Archived');
      await page.waitFor('it in the list without the archive', `!showArchived && (${shown(row(SESSIONS.read))}) && !sessionMap.get(${JSON.stringify(id)}).archived`);
      await page.eval(`window.api.stopSession(${JSON.stringify(id)}, { wait: true })`);
      // Its row goes to the older ones a moment later, and moves the folders the next check clicks on.
      await page.waitFor('its row among the older ones', `(() => {
        const row = document.querySelector(${JSON.stringify(row(SESSIONS.read))}), older = document.querySelector('.older-fold-head');
        return !!row && !!older && !!(older.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING);
      })()`);
    }],

    ['the menu of a folder leads to its repository, without the token of the remote', async (picture) => {
      const page = now();
      git('init', '-q');
      git('remote', 'add', 'origin', 'https://smoke:ghp_invented@github.com/example/harbor.git');
      // The session of the step before has just ended: its row goes to its folder below, and the others slide.
      await page.waitFor('the list to stand still', `!activePtyIds.has(${JSON.stringify(SESSIONS.read.id)}) && !document.querySelector(${JSON.stringify(row(SESSIONS.read))})?.closest('.project-group')
        && !document.getAnimations().some((a) => a.effect.target?.closest('#sidebar-content'))`);
      const FOLDER = `[...document.querySelectorAll('.project-header')].find((h) => h.title === ${JSON.stringify(run.dashed)})`;
      const placeOf = () => page.eval(`(() => {
        const box = ${FOLDER}.querySelector('.project-name').getBoundingClientRect();
        return { x: box.left + 5, y: box.top + box.height / 2 };
      })()`);
      await page.eval(`${FOLDER}.scrollIntoView({ block: 'center' })`);
      // The list still slides after the check before this one: a click where the header was
      // opened the menu of another row, and the address was waited for in vain.
      let header = null;
      const since = Date.now();
      for (let same = 0; same < 5;) {
        if (Date.now() - since > 8000) throw new Error('the list of sessions does not come to rest');
        const now = await placeOf();
        same = header && now.x === header.x && now.y === header.y ? same + 1 : 0;
        header = now;
        await sleep(50);
      }
      if (!await page.eval(`${FOLDER}.contains(document.elementFromPoint(${header.x}, ${header.y}))`)) throw new Error('something covers the header of the folder');
      const press = async () => { for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...header, button: 'right', clickCount: 1 }); };
      await press();
      await page.waitFor('its menu', '!!document.querySelector(".ctx-menu")');
      if (!(await page.eval(menuLabels)).includes('repository')) { // git took longer than the menu waits: it is there the next time
        await page.escape();
        await press();
        await page.waitFor('the address', `repoLinks.get(${JSON.stringify(run.dashed)})`);
        await page.escape();
        await press();
      }
      await page.waitFor('its menu with the repository', `/Search in this folder,Open folder,More,Archive all sessions….*,Folder settings…,Open repository in the browser,Copy path$/.test(${menuLabels} || '')`);
      const url = await page.eval(`window.api.getRepoWebUrl(${JSON.stringify(run.dashed)})`);
      if (url !== 'https://github.com/example/harbor') throw new Error(`the address: ${url}`);
      await picture();
      await page.escape();
      await page.waitFor('it to close', '!document.querySelector(".ctx-menu")');
    }],

    ['a changed picture is shown before and after, in the changes and in the history', async (picture) => {
      const page = now();
      const at = (name) => path.join(run.dashed, name);
      fs.writeFileSync(at('lamp.png'), png(320, 200, [200, 60, 60]));
      fs.writeFileSync(at('sign.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">\n<circle cx="40" cy="40" r="30" fill="red"/>\n</svg>\n');
      git('add', '.');
      git('commit', '-q', '-m', 'Hang the lamp');
      fs.writeFileSync(at('lamp.png'), png(480, 200, [60, 160, 90]));
      fs.writeFileSync(at('sign.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80" onload="window.top.smokeRan = true">\n<circle cx="40" cy="40" r="30" fill="green"/>\n</svg>\n');
      const made = await page.eval(`window.api.createProject({ name: 'Smoke pictures', folders: [{ path: ${JSON.stringify(run.dashed)}, mode: 'in-place' }] })`);
      if (made.error) throw new Error(made.error);
      const scope = await page.eval('localStorage.getItem("gitDiffScope")');
      await page.eval('localStorage.setItem("gitDiffScope", "one"); 1');
      try {
        await page.eval('loadProjects()');
        await tab('projects');
        await page.eval(`selectProject(${JSON.stringify(made.id || made.project?.id)}, { tab: 'git' }); 1`);
        const sizes = `[...document.querySelectorAll('.git-picture')].map((el) => el.querySelector('b').textContent + ' ' + el.querySelector('span').textContent.split(',')[0]).join()`;
        await page.click('.git-file-row[title="lamp.png"]', 'the picture');
        await page.waitFor('both with their sizes', `(${sizes}) === 'Before 320 × 200 px,After 480 × 200 px'`);
        const tops = await page.eval('[...document.querySelectorAll(".git-picture")].map((el) => el.getBoundingClientRect().top)');
        if (tops[0] !== tops[1]) throw new Error('they are not side by side');
        if (await page.eval('document.querySelector(".gd-files").textContent.includes("no text to compare")')) throw new Error('it says there is nothing to compare');
        await picture();
        await page.click('.git-file-row[title="sign.svg"]', 'the drawing');
        await page.waitFor('both and the text', `(${sizes}) === 'Before 120 × 80 px,After 160 × 80 px' && document.querySelectorAll('.gd-row.add').length === 2`);
        if (await page.eval('window.smokeRan === true')) throw new Error('the drawing ran a script');
        for (const [name, scale] of [['100', 1], ['200', 2]]) {
          await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: scale, mobile: false });
          await sleep(400);
          await page.eval('document.querySelector(".git-pictures").scrollIntoView({ block: "center" })');
          await page.screenshot(path.join(out, `small-picture-800-at-${name}.png`));
        }
        await page.send('Emulation.clearDeviceMetricsOverride');
        await page.eval(`setProjectGitView(selectedProject(), 'history'); renderOverview()`);
        await page.click('.gg-uncommitted, .gg-row', 'the open changes in the history');
        const inHistory = `[...document.querySelectorAll('.gg-diff .git-picture b')].map((el) => el.textContent).join()`;
        await page.waitFor('both in the history', `(${inHistory}) === 'Before,After'`);
        await page.screenshot(path.join(out, 'small-picture-history.png'));
      } finally {
        await page.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
        await page.eval(`localStorage.setItem('gitDiffScope', ${JSON.stringify(scope || 'one')}); window.api.deleteProject(${JSON.stringify(made.id || made.project?.id)}).then(() => loadProjects())`);
        await tab('sessions');
      }
    }],

    ['a key starts a session next to the one in view, without a worktree where there is no repository', async (picture) => {
      const page = now();
      const from = SESSIONS.read;
      await open(from);
      const worktree = (on) => page.eval(`window.api.mergeSetting('global', { worktree: ${on} })`);
      await worktree(true);
      try {
        await page.key('M', { code: 'KeyM', keyCode: 77, modifiers: 10 });
        const id = await page.waitFor('the new session', `activeSessionId !== ${JSON.stringify(from.id)} && activeSessionId`);
        const program = await programOf(run, id);
        if (!program.args.includes('--session-id') || program.args.includes('--worktree')) throw new Error(`started with ${program.args.join(' ')}`);
        if (fs.realpathSync.native(program.cwd) !== fs.realpathSync.native(run.lighthouse)) throw new Error(`started in ${program.cwd}`);
        await hasKeyboard(page, id);
        await page.waitFor('the line about the worktree', `document.querySelector('#status-bar-note').textContent.includes('not a git repository: lighthouse')`);
        await picture();
        await page.eval(`window.api.stopSession(${JSON.stringify(id)})`);
      } finally { await worktree(false); }
    }],

    ['a question is one line in the log, without its words', async () => {
      const page = now();
      await page.eval('void confirmDialog("Throw away the invented crate?", { confirm: "Throw away", danger: true })');
      await page.waitFor('the question', '!!document.querySelector(".app-dialog-message")');
      await sleep(400);
      await page.escape();
      const log = () => fs.readFileSync(path.join(out, 'app.log'), 'utf8');
      await waitFor('its line', () => /\[shown\] question before something is stopped or lost, window \d+/.test(log()));
      if (log().includes('invented crate')) throw new Error('its words are in the log');
    }],
  ];
}

module.exports = { smallThings };
