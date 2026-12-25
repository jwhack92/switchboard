'use strict';

// A set of its own with `--all`: "Ask the knowledge base" (public/ask-page.js) with a folder of invented
// notes and a stand-in for claude (ask-standin.js). With real clicks and keys. Alone: npm run smoke -- --ask-notes

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { shown, createChecks } = require('./checks');
const { programs } = require('./run-folder');
const { chooseFolders } = require('./notes-setup');
const { writeStandin } = require('./standin');

const NOTES = {
  'gate.md': `# The gate of the harbor\n\nWho paints it, and when.\n\n${'A line about the pier.\n\n'.repeat(40)}The gate is red since spring.\n`,
  'tides.md': '# Tides\n\nThe gate is closed at low water.\n',
  'lamps.md': '# Lamps\n\nTwelve lamps burn at night.\n',
};
const GATE_LINE = 85; // of "The gate is red since spring."
// What the folder brings as its own search: it knows one note, and writes down what it was asked.
const TOOL = `import os, sys
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, 'asked.txt'), 'w', encoding='utf-8') as out:
    out.write(sys.argv[2])
print('lamps.md  (1 of 1 words) current')
print('    What burns at night.')
print('    matching lines: 3')
`;

function fill(run) {
  run.book = path.join(run.home, 'harbor-book');
  fs.mkdirSync(path.join(run.book, '_kb'), { recursive: true });
  for (const [name, text] of Object.entries(NOTES)) fs.writeFileSync(path.join(run.book, name), text);
  fs.writeFileSync(path.join(run.book, '_kb', 'kb.py'), TOOL);
  writeStandin({ ...run, program: path.join(__dirname, 'ask-standin.js') });
  chooseFolders(run, [run.book]);
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (JSON.stringify(is) !== JSON.stringify(should)) throw new Error(`${what}: ${JSON.stringify(is)}, not ${JSON.stringify(should)}`); };
  const askKey = () => page.key('Q', { code: 'KeyQ', keyCode: 81, modifiers: 10 }); // Ctrl+Shift, on a Mac too
  const last = '.ask-turn:last-child';
  const text = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
  const press = async (label) => {
    await page.waitFor(`"${label}"`, `(() => {
      const el = [...document.querySelectorAll('#ask-viewer button')].findLast((one) => one.checkVisibility() && !one.disabled && one.textContent.startsWith(${JSON.stringify(label)}));
      for (const old of document.querySelectorAll('[data-smoke-ask]')) old.removeAttribute('data-smoke-ask');
      el?.setAttribute('data-smoke-ask', '');
      return !!el;
    })()`);
    await page.click('[data-smoke-ask]', label);
  };
  const phase = (name) => page.waitFor(`the turn to be "${name}"`, `document.querySelector('${last}')?.dataset.phase === '${name}'`, 20000);
  const ask = async (question) => {
    await page.fill('#ask-field', question, 'the question');
    await page.enter();
  };

  await check('Ask beside the search opens the page, with the keyboard in its field and what was typed', async () => {
    [page] = await app.windows(1);
    await page.waitFor('all notes', `api.searchNotes('spring', false).then((a) => !a.reading && a.count === 1)`, 20000);
    await page.click('.sidebar-tab[data-tab="memory"]', 'the tab Agent files');
    await page.waitFor('the button', shown('#ask-notes-btn'));
    await page.fill('#search-input', 'spring', 'the search box');
    await page.click('#ask-notes-btn', 'Ask');
    await page.waitFor('the page', `${shown('#ask-viewer')} && document.activeElement.id === 'ask-field'`);
    same('the field', await page.eval(`document.getElementById('ask-field').value`), 'spring');
    await page.waitFor('the folder', `document.querySelector('.ask-place').textContent.includes('harbor-book')`);
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('Escape leaves and keeps the question, and the list with its search; the key opens the page again', async () => {
    await page.escape();
    await page.waitFor('it to close', `!(${shown('#ask-viewer')})`);
    same('the tab and its search', await page.eval(`[document.querySelector('.sidebar-tab.active').dataset.tab, document.getElementById('search-input').value]`), ['memory', 'spring']);
    await askKey();
    await page.waitFor('the page', `${shown('#ask-viewer')} && document.activeElement.id === 'ask-field'`);
    same('the field', await page.eval(`document.getElementById('ask-field').value`), 'spring');
  });

  await check('the notes come first, then the answer in pieces; nothing above it moves, and the page does not jump', async () => {
    await ask('Which color has the gate since spring?');
    await phase('writing');
    const tops = `[...document.querySelectorAll('${last} .ask-note-open, ${last} .ask-status')].map((el) => Math.round(el.getBoundingClientRect().top + document.querySelector('.ask-body').scrollTop))`;
    const before = await page.eval(tops);
    if (before.length < 2) throw new Error('no note was there before the answer');
    await phase('done');
    same('the notes', await page.eval(tops), before);
    same('the page', await page.eval(`document.querySelector('.ask-body').scrollTop`), 0);
    same('the answer', (await text(`${last} .ask-text`)).startsWith('The gate is red. You asked: Which color'), true);
    same('its bold word', await text(`${last} .ask-text strong`), 'red');
    same('the source', await text(`${last} .ask-source`), `gate.md:${GATE_LINE}`);
    await picture();
  });

  await check('a source opens its note at that line, and Back leads to the answer', async () => {
    await press('gate.md:');
    await page.waitFor('the line', `!(${shown('#ask-viewer')}) && (() => {
      const mark = String(getSelection()), box = mark && getSelection().getRangeAt(0).getBoundingClientRect();
      return mark.includes('The gate is red since spring') && box.top > 0 && box.bottom < innerHeight;
    })()`);
    await picture();
    await page.key('ArrowLeft', { keyCode: 37, modifiers: 1 });
    await page.waitFor('the answer', `${shown('#ask-viewer')} && document.querySelector('${last}').dataset.phase === 'done'`);
  });

  await check('a follow-up stands at the top; Stop ends it; the notes may not answer; a failure says why', async () => {
    await ask('And slowly?');
    await phase('writing');
    const top = await page.eval(`Math.round(document.querySelector('${last} .ask-question').getBoundingClientRect().top - document.querySelector('.ask-body').getBoundingClientRect().top)`);
    if (top < 0 || top > 60) throw new Error(`its question is ${top} below the top`);
    await press('Stop');
    await phase('stopped');
    await ask('And nowhere?');
    await phase('unanswered');
    same('what it says', await text(`${last} .ask-status-text`), 'The notes do not answer this.');
    await picture();
    await ask('And with a limit?');
    await phase('failed');
    same('why', (await text(`${last} .ask-status-text`)).includes('The harbor is closed for today.'), true);
  });

  await check('the search tool of the folder is off, and runs once it is turned on', async () => {
    const asked = path.join(run.book, '_kb', 'asked.txt');
    same('it ran', fs.existsSync(asked), false);
    await press('harbor-book');
    await page.waitFor('the settings', shown('#sv-ask-model'));
    same('the switch', await page.eval(`document.getElementById('sv-ask-tool').checked`), false);
    await picture();
    await page.eval(`document.getElementById('sv-ask-tool').click()`);
    await page.waitFor('it to be kept', `api.askNotes('state', {}).then((a) => a.usesTool)`);
    await askKey();
    await page.waitFor('the page', shown('#ask-viewer'));
    await press('New question');
    await ask('What burns?');
    await phase('done');
    same('the notes', await page.eval(`[...document.querySelectorAll('${last} .ask-note-title')].map((el) => el.textContent)`), ['Lamps']);
    same('what it was asked', fs.readFileSync(asked, 'utf8').trim(), 'What burns?');
  });

  await check('at 700 and 480 pixels nothing runs out of the page', async () => {
    try {
      for (const width of [700, 480]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
        await sleep(300);
        same(`${width}: out of the page`, await page.eval(`[...document.querySelectorAll('#ask-viewer *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > document.getElementById('ask-viewer').getBoundingClientRect().right + 1).map((el) => el.className)`), []);
        await picture();
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  });

  await check('it goes on as a session that begins with the question', async () => {
    await press('Continue as a full session');
    await page.waitFor('the session', `!(${shown('#ask-viewer')}) && window._openSessions.size === 1`, 20000);
    for (let i = 0; !programs(run).some(({ args }) => !args.includes('--system-prompt') && args.some((one) => one.includes('What burns?'))); i++) {
      if (i > 100) throw new Error('no session was started with the question');
      await sleep(100);
    }
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
