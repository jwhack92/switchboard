'use strict';

// Cloud sessions (public/cloud-sessions.js) in the real app: one started from the menu
// beside the +, one added by its link, attached to, refused, opened, taken over, removed.
// Called by more.js, in its app. The stand-in answers as the documentation has it.

const fs = require('fs');
const path = require('path');
const { choose, hasKeyboard } = require('./checks');
const { sleep } = require('./app');
const { programs } = require('./run-folder');
const { encodeProjectPath } = require('../../encode-project-path');

const ID = 'session_01SmokeHarbor';
const REFUSED = 'session_01SmokeRefused';
const LINKED = 'session_01SmokeLinked';
const names = '[...document.querySelectorAll(".cs-name")].map((el) => el.textContent).join("|")';
const activeScreen = `(() => { const entry = window._openSessions.get(activeSessionId); const buffer = entry?.terminal.buffer.active;
  return Array.from({ length: buffer ? buffer.length : 0 }, (_, i) => buffer.getLine(i).translateToString(true)).join('\\n'); })()`;

async function checkCloudSessions({ page, run, out, waitFor, picture, opened, log }) {
  const press = async (scope, label, name = '') => {
    const found = `[...document.querySelectorAll('${scope} button')].find((el) => el.textContent.startsWith(${JSON.stringify(label)}) && (el.getAttribute('aria-label') || '').includes(${JSON.stringify(name)}))`;
    await page.waitFor(`the button "${label}"`, `!!(${found})`);
    await page.eval(`(${found}).dataset.smoke = 'press'`);
    await page.click(`${scope} [data-smoke="press"]`, label);
    await page.eval('document.querySelector(\'[data-smoke="press"]\')?.removeAttribute("data-smoke")');
  };
  const says = (text) => page.waitFor(`"${text}" in the terminal`, `${activeScreen}.includes(${JSON.stringify(text)})`, 15000);
  const startOf = (...args) => waitFor(`claude ${args[0]} to be started`, () => programs(run).find((p) => JSON.stringify(p.args) === JSON.stringify(args)));
  const folder = (dir) => page.eval(`(() => { const el = document.querySelector('#cs-folder'); el.value = ${JSON.stringify(dir)}; el.dispatchEvent(new Event('change')); return el.value; })()`)
    .then((value) => { if (value !== dir) throw new Error(`the folder is not offered: ${dir}`); });
  const openPage = async () => {
    await page.click('#view-menu-btn', 'the View menu');
    await choose(page, 'Cloud sessions');
    await page.waitFor('the page', '!!document.querySelector(".cs-view") && !document.querySelector(".cs-note").textContent.startsWith("Reading")');
  };
  const pageGone = () => page.waitFor('the page to be closed', '!document.querySelector(".cs-view")');

  // A new one: the dialog says what is missing, Ctrl+Enter starts, and the address it prints is kept.
  await page.click('#new-menu-btn', 'the menu beside the +');
  await choose(page, 'New cloud session');
  await page.waitFor('the field to have the keyboard', 'document.activeElement?.id === "cs-text"');
  await page.key('Enter', { keyCode: 13, modifiers: 2 });
  await page.waitFor('what is missing', 'document.querySelector(".cs-dialog .add-project-error").textContent === "Write what the cloud session is to do."');
  await page.send('Input.insertText', { text: 'Mend the net\nand say "done"' });
  await folder(run.harbor);
  await page.screenshot(path.join(out, 'cloud-new.png'));
  await page.key('Enter', { keyCode: 13, modifiers: 2 });
  const first = await startOf('--cloud', 'Mend the net\nand say "done"');
  if (fs.realpathSync(first.cwd) !== fs.realpathSync(run.harbor)) throw new Error(`it was started in ${first.cwd}`);
  await says('Created cloud session: Mend the net');
  await says('this terminal has ended (code 0)');
  if (await page.eval('document.querySelector("#terminal-header-name").textContent') !== 'Cloud: Mend the net') throw new Error('the terminal has another name');
  const ended = await page.eval('activeSessionId');
  const made = `session_smoke${first.pid}`;

  await openPage();
  await page.waitFor('the new one in the list', `${names} === 'Mend the net'`);
  // A click on its row shows what it printed, and starts no second one.
  await page.eval(`openSession(sessionMap.get(${JSON.stringify(ended)}))`);
  await sleep(300);
  if (programs(run).filter((p) => p.args[0] === '--cloud').length !== 1) throw new Error('a second cloud session was started');

  // One by its link. What is no link is refused.
  await press('.cs-view', 'Add by link');
  await page.waitFor('the field for the link', 'document.activeElement?.id === "cs-link"');
  await page.send('Input.insertText', { text: 'https://claude.ai.example/code/session_01SmokeHarbor' });
  await page.enter();
  await page.waitFor('the refusal', 'document.querySelector(".cs-dialog .add-project-error").textContent.startsWith("This is not the link")');
  await page.fill('#cs-link', `https://claude.ai/code/${ID}?from=x`, 'the link');
  await page.fill('#cs-name', '<b>Harbor</b> light', 'the name');
  await page.enter();
  await page.waitFor('it in the list', `!document.querySelector('.cs-dialog') && ${names} === '<b>Harbor</b> light|Mend the net'`);
  await page.eval(`window.api.addCloudSession(${JSON.stringify(REFUSED)}, 'Refused one', ${JSON.stringify(run.harbor)})`);
  await page.waitFor('all three', `document.querySelectorAll('.cs-item').length === 3`);
  await picture();
  await press('.cs-view', 'Open in the browser', 'Harbor');
  await waitFor('the browser to be asked for it', () => opened().at(-1) === `https://claude.ai/code/${ID}`);
  await page.waitFor('when it was looked at', `[...document.querySelectorAll('.cs-item')].find((el) => el.dataset.id === '${ID}').querySelector('.cs-seen').textContent.includes('Last looked at here')`);
  await press('.cs-view', 'All of them');
  await waitFor('the page of all', () => opened().at(-1) === 'https://claude.ai/code');

  for (const [percent, deviceScaleFactor] of [[100, 1], [200, 2]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor, mobile: false });
    await sleep(300);
    const cut = await page.eval('[...document.querySelectorAll(".cs-view *")].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1); }).map((el) => el.className)');
    await page.screenshot(path.join(out, `cloud-800-at-${percent}.png`));
    if (cut.length) throw new Error(`parts stand out of a window 800 wide: ${cut}`);
  }
  await page.send('Emulation.clearDeviceMetricsOverride');

  // Attached to: without a folder it asks for one, and a second time the same terminal is shown.
  await press('.cs-view', 'Attach', 'Harbor');
  await page.waitFor('the question for the folder', '!!document.querySelector(".cs-dialog #cs-folder")');
  await folder(run.harbor);
  await press('.cs-dialog', 'Attach');
  await pageGone();
  await startOf('--cloud', ID);
  await says('attached to the cloud session');
  const attached = await page.eval('activeSessionId');
  await hasKeyboard(page, attached);
  await openPage();
  await press('.cs-view', 'Attach', 'Harbor');
  await pageGone();
  await sleep(300);
  if (programs(run).filter((p) => p.args[1] === ID).length !== 1 || await page.eval('activeSessionId') !== attached) throw new Error('it was attached a second time');

  // Where the account has no attaching, the reason stays on screen.
  await openPage();
  await press('.cs-view', 'Attach', 'Refused');
  await says('not enabled for your account');
  await says('this terminal has ended (code 1)');
  const refused = await page.eval('activeSessionId');

  // Taken over: a session like any other, under the id the program gave it.
  await openPage();
  await press('.cs-view', 'Take it over here', 'Harbor');
  await page.waitFor('the dialog with its folder', `document.querySelector('.cs-dialog #cs-folder')?.value === ${JSON.stringify(run.harbor)}`);
  await page.screenshot(path.join(out, 'cloud-take-over.png'));
  await press('.cs-dialog', 'Take over');
  await pageGone();
  const taken = await startOf('--teleport', ID);
  await page.waitFor('its terminal under its own id', `activeSessionId === ${JSON.stringify(taken.sessionId)}`, 15000);
  await page.waitFor('it as one session of the list', `sessionMap.get(${JSON.stringify(taken.sessionId)})?.messageCount > 0 && !pendingSessions.has(${JSON.stringify(taken.sessionId)})`, 15000);
  await hasKeyboard(page, taken.sessionId);

  // One that a tool of Claude Code started is found in the transcript.
  const transcript = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${taken.sessionId}.jsonl`);
  fs.appendFileSync(transcript, JSON.stringify({ type: 'user', sessionId: taken.sessionId, cwd: run.harbor, timestamp: new Date().toISOString(), message: { role: 'user', content: 'x' }, toolUseResult: { status: 'remote_launched', sessionUrl: `https://claude.ai/code/${LINKED}` } }) + '\n');
  await page.waitFor('it to be known', `window.api.cloudSessions().then((list) => list.some((one) => one.id === '${LINKED}' && one.from === 'linked' && one.name === 'from the cloud'))`, 15000);
  await page.eval(`window.api.removeCloudSession('${LINKED}')`);

  // Removed, and back.
  await openPage();
  if (await page.eval('document.querySelectorAll(".cs-item").length') !== 3) throw new Error('one that was removed is in the list');
  await press('.cs-view', 'Remove from this list', 'Mend');
  await page.waitFor('it to be gone', `!${names}.includes('Mend')`);
  await press('.cs-note', 'Undo');
  await page.waitFor('it to be back', `${names}.includes('Mend')`);
  for (const name of ['Mend', 'Refused', 'Harbor']) {
    await press('.cs-view', 'Remove from this list', name);
    await page.waitFor('it to be gone', `!${names}.includes(${JSON.stringify(name)})`);
  }
  await page.escape();
  await pageGone();
  for (const id of [attached, taken.sessionId]) await page.eval(`window.api.stopSession(${JSON.stringify(id)})`);
  await page.waitFor('both to end', `![${JSON.stringify(attached)}, ${JSON.stringify(taken.sessionId)}].some((id) => activePtyIds.has(id))`, 15000);
  for (const id of [ended, refused]) {
    await page.eval(`document.querySelector('.session-item[data-session-id="${id}"] .session-dismiss-btn').click()`);
    await page.waitFor('its row to go', `!document.querySelector('.session-item[data-session-id="${id}"]')`);
  }
  const text = fs.readFileSync(log, 'utf8');
  for (const word of [ID, REFUSED, LINKED, made, 'Mend the net']) if (text.includes(word)) throw new Error(`the log has "${word}"`);
}

module.exports = { checkCloudSessions };
