'use strict';

// A set of its own with `--all`: nothing that comes by itself lies over the terminal or
// takes a line from it, and the header says only what is so. Alone: npm run smoke -- --calm-screen

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, shown, choose, openOlder, says, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const LONG = 'Rework the payment retries so that a declined card is asked for only once';
const [pay, other] = [LONG, 'Mend the wall'].map((title, i) => ({ id: `ca${i + 1}11111-1111-4111-8111-111111111111`, title }));

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in keeps its status there
  for (const { id, title } of [pay, other]) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
  fs.writeFileSync(path.join(run.harbor, 'crane.md'), '# Crane\n');
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  // What the hook ctx-handoff writes about a session, where main looks for it.
  const hook = path.join(run.env.LOCALAPPDATA || path.join(run.home, 'AppData', 'Local'), 'claude-ctx');
  const context = async (tokens, state = {}) => {
    const now = Date.now() / 1000;
    fs.mkdirSync(hook, { recursive: true });
    fs.writeFileSync(path.join(hook, `${pay.id}.json`), JSON.stringify({ total_input_tokens: tokens, context_window_size: 1000000, used_percentage: 62, ts: now }));
    fs.writeFileSync(path.join(hook, `${pay.id}.state.json`), JSON.stringify({ limit: 400000, rearm: 150000, next_trigger: 400000, last_stop_at: now, ultracode: false, ...state }));
    await sleep(600); // no file is read sooner after the last time
    await page.eval(`handoffRefresh('${pay.id}').then(() => handoffRenderHeader())`);
  };
  const size = (width, scale = 1) => page.send('Emulation.setDeviceMetricsOverride', { width: Math.round(width / scale), height: Math.round(1000 / scale), deviceScaleFactor: scale, mobile: false });
  const words = () => page.eval(`document.getElementById('terminal-header-controls').innerText.replace(/\\s+/g, ' ').trim()`);
  const rows = () => page.eval(`openSessions.get(activeSessionId).terminal.rows`);
  const header = () => page.eval(`(() => {
    const el = document.getElementById('terminal-header'), box = el.getBoundingClientRect(), name = document.getElementById('terminal-header-name');
    const parts = [...document.querySelectorAll('#terminal-header-controls > *')].filter((one) => one.checkVisibility()).map((one) => [one.id || one.className, one.getBoundingClientRect()]);
    const nameBox = document.getElementById('terminal-header-info').getBoundingClientRect();
    return { height: Math.round(box.height), isCut: name.scrollWidth > name.clientWidth + 1,
      out: parts.filter(([, at]) => at.right > box.right || at.left < box.left).map(([id]) => id),
      over: parts.filter(([, at]) => at.left < nameBox.right - 1 && at.top < nameBox.bottom - 1).map(([id]) => id) };
  })()`);
  /** What lies over the terminal: the elements at points all over it that are not of it. */
  const over = () => page.eval(`(() => {
    const at = document.querySelector('.terminal-container.visible').getBoundingClientRect(), found = new Set();
    for (let x = 0.02; x < 1; x += 0.08) for (let y = 0.02; y < 1; y += 0.06) {
      const el = document.elementFromPoint(at.left + at.width * x, at.top + at.height * y);
      if (!el?.closest('.terminal-container')) found.add(el?.id || el?.className || String(el));
    }
    return [...found].join(', ');
  })()`);
  const same = (what, is, should) => { if (JSON.stringify(is) !== JSON.stringify(should)) throw new Error(`${what}: ${JSON.stringify(is)}, not ${JSON.stringify(should)}`); };

  // All at once, as on the worst day: a pull request, Remote Control, both notes about files, Ultracode, a handoff that is due.
  const crowd = (on) => page.eval(`(() => {
    const controls = document.getElementById('terminal-header-controls');
    controls.querySelectorAll('.smoke-crowd').forEach((el) => el.remove());
    document.querySelectorAll('.sf-note').forEach((note) => { note.hidden = !${on}; note.querySelectorAll('span').forEach((el, i) => { el.textContent = ['12 files changed in this turn', '12 changed', '12 files'][i]; }); });
    if (!${on}) return;
    for (const [id, html] of [['header-pull', '#4711 +2'], ['remote-mark', '<svg width="11" height="11"></svg><span class="remote-word">Remote</span>']]) {
      const el = Object.assign(document.createElement('button'), { id, className: 'smoke-crowd', innerHTML: html });
      controls.prepend(el);
    }
  })()`);
  let quiet = null; // the project of the last checks

  await check('the header has the whole title, and says nothing of what is off', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of [other, pay]) {
      await page.click(`${row(session)} .session-summary`, session.title);
      await says(page, session.id, 'stand-in ready');
    }
    await size(1280);
    await context(249000);
    const said = await words();
    if (!/Running\s+Context 249K of 1M$/.test(said)) throw new Error(`it says: ${said}`);
    same('at 1280', await header(), { height: (await header()).height, isCut: false, out: [], over: [] });
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('who works is said by the rows and the title of the tab, the names begin at one place, and nothing is said of what is off', async () => {
    // The second session has only just begun: it is counted a moment after its terminal says so.
    await page.waitFor('both to be counted', `/^2 running /.test(document.querySelector('.sidebar-tab[data-tab="sessions"]').title.split('\\n').at(-1))`);
    const list = await page.eval(`(() => {
      const line = document.getElementById('sidebar-countline'), [, counts, totals] = document.querySelector('.sidebar-tab[data-tab="sessions"]').title.split('\\n'), names = [...document.querySelectorAll('#sidebar-content .session-item .session-summary')].filter((el) => el.checkVisibility());
      return { line: line.textContent, counts, totals, lefts: new Set(names.map((el) => Math.round(el.getBoundingClientRect().left))).size, names: names.length };
    })()`);
    if (list.line || !/^\d+ (idle|working|finished)/.test(list.counts) || !/^2 running · \d+ sessions · \d+ folders?/.test(list.totals)) throw new Error(JSON.stringify(list));
    same('where the names begin', [list.names, list.lefts], [2, 1]);
    const context = `document.querySelector('#si-${pay.id} .handoff-chip').checkVisibility()`;
    same('the context in the row, far from a handoff', await page.eval(context), false);
    same('the switch for titles while nothing is searched', await page.eval(`getComputedStyle(document.getElementById('search-titles-toggle')).opacity`), '0');
    await page.click('#search-input', 'the search box');
    await page.key('Tab');
    same('the next stop of the keyboard', await page.eval(`document.activeElement.id`), 'search-titles-toggle');
    await picture();
    await page.click(`${row(pay)} .session-summary`, pay.title);
    await hasKeyboard(page, pay.id);
  });

  await check('whatever comes and goes in the header, the terminal keeps its lines', async () => {
    const isClosed = () => page.eval(`document.getElementById('sidebar').classList.contains('collapsed')`);
    // closed: the list is a strip, and the header has between 660 and 760 pixels.
    for (const [width, scale, closed = false] of [[800, 1], [800, 1, true], [1280, 1], [1280, 1.5], [1920, 1], [1920, 1.5], [2560, 1.5]]) {
      await size(width, scale);
      if (await isClosed() !== closed) await page.eval(`document.getElementById('${closed ? 'sidebar-collapse-btn' : 'sidebar-expand-btn'}').click()`);
      await crowd(false);
      await context(100000);
      await sleep(300); // the terminal takes its new size
      const [empty, lines] = [await header(), await rows()];
      await context(420000, { pending: true, ultracode: true });
      await crowd(true);
      await sleep(300);
      const full = await header();
      if (Math.abs(full.height - empty.height) > 1) throw new Error(`at ${width} and ${scale * 100} percent it grows from ${empty.height} to ${full.height}`);
      same(`at ${width} and ${scale * 100} percent, out of the header or over the title`, [full.out, full.over], [[], []]);
      same('the lines of the terminal', await rows(), lines);
      if (width === 1280) await picture();
    }
    await crowd(false);
    await size(1280);
  });

  await check('Stop and the buttons behind it stay under the pointer when the name of the model comes, also in a narrow window', async () => {
    const places = `['terminal-stop-btn', 'header-more-btn'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().left))`;
    const model = `document.querySelector('#model-btn')`;
    const was = await page.eval(`(() => { const el = ${model}, was = [el.innerHTML, el.hidden]; el.hidden = false; return was; })()`);
    try {
      for (const width of [1280, 1024, 900]) {
        await size(width);
        await sleep(300);
        const at = {};
        for (const name of ['Model', 'a longer model']) at[name] = await page.eval(`(() => { ${model}.textContent = ${JSON.stringify(name)}; return [${places}, ${shown('#model-btn')}]; })()`);
        same(`the model is in the header at ${width}`, at.Model[1], true);
        same(`Stop and the dots at ${width}`, at['a longer model'][0], at.Model[0]);
      }
    } finally { await page.eval(`void ([${model}.innerHTML, ${model}.hidden] = ${JSON.stringify(was)})`); }
  });

  await check('what is not in the header is behind its dots, and works from there', async () => {
    await context(249000);
    await page.click('#header-more-btn', 'More in the header');
    await page.waitFor('the menu', `!!document.querySelector('.ctx-menu')`);
    const labels = await page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-label')].map((el) => el.textContent)`);
    for (const label of ['Message history', 'Git history', 'Hand off', 'Auto handoff', 'Ultracode', 'Copy session ID']) if (!labels.includes(label)) throw new Error(`no "${label}" in ${labels}`);
    await picture();
    await choose(page, 'Auto handoff');
    const off = path.join(hook, `${pay.id}.off`);
    await page.waitFor('it to be off', `handoffMenuItems('${pay.id}').find((item) => item.does === 'auto').hint === 'off'`);
    if (!fs.existsSync(off)) throw new Error('the hook is not told');
    if (/off/i.test(await words())) throw new Error(`the header says what is off: ${await words()}`);
    await hasKeyboard(page, pay.id, 'after the menu');
    await page.eval(`setSessionMcpActive('${pay.id}', true)`);
    await page.click('#header-more-btn', 'More in the header');
    await choose(page, 'IDE emulation');
    await page.waitFor('its setting', `viewOnScreen()?.kind === 'settings' && ${shown('#sv-mcp-emulation ~ .settings-toggle-slider')}`);
    await page.click('.sidebar-tab[data-tab="sessions"]', 'Sessions');
    await hasKeyboard(page, pay.id, 'after the setting');
    // Near the limit it is a button.
    await context(420000);
    await page.waitFor('Hand off in the header', shown('#handoff-primary-btn'));
  });

  await check('a new version and a file that Claude opens are said in the status bar, not over the terminal', async () => {
    await context(249000);
    for (const [width, scale] of [[800, 1], [1280, 1.5], [1920, 1]]) {
      await size(width, scale);
      await sleep(300);
      const lines = await rows();
      await page.eval(`updaterHandler('update-downloaded', { version: '99.0.0' })`);
      await page.waitFor('the notice', shown('#update-toast'));
      same(`over the terminal at ${width}`, await over(), '');
      same('the lines of the terminal', await rows(), lines);
      const outside = await page.eval(`[...document.querySelectorAll('#update-toast button')].filter((el) => { const at = el.getBoundingClientRect(); return at.right > innerWidth || at.bottom > innerHeight || !el.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)); }).length`);
      same(`buttons that cannot be pressed at ${width}`, outside, 0);
      await picture();
      await page.click('#update-dismiss-btn', 'Later');
      await page.waitFor('it to go', `!(${shown('#update-toast')}) && document.getElementById('status-bar-updater').textContent.startsWith('v99.0.0 ready')`);
      await page.eval(`localStorage.removeItem('update-dismissed'); document.getElementById('status-bar-updater').textContent = ''`);
    }
    await page.eval(`openFileTab('${pay.id}', { filePath: ${JSON.stringify(path.join(run.harbor, 'crane.md'))} })`);
    await page.waitFor('a word of it', `document.getElementById('status-bar-note').textContent.startsWith('Claude opened crane.md')`);
    await sleep(300);
    if (await page.eval(`document.getElementById('file-panel').classList.contains('open')`)) throw new Error('the panel opened by itself');
    await page.click('#status-bar-note button', 'Show');
    await page.waitFor('the file', `document.getElementById('file-panel').classList.contains('open') && fpViewerPanel.getContent().includes('Crane')`);
    await page.click('.fp-files-btn', 'Files');
  });

  await check('what left the pages is behind their dots, and works from there', async () => {
    /** With what is behind "More". */
    const menu = () => page.eval(`[...document.querySelectorAll('.ctx-menu .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'More')?._openSub(); [...document.querySelectorAll('.ctx-menu .ctx-label')].map((el) => el.textContent)`);
    const has = async (button, wanted) => {
      await page.click(button, button);
      await page.waitFor('the menu', `!!document.querySelector('.ctx-menu')`);
      const labels = await menu();
      for (const label of wanted) if (!labels.includes(label)) throw new Error(`no "${label}" behind ${button}: ${labels}`);
    };
    await page.eval(`void showJsonlViewer(sessionMap.get('${pay.id}'))`);
    await page.waitFor('the messages', `!!document.querySelector('.jsonl-entry')`);
    if (await page.eval(shown('#history-marks-btn'))) throw new Error('a button for bookmarks there are none of');
    await has('#history-more-btn', ['Export\u2026', 'Bookmarks', 'Copy session ID']);
    await picture();
    for (const [label, box] of [['Export', '.history-save-go'], ['Bookmarks', '.history-marks-list']]) {
      if (label === 'Bookmarks') await page.click('#history-more-btn', 'More of this conversation');
      await choose(page, label);
      await page.waitFor(`the box of ${label}`, `!!document.querySelector('.history-panel:not([hidden]) ${box}') && document.activeElement.closest('.history-panel') !== null`);
      await page.escape();
      await page.waitFor(`the dots to have the keyboard after ${label}`, `document.activeElement.id === 'history-more-btn' && !document.querySelector('.history-panel:not([hidden])')`);
    }
    fs.mkdirSync(path.join(run.home, '.claude', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(run.home, '.claude', 'plans', 'quay.md'), '# Quay\n\nMend it.\n');
    await page.click('.sidebar-tab[data-tab="memory"]', 'Notes');
    await page.click('#note-kinds [data-kind="plan"]', 'the plans alone');
    await page.click('#memory-content .plan-item', 'the plan');
    await page.waitFor('it', `(${shown('#plan-viewer')}) && planPanel.getContent().includes('Mend it.')`);
    await has('#plan-viewer .viewer-more-btn', ['Find', 'Go to symbol', 'Go to line', 'Copy the text', 'Copy path']);
    await choose(page, 'Go to symbol');
    await page.waitFor('the symbols', `document.activeElement.matches('.symbol-input')`);
    await page.escape();
    await page.click('.sidebar-tab[data-tab="stats"]', 'Stats');
    await page.click('.stats-subtab[data-subtab="tokens"]', 'Tokens');
    await page.waitFor('the menu button', shown('.token-menu-btn'), 20000);
    await has('.token-menu-btn', ['Count again\u2026', 'Turn off\u2026']);
    await choose(page, 'Turn off');
    await page.waitFor('the question', shown('.app-dialog'));
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.app-dialog')`);
    await page.click('.stats-subtab[data-subtab="activity"]', 'Activity');
    await page.click('.sidebar-tab[data-tab="sessions"]', 'Sessions');
  });

  await check('a click in the search box and a pointer that rests on a session of a project lay nothing over the lists', async () => {
    await page.eval('clearStatusNote("claude-file")');
    await page.click('#search-input', 'the search box');
    await sleep(200);
    const at = await page.eval(`(() => { const box = document.querySelector('#sidebar-content :is(.project-header, .session-item)').getBoundingClientRect(); return !!document.elementFromPoint(box.left + 40, box.top + 6)?.closest('#sidebar-content'); })()`);
    if (!at) throw new Error('something lies over the first line of the list');
    const { project: made } = await page.eval(`window.api.createProject({ name: 'Quiet harbor' })`);
    quiet = made;
    await page.eval(`window.api.setSessionAssignment('${other.id}', ${JSON.stringify(made.id)}, null).then(() => loadProjects())`);
    await page.eval(`clickTab('projects'); 1`);
    await page.click('#projects-content .proj-name', 'the project');
    const line = `#project-viewer .tcard-session[data-session-id="${other.id}"]`;
    await page.waitFor('its session', shown(line));
    const { x, y } = await page.pointAt(line);
    const before = await page.eval('document.body.children.length');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await sleep(1200);
    same('elements over the page', await page.eval('document.body.children.length'), before);
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  // Narrower than on the Sessions tab: the list of the projects stands beside the terminal too.
  await check('at 800 on the Projects tab no button runs out of the header, with Hand off and Ultracode in it', async () => {
    await page.eval(`window.api.setSessionAssignment('${pay.id}', ${JSON.stringify(quiet.id)}, null).then(() => loadProjects())`);
    await page.click(`#project-viewer .tcard-session[data-session-id="${pay.id}"] .pane-title`, pay.title);
    await page.waitFor('its header', `activeSessionId === '${pay.id}' && ${shown('#terminal-header')}`);
    await size(800);
    await crowd(false);
    await context(100000);
    await sleep(300); // the terminal takes its new size
    const [empty, lines] = [await header(), await rows()];
    await context(420000, { pending: true, ultracode: true });
    for (const all of [false, true]) {
      await crowd(all);
      await sleep(300);
      for (const button of ['#handoff-primary-btn', '#handoff-ultracode-btn', '#header-more-btn']) await page.waitFor(`${button} in the header`, shown(button));
      const full = await header();
      if (Math.abs(full.height - empty.height) > 1) throw new Error(`it grows from ${empty.height} to ${full.height}`);
      same('out of the header or over the title', [full.out, full.over], [[], []]);
      same('the lines of the terminal', await rows(), lines);
      await picture();
    }
    await crowd(false);
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 180000 };
