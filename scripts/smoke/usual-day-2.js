'use strict';

// Short ways through the other half of a usual day, at the end of the set of
// attempts.js, in its app: only the turn of a session is stopped, a turn that the
// service ended says so, a session that failed is read before it starts again, a
// plan leads back to its session, and a worktree is removed from the list.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { waitFor, sleep } = require('./app');
const { row, shown, isAlive, programs, running, programOf, says, choose, hasKeyboard } = require('./checks');

const PLAN = 'calm-river-tide';

/** session: written before the app starts. The plan has the name that Claude Code gives the session. */
function fillUsualDay2(run, session) {
  for (const dir of ['plans', 'sessions']) fs.mkdirSync(path.join(run.home, '.claude', dir), { recursive: true });
  fs.writeFileSync(path.join(run.home, '.claude', 'plans', `${PLAN}.md`), '# Paint the pier\n\nFirst the left side.\n');
  const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${session.id}.jsonl`);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('"isSidechain":false,', `"isSidechain":false,"slug":"${PLAN}",`));
}

/** kept: { sessionId, cwd } of a session that runs in a worktree. open: the folder of a worktree with files that are not committed. */
async function checkUsualDay2({ page, run, check, picture, session, kept, open }) {
  const { id } = session;
  const send = (to, text) => page.eval(`window.api.sendInput(${JSON.stringify(to)}, ${JSON.stringify(text)})`);
  const pill = `(document.querySelector(${JSON.stringify(`${row(session)} .session-pill`)})?.textContent || '')`;
  const note = (text) => page.waitFor(`the line "${text}"`, `document.getElementById('status-bar-note')?.textContent.includes(${JSON.stringify(text)})`);
  const atPrompt = (one) => page.waitFor('its input box', `window.PromptScreen.promptBox(handoffScreenRead(${JSON.stringify(one)})) === ''`);

  await check('Stop on a working session can stop only its turn', async () => {
    await page.click(`${row(session)} .session-summary`, 'the row of the session');
    const { pid } = await programOf(run, id);
    await says(page, id, 'stand-in ready');
    await page.typeLine('work');
    await page.waitFor('it to work', `sessionSignals.get(${JSON.stringify(id)})?.busy`);
    await page.click('#terminal-stop-btn', 'Stop');
    await page.waitFor('the question', `document.querySelector('.app-dialog')?.textContent.includes('Only this turn')`);
    await picture();
    await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    await page.eval(`[...document.querySelectorAll('.app-dialog button')].find((el) => el.textContent === 'Only this turn').id = 'smoke-turn'`);
    await page.click('#smoke-turn', 'Only this turn');
    await note('Esc was sent to stop the turn');
    await hasKeyboard(page, id);
    if (!isAlive(pid)) throw new Error('the session was ended');
  });

  await check('a turn that the service ended says so in its row, until the session goes on', async () => {
    const file = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${id}.jsonl`);
    fs.appendFileSync(file, JSON.stringify({
      type: 'assistant', isApiErrorMessage: true, error: 'overloaded', sessionId: id, cwd: run.harbor, timestamp: new Date().toISOString(),
      message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 529 Overloaded' }] },
    }) + '\n');
    const status = path.join(run.home, '.claude', 'sessions', `${(await programOf(run, id)).pid}.json`);
    fs.writeFileSync(status, JSON.stringify({ ...JSON.parse(fs.readFileSync(status, 'utf8')), status: 'idle', statusUpdatedAt: Date.now() }));
    await page.waitFor('the mark in its row', `${pill} === 'turn failed'`, 15000);
    const title = await page.eval(`document.querySelector(${JSON.stringify(`${row(session)} .session-pill`)}).title`);
    if (!title.includes('API Error: 529 Overloaded')) throw new Error(`the mark says ${title}`);
    await picture();
    await send(id, '\x7f\rwork\r');
    await page.waitFor('the mark to go', `${pill} === ''`);
    await send(id, 'rest\r');
  });

  await check('a session that failed off screen is read with the first click, and starts with the second', async () => {
    const { pid } = await programOf(run, id);
    await page.click(`${row({ id: kept.sessionId })} .session-summary`, 'another session');
    await page.waitFor('it on screen', `sessionOnScreen() === ${JSON.stringify(kept.sessionId)}`);
    await send(id, 'fail\r');
    await waitFor('the program to end', () => !isAlive(pid));
    await page.waitFor('its row to say so', `${pill} === 'exited 3'`);
    const before = programs(run).length;
    await page.click(`${row(session)} .session-summary`, 'the row of the session');
    await says(page, id, 'the harbor is closed');
    await says(page, id, 'Click it in the list to start it again');
    if (programs(run).length !== before) throw new Error('it was started again at once');
    await picture();
    await page.click(`${row(session)} .session-summary`, 'the row of the session');
    await waitFor('it to run again', () => running(run).some((one) => one.sessionId === id && one.pid !== pid));
    await says(page, id, 'stand-in ready');
  });

  await check('a plan that was changed goes back to its session with one button', async () => {
    await page.typeLine('box');
    await atPrompt(id);
    await page.click('.sidebar-tab[data-tab="memory"]', 'the tab Notes');
    await page.click('#memory-content .plan-item', 'the plan');
    await page.waitFor('its text', `document.querySelector('#plan-viewer .cm-content')?.textContent.includes('First the left side.')`, 15000);
    await page.waitFor('the button', shown('.plan-session-btn'));
    await page.click('#plan-viewer .cm-content', 'the text');
    await page.key('End', { keyCode: 35, modifiers: 2 });
    await page.send('Input.insertText', { text: 'Then the right one.' });
    await picture();
    await page.click('.plan-session-btn', 'Back to its session');
    await says(page, id, 'I changed the plan in');
    if (!fs.readFileSync(path.join(run.home, '.claude', 'plans', `${PLAN}.md`), 'utf8').includes('Then the right one.')) throw new Error('it was not saved');
    if ((await page.eval(`window.PromptScreen.promptBox(handoffScreenRead(${JSON.stringify(id)}))`) || '') === '') throw new Error('the message was sent, or is not at the prompt');
  });

  await check('a worktree stands under its repository, and is removed from its menu with the session that rests in it', async () => {
    const headOf = (folder) => page.waitFor(`the worktree ${path.basename(folder)} in the list`, `(() => {
      document.querySelector('.older-fold-head.collapsed')?.click();
      const head = [...document.querySelectorAll('.worktree-header')].find((el) => el.querySelector('.worktree-name').textContent === ${JSON.stringify(path.basename(folder))});
      return head && '[id="' + head.id + '"]';
    })()`);
    const remove = async (folder) => {
      await page.click(`${await headOf(folder)} .project-more-btn`, 'the menu of the worktree');
      await choose(page, 'Remove worktree…');
    };
    await remove(open);
    await page.waitFor('why it stays', `document.querySelector('.app-dialog')?.textContent.includes('not committed')`);
    await sleep(700);
    await page.enter();
    await page.waitFor('the box to go', `!document.querySelector('.app-dialog')`);
    if (!fs.existsSync(open)) throw new Error('files that are not committed are gone');

    await page.click(`${row({ id: kept.sessionId })} .session-summary`, 'the session in it');
    await hasKeyboard(page, kept.sessionId);
    await page.typeLine('box');
    await atPrompt(kept.sessionId);
    await remove(kept.cwd);
    await page.waitFor('the question', `document.querySelector('.app-dialog')?.textContent.includes('is stopped first')`, 15000);
    await picture();
    await sleep(700);
    await page.sayYes();
    await note('Removed the worktree');
    if (fs.existsSync(kept.cwd)) throw new Error('its folder is still there');
    if (isAlive(kept.pid)) throw new Error('its session still runs');
  });
}

module.exports = { fillUsualDay2, checkUsualDay2 };
