'use strict';

// A set of its own with `--all`: the pages one reads say each thing once, keep the place, the
// open row and the keyboard over F5, another tab and back, and nothing that comes late moves a
// row. With real clicks and keys. Alone: npm run smoke -- --calm-pages

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, shown, choose, openOlder, viewMessages, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const [gate, wall] = ['Paint the crimson gate', 'Mend the wall'].map((title, i) => ({ id: `ea${i + 1}11111-1111-4111-8111-111111111111`, title }));
const PLANS = 40;

const folderOf = (run) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));

function fill(run) {
  const dir = folderOf(run), plans = path.join(run.home, '.claude', 'plans');
  for (const folder of [path.join(dir, 'memory'), plans]) fs.mkdirSync(folder, { recursive: true });
  const startMs = Date.now() - 3600000;
  fs.writeFileSync(path.join(dir, `${gate.id}.jsonl`), makeTranscript({ sessionId: gate.id, cwd: run.harbor, title: gate.title, startMs, turns: 60 }));
  fs.writeFileSync(path.join(dir, `${wall.id}.jsonl`), makeTranscript({ sessionId: wall.id, cwd: run.harbor, title: wall.title, startMs, blocks: [['user', 'And is the gate crimson now?']] }));
  for (let i = 0; i < PLANS; i++) {
    const file = path.join(plans, `calm-harbor-${i}.md`), at = new Date(startMs - i * 60000);
    fs.writeFileSync(file, `# ${i < 2 ? 'Plan of the dock' : `Plan ${i}`}\n`);
    fs.utimesSync(file, at, at);
  }
  fs.writeFileSync(path.join(dir, 'memory', 'tide.md'), '# Tide\n\nThe crimson buoy.\n');
  fs.writeFileSync(path.join(run.harbor, 'CLAUDE.md'), '# Rules\n');
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (JSON.stringify(is) !== JSON.stringify(should)) throw new Error(`${what}: ${JSON.stringify(is)}, not ${JSON.stringify(should)}`); };
  const tab = (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));
  const kind = (name) => page.click(`#note-kinds [data-kind="${name}"]`, `the kind ${name}`);
  const f5 = () => page.key('F5', { keyCode: 116 });
  const heights = (selector) => page.eval(`[...document.querySelectorAll('${selector}')].map((el) => Math.round(el.getBoundingClientRect().height))`);

  await check('the sessions are listed', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    await page.waitFor('both', `${shown(row(gate))} && ${shown(row(wall))}`);
    await page.waitFor('all conversations', `api.search('session', 'crimson', false).then((a) => a.coverage !== 'reading' && a.ids.length === 2)`, 20000);
    await page.waitFor('all notes', `api.searchNotes('crimson', false).then((a) => !a.reading && a.count === 1)`, 20000);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a search says where a session matches once: not again under a name that says it', async () => {
    await page.eval(`(() => { // after each painted frame: where the list begins while there is a result
      const seen = window.smokeTops = [];
      const look = () => { if (document.querySelector('.session-passage')) seen.push(Math.round(sidebarContent.getBoundingClientRect().top)); if (window.smokeTops === seen) requestAnimationFrame(look); };
      requestAnimationFrame(look);
    })()`);
    await page.click('#search-input', 'the search');
    await page.send('Input.insertText', { text: 'crimson' });
    await page.waitFor('the place in the other one', `document.querySelector(${JSON.stringify(`${row(wall)} .session-passage`)})?.textContent.includes('gate crimson now')`);
    same('under the name with the word', await page.eval(`document.querySelectorAll(${JSON.stringify(`${row(gate)} .session-passage`)}).length`), 0);
    await page.waitFor('the notes', `document.getElementById('search-also').textContent.startsWith('1 note matches too')`);
    await sleep(300);
    const tops = await page.eval('(() => { const tops = window.smokeTops; window.smokeTops = null; return [...new Set(tops)]; })()');
    same('places of the list from its first frame on', tops.length, 1);
    await picture();
    await page.click('#search-clear', 'Clear search');
  });

  await check('a plan is one line, two only where another has its name; the open one, the place and the keyboard stay', async () => {
    await tab('memory');
    await kind('plan');
    await page.waitFor('the plans', `document.querySelectorAll('.plan-item').length === ${PLANS}`);
    await page.eval('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(1))))'); // a row has its height once it was laid out
    const [first, second, third] = await heights('.plan-item');
    if (first !== second || third >= first || third > 40) throw new Error(`the rows are ${first}, ${second} and ${third} high`);
    await page.click('.plan-item:nth-child(5)', 'the fifth plan');
    // top: where the open one is on screen. What is new comes in over it, and must not push it down.
    const state = `({ top: Math.round((document.querySelector('.plan-item.active')?.getBoundingClientRect().top || 0) - memoryContent.getBoundingClientRect().top), open: nameOfPath(document.querySelector('.plan-item.active')?.dataset.filepath || ''), keys: nameOfPath(document.activeElement.dataset.row || '') })`;
    await page.waitFor('it to be open', `${shown('#plan-viewer')} && !!document.querySelector('.plan-item.active')`);
    await page.eval(`focusMemoryRow(memoryContent.querySelector('.plan-item.active [data-row]')); memoryContent.scrollTop = 60`);
    const before = await page.eval(state);
    same('the open one', [before.open, before.keys, await page.eval('memoryContent.scrollTop')], ['calm-harbor-4.md', 'calm-harbor-4.md', 60]);
    fs.writeFileSync(path.join(run.home, '.claude', 'plans', 'new.md'), '# A plan from now\n');
    await f5();
    await page.waitFor('the new one', `document.querySelector('.plan-item').textContent.startsWith('A plan from now')`);
    same('after F5', await page.eval(state), before);
    await tab('sessions');
    await tab('memory');
    await page.waitFor('the plans again', `document.querySelectorAll('.plan-item').length === ${PLANS + 1} && !!document.querySelector('.plan-item.active')`);
    await sleep(300);
    const after = await page.eval(state);
    same('after another tab', [after.top, after.open], [before.top, before.open]);
    await picture();
  });

  await check('the memory files are one line each, with the graph beside the search', async () => {
    await kind('memory');
    await page.waitFor('them', `document.querySelectorAll('.memory-item').length === 2`);
    if ((await heights('.memory-item')).some((height) => height > 40)) throw new Error(`the rows are ${await heights('.memory-item')} high`);
    const [field, button] = await page.eval(`['search-input', 'note-graph-btn'].map((id) => { const { top, right, left } = document.getElementById(id).getBoundingClientRect(); return { top: Math.round(top), left, right }; })`);
    if (Math.abs(field.top - button.top) > 2 || button.left < field.right) throw new Error(`the field is at ${JSON.stringify(field)}, the button at ${JSON.stringify(button)}`);
    await picture();
    await page.click('#note-graph-btn', 'Graph');
    await page.waitFor('the graph', shown('.note-graph'));
    await page.click('#note-graph-btn', 'Graph once more');
    await page.waitFor('it to close', `!document.querySelector('.note-graph')`);
    await tab('sessions');
  });

  await check('F5 and Refresh add to the message history what is new, and leave the place and what is unfolded', async () => {
    await viewMessages(page, gate);
    await page.waitFor('the messages', `document.querySelectorAll('.jsonl-entry').length > 50`);
    await page.eval(`jsonlViewerBody.scrollTop = 400; document.querySelector('.jsonl-entry').dataset.smoke = 'kept'; 0`);
    await sleep(400); // history-place.js notes the place once it stands still
    const place = `[Math.round(jsonlViewerBody.scrollTop), !!document.querySelector('.jsonl-entry[data-smoke="kept"]')]`;
    const before = await page.eval(place);
    const file = path.join(folderOf(run), `${gate.id}.jsonl`);
    const say = (uuid, text) => fs.appendFileSync(file, `${JSON.stringify({ type: 'user', isSidechain: false, uuid, sessionId: gate.id, cwd: run.harbor, timestamp: new Date().toISOString(), message: { role: 'user', content: text } })}\n`);
    const times = (text) => `[...document.querySelectorAll('.jsonl-entry')].filter((el) => el.textContent.includes('${text}')).length`;
    say('new-1', 'Is it dry yet?');
    await f5();
    await page.waitFor('the new message', `${times('Is it dry yet?')} === 1`);
    same('after F5', await page.eval(place), before);
    await f5();
    await page.waitFor('that there is none', `document.getElementById('history-note').textContent === 'No new messages'`);
    say('new-2', 'And the hinges?');
    await page.click('#history-more-btn', 'More');
    await picture();
    await choose(page, 'Refresh');
    await page.waitFor('the next one', `${times('And the hinges?')} === 1`);
    same('the first one', await page.eval(times('Is it dry yet?')), 1);
    same('after Refresh', await page.eval(place), before);
    await page.click('#history-more-btn', 'More');
    await choose(page, 'Close');
    await page.waitFor('it to close', `!(${shown('#jsonl-viewer')})`);
  });

  await check('at 800 pixels and 200 percent nothing runs out of these lists', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 2, mobile: false });
    try {
      for (const [name, item] of [['plan', '.plan-item'], ['memory', '.memory-item'], ['all', '.memory-item']]) {
        await tab('memory');
        await kind(name);
        await page.waitFor(name, `!!document.querySelector('${item}')`);
        same(`${name}: out of the sidebar`, await page.eval(`[...document.querySelectorAll('#sidebar-tools button, #note-kinds button, ${item} *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > document.getElementById('sidebar').getBoundingClientRect().right).map((el) => el.id || el.className)`), []);
      }
      await picture();
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
