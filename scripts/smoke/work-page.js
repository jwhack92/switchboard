'use strict';

// Part of the second set (more.js): "Work of this session" (public/work-page.js), from
// the header and from the menu of a row, while the session goes on, and for one whose
// folder is gone.

const fs = require('fs');
const path = require('path');
const { sleep } = require('./app');
const { row, shown, rowMenu, choose, hasKeyboard } = require('./checks');
const { appendTurn } = require('./transcripts');
const { encodeProjectPath } = require('../../encode-project-path');

const IGNORED = 'keys-of-the-pier.secret';
const LONG = 'a-very-long-name-of-a-file-about-all-the-lamps-of-the-pier-and-who-lights-them.txt';

async function checkWorkPage({ run, out, page, picture, open, tab, SESSIONS, git }) {
  const { main, gone } = SESSIONS;
  const transcript = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${main.id}.jsonl`);
  const write = (entry) => fs.appendFileSync(transcript, JSON.stringify({ isSidechain: false, sessionId: main.id, cwd: run.harbor, timestamp: new Date().toISOString(), ...entry }) + '\n');
  const result = (id, content) => write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const commit = (name, subject) => {
    fs.writeFileSync(path.join(run.harbor, name), 'one\ntwo\n');
    git('add', '--', name);
    git('commit', '-q', '-m', subject, '--', name);
    result(`toolu_${name}`, `[main ${git('rev-parse', '--short', 'HEAD')}] ${subject}\n 1 file changed`);
  };
  const text = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '')`;
  /** At 800 pixels, once at 100 and once at 200 percent: nothing stands out. */
  const narrow = async () => {
    try {
      for (const [percent, deviceScaleFactor] of [[100, 1], [200, 2]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor, mobile: false });
        await sleep(300);
        await page.screenshot(path.join(out, `work-800-at-${percent}.png`));
        const cut = await page.eval(`(() => {
          const panel = document.querySelector('.gg-panel').getBoundingClientRect();
          return [...document.querySelectorAll('.wp-view *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > panel.right || b.left < panel.left); }).map((el) => el.className).join()
            || [...document.querySelectorAll('.wp-left, .wp-right')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className).join();
        })()`);
        if (cut) throw new Error(`these stand out in a window 800 wide: ${cut}`);
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  };

  const before = git('rev-parse', 'HEAD');
  const exclude = path.join(run.harbor, '.git', 'info', 'exclude');
  const rules = fs.existsSync(exclude) ? fs.readFileSync(exclude) : null;
  let project = null;
  await open(main);
  // Earlier checks may have left changes of this session: the newest file stands first.
  try {
    appendTurn(run.home, run, main, [path.join(run.harbor, LONG), path.join(run.harbor, IGNORED)], 'toolu_work', 'done', 'The **pier** is <b>painted</b>.');
    fs.writeFileSync(path.join(run.harbor, LONG), 'lamp\nlamp\nlamp\n');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, '\n*.secret\n');
    fs.writeFileSync(path.join(run.harbor, IGNORED), 'lamp\n');
    commit('pier.txt', 'Paint the <b>pier</b>');
    write({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_todo', name: 'TodoWrite', input: { todos: [{ content: 'Sand it', status: 'completed' }, { content: 'Second coat', status: 'in_progress' }] } }] } });
    result('toolu_todo', 'ok');
    write({ type: 'pr-link', prNumber: 12, prUrl: 'https://github.com/harbor/pier/pull/12' });

    await page.click('#header-more-btn', 'More in the header');
    await choose(page, 'Work of this session');
    await page.waitFor('what is only here', `/^Only on this computer: \\d files? not committed, 1 commit not pushed/.test(${text('.wp-only')})`, 15000);
    await page.waitFor('the commit, the file, the task and the pull request', `${text('.wp-subject')} === 'Paint the <b>pier</b>' && ${text('button.wp-file')}.includes('+3 \u22120')
      && ${text('.wp-task')} === 'Second coat' && ${text('.wp-right')}.includes('#12') && ${text('.wp-said')}.includes('The pier is')`);
    if (await page.eval(`!!document.querySelector('.wp-view b')`)) throw new Error('the words of a commit became markup');
    if (!await page.eval(`${text('.wp-only')}.includes('1 file that git ignores') && ${text('.wp-left')}.includes(${JSON.stringify(IGNORED)})`)) throw new Error('the file that git ignores is not named');
    await picture();
    await narrow();

    // It goes on, and what has the keyboard keeps it.
    await page.eval(`document.querySelector('button.wp-file').focus()`);
    commit('rail.txt', 'Paint the rail');
    await page.waitFor('the second commit', `${text('.wp-only')}.includes('2 commits not pushed') && document.querySelectorAll('.wp-subject').length === 2`, 15000);
    if (!await page.eval(`document.activeElement.matches('button.wp-file')`)) throw new Error('the keyboard fell off its place');

    await page.eval('window.smokeCopy = copyText; copyText = async (text) => { window.smokeCopied = text; return true; }; 0');
    await page.click('.wp-copy', 'Copy as text');
    await page.waitFor('the text', `window.smokeCopied?.startsWith('## ') && window.smokeCopied.includes('Paint the rail') && window.smokeCopied.includes('- [ ] Second coat')`);
    await page.eval('copyText = window.smokeCopy; delete window.smokeCopied; 0');
    await page.escape();
    await hasKeyboard(page, main.id, 'after the page');

    // With a project a file leads to its diff there.
    const made = await page.eval(`window.api.createProject({ name: 'Smoke work', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    project = made.id || made.project?.id;
    await page.eval('loadProjects()');
    await rowMenu(page, main, 'Work of this session');
    await page.waitFor('its file', shown('button.wp-file'), 15000);
    await page.click('button.wp-file', 'the file');
    await page.waitFor('its diff', `!document.querySelector('.gg-panel') && [...document.querySelectorAll('.gd-file')].some((el) => el.offsetParent && el.textContent.includes(${JSON.stringify(LONG)}) && el.textContent.includes('lamp'))`, 15000);
  } finally {
    await page.eval('historyPanel?.close(); 1');
    if (project) await page.eval(`window.api.deleteProject(${JSON.stringify(project)}).then(() => loadProjects())`);
    git('reset', '-q', before);
    if (rules) fs.writeFileSync(exclude, rules); else fs.rmSync(exclude, { force: true });
    for (const name of [LONG, IGNORED, 'pier.txt', 'rail.txt']) fs.rmSync(path.join(run.harbor, name), { force: true });
    await tab('sessions');
  }

  await page.eval(`openSessionWork(${JSON.stringify(gone.id)}); 1`);
  await page.waitFor('words about the folder that is gone', `${text('.wp-where')}.includes('This folder is not there any more') && ${text('.wp-said')} !== ''`);
  await page.escape();
  await page.click(`${row(main)} .session-summary`, 'the session');
  await hasKeyboard(page, main.id, 'at the end');
}

module.exports = { checkWorkPage };
