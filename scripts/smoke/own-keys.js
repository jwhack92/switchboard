'use strict';

// The keys the user sets (run.js, with two windows): the table in the settings, both
// windows at once, a terminal, the menus and Help. And the commands of a session
// and the log (more.js).

const fs = require('fs');
const path = require('path');
const { shown, screenOf, hasKeyboard } = require('./checks');

async function checkOwnKeys({ pages, session, picture }) {
  const [page, second] = pages;
  const ROW = (id) => `#ks-row-${id}`;
  const CTRL_SHIFT = 10;
  const letter = (where, one, modifiers = CTRL_SHIFT) => where.key(one, { code: `Key${one}`, keyCode: one.charCodeAt(0), modifiers });
  const says = (what, id, text) => page.waitFor(what, `document.querySelector(${JSON.stringify(ROW(id))}).textContent.includes(${JSON.stringify(text)})`);
  const keyIs = (where, id, label) => where.waitFor(`${id} to be ${label}`, `AppKeys.label(${JSON.stringify(id)}) === ${JSON.stringify(label)}`);
  const switcher = shown('.quick-switch');

  await page.click('#global-settings-btn', 'the Settings button');
  await page.waitFor('the table', `!!document.querySelector(${JSON.stringify(ROW('switcher'))})`);
  await page.click(`${ROW('switcher')} .ks-main`, 'the row of the quick switcher');
  await letter(page, 'G');
  await says('who has the key', 'switcher', '“Show or leave the session grid” has it');
  await letter(page, 'C', 2);
  await says('that the terminal has the key', 'switcher', 'The terminal has it');
  // Main holds this one back: only its release comes.
  await letter(page, 'R');
  await says('that something else has it', 'switcher', 'Ctrl+Shift+R');
  await picture();
  // Help that is open in the other window meanwhile says the new key too.
  const inHelp = (label) => `[...document.querySelectorAll('.help-key-row')].some((el) => !el.hidden && el.textContent.includes('quick switcher') && el.textContent.includes('${label}'))`;
  await second.eval(`Help.open('keys'); 1`);
  await second.waitFor('the old key in Help', inHelp('Ctrl+Shift+P'));
  await letter(page, 'U');
  for (const one of pages) await keyIs(one, 'switcher', 'Ctrl+Shift+U');
  await second.waitFor('the new key in the open Help', inHelp('Ctrl+Shift+U'));
  await second.escape();
  await second.waitFor('Help to close', '!Help.isOpen()');

  // Another window, without a restart: the new key acts and the old one does not.
  await letter(second, 'P');
  if (await second.eval(switcher)) throw new Error('the old key still opens the switcher');
  await letter(second, 'U');
  await second.waitFor('the switcher, with the new key', switcher);
  await second.escape();

  // Taken off by its button, and found by typing.
  await page.fill('#sv-keys', 'new window', 'the search of the table');
  await page.click(`${ROW('new-window')} .ks-none`, 'None');
  for (const one of pages) await keyIs(one, 'new-window', '');
  await page.fill('#sv-keys', '', 'the search of the table');
  await page.click('#sv-cancel-btn', 'Cancel');

  // From a terminal, with nothing for the program.
  await page.eval(`showSession(${JSON.stringify(session.id)}); openSessions.get(${JSON.stringify(session.id)}).terminal.focus()`);
  await hasKeyboard(page, session.id);
  const before = await page.eval(screenOf(session.id));
  await letter(page, 'U');
  await page.waitFor('the switcher from the terminal', switcher);
  await letter(page, 'U');
  await page.waitFor('it to close with the same key', '!document.querySelector(".quick-switch")');
  if (await page.eval(screenOf(session.id)) !== before) throw new Error('the terminal got the key');

  // The View menu and Help say it as it is.
  await page.click('#view-menu-btn', 'the View menu');
  await page.waitFor('the menu without the key', `[...document.querySelectorAll('.ctx-item')].some((el) => el.textContent.trim() === 'New window')`);
  await page.escape();
  await letter(page, 'H');
  await page.waitFor('the new key in Help', `[...document.querySelectorAll('.help-key-row')].some((el) => el.textContent.includes('quick switcher') && el.textContent.includes('Ctrl+Shift+U'))`);
  await page.escape();

  await page.eval(`openSettingsViewer('global')`);
  await page.click('.ks-all', 'Set all to default');
  await page.waitFor('the question', shown('.app-dialog'));
  await page.eval('new Promise((resolve) => setTimeout(resolve, 700))'); // a click sooner is taken for a slip (dialogs.js)
  await page.sayYes();
  for (const one of pages) await keyIs(one, 'switcher', 'Ctrl+Shift+P');
  await page.click('#sv-cancel-btn', 'Cancel');
  await hasKeyboard(page, session.id);
}

/** The commands, skills and agents in the list of the saved prompts (more.js), after the stand-in was told "box". */
async function checkCommands({ page, run, session, sleep, picture }) {
  const { id } = session;
  const put = (file, lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join('\n')); };
  put(path.join(run.lighthouse, '.claude', 'skills', 'trim-lamp', 'SKILL.md'), ['---', 'description: Trims the wick <b>of the lamp</b>', '---', 'x']);
  put(path.join(run.home, '.claude', 'commands', 'fog.md'), ['---', 'description: Sounds the horn in fog', '---', 'x']);
  put(path.join(run.home, '.claude', 'agents', 'keeper.md'), ['---', 'name: keeper', 'description: Keeps the watch', '---', 'x']);
  const onScreen = (what, text) => page.waitFor(what, `${screenOf(id)}.includes(${JSON.stringify(text)})`);
  const pick = async (typed, text, enter = {}) => {
    await page.key('E', { code: 'KeyE', keyCode: 69, modifiers: 10 });
    await page.waitFor('the commands', '!!document.querySelector(".sp-list .sp-row.is-command")');
    await page.send('Input.insertText', { text: typed });
    await page.waitFor(`${text} to be chosen`, `document.querySelector('.sp-row.selected .sp-name')?.textContent === ${JSON.stringify(text)}`);
    if (enter.look) await enter.look();
    await page.key('Enter', { keyCode: 13, modifiers: enter.modifiers || 0 });
    await page.waitFor('the list to close', '!document.querySelector(".sp-list")');
  };
  const refused = (why) => page.waitFor(`"${why}"`, `document.querySelector('.sp-note')?.textContent.includes(${JSON.stringify(why)})`);
  const clear = async () => { await page.enter(); await sleep(300); };

  await pick('wick', '/trim-lamp', { look: async () => {
    if (await page.eval('!!document.querySelector(".sp-list b")')) throw new Error('a description became HTML');
    await picture();
  } });
  await onScreen('the skill at the prompt', '\u276f /trim-lamp');
  await sleep(400);
  if ((await page.eval(screenOf(id))).includes('heard: "/trim-lamp')) throw new Error('it was sent');
  await hasKeyboard(page, id, 'after a command');
  await pick('/fog', '/fog');
  await refused('There is text at the prompt already');
  await clear();
  // Ctrl+Enter sends a saved prompt, never one of these.
  await pick('@keep', '@agent-keeper', { modifiers: 2 });
  await onScreen('the agent at the prompt', '\u276f @agent-keeper');
  await sleep(700);
  if ((await page.eval(screenOf(id))).includes('heard: "@agent-keeper')) throw new Error('it was sent');
  await clear();
  await page.typeLine('menu');
  await onScreen('a question', 'Enter to confirm');
  await pick('/fog', '/fog');
  await refused('Nothing was typed');
  if ((await page.eval(screenOf(id))).includes('/fog')) throw new Error('it went into the question');
  await page.typeLine('y');
  await onScreen('the box again', 'menu got y');
}

/** More detail in the log (more.js): at once, and nothing of what is typed and printed. */
async function checkLogDetail({ page, session, sleep, waitFor, picture }) {
  const { id } = session;
  const state = () => page.eval('window.api.getLogState()');
  const { file } = await state();
  const text = () => [file, file.replace(/main\.log$/, 'main.old.log')].map((one) => { try { return fs.readFileSync(one, 'utf8'); } catch { return ''; } }).join('\n');
  const word = `w${Math.random().toString(36).slice(2, 12)}`.replace(/\d/g, 'q');
  const turn = async (on) => {
    await page.eval(`openSettingsViewer('global')`);
    await page.waitFor('the size of the log', `/^Now /.test(document.getElementById('sv-log-size')?.textContent)`);
    await page.eval(`document.getElementById('sv-log-detail').focus()`);
    await page.key(' ', { code: 'Space', keyCode: 32, text: ' ' });
    await waitFor(`more detail to be ${on}`, async () => (await state()).on === on);
  };
  await turn(true);
  await page.eval(`document.getElementById('sv-log-detail').scrollIntoView({ block: 'center' })`);
  await picture();
  await page.click('#sv-cancel-btn', 'Cancel');

  // Typed, answered by the program, searched for, put into a prompt of the app and named in a notification.
  await page.eval(`showSession(${JSON.stringify(id)}); openSessions.get(${JSON.stringify(id)}).terminal.focus()`);
  await hasKeyboard(page, id);
  await page.typeLine(word);
  await page.waitFor('the answer', `${screenOf(id)}.includes(${JSON.stringify(word)})`);
  await page.eval(`window.api.search('session', ${JSON.stringify(word)}, false)`);
  await page.eval(`window.api.savedPrompts('save', { name: ${JSON.stringify(word)}, text: ${JSON.stringify(word)} })`);
  await page.eval(`window.api.savedPrompts('list').then((all) => window.api.savedPrompts('remove', all.find((one) => one.name === ${JSON.stringify(word)}).id))`);
  await page.eval(`(() => { try { JSON.parse(${JSON.stringify(word)}); } catch (err) { console.warn('[smoke] a text that is no JSON', err); } })()`);
  await waitFor('the requests in the log', () => /\[ipc\] saved-prompts, page \d+: answered in \d+ ms/.test(text()));
  await waitFor('the console of the page in the log', () => /\[renderer:\d+\] \[smoke\] a text that is no JSON/.test(text()));
  await sleep(300);
  if (text().includes(word)) throw new Error(`the log has what was typed: ${text().split('\n').find((line) => line.includes(word)).slice(0, 200).replaceAll(word, '<the word>')}`);
  await turn(false);
  await page.click('#sv-cancel-btn', 'Cancel');
  const lines = text().length;
  await page.eval(`window.api.savedPrompts('list')`);
  await sleep(300);
  if (text().slice(lines).includes('[ipc]')) throw new Error('it still writes more detail');
}

module.exports = { checkOwnKeys, checkCommands, checkLogDetail };
