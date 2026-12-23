'use strict';

// `npm run smoke -- --ways`: a day with 18 sessions in 8 projects and three windows,
// and the ways between them: six things such a user wants, each done with real mouse and
// key events. For each it says the clicks, the keys, the looks (a place that has to be read
// before the next press), the seconds, and whether the first try was the right one.
// Half a minute, and part of `--all`, where the three that were the longest have to stay short.
// To compare two versions:
//
//   npm run smoke -- --ways [--app <folder of another version>] [--size 1920x1080] [--light]
//
// The other version needs its own node_modules and `npm run bundle:codemirror`. Where a way
// is in one of them only, that one is taken and named.
//
// Seconds: what the app took, measured, and what a hand and an eye take, by the
// Keystroke-Level Model: a key 0.28 s, a press of the mouse 0.2, pointing at something 1.1,
// a hand that goes from one to the other 0.4, a look 1.35.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, choose, openDetails, newWindow, programOf, says, createChecks } = require('./checks');
const { makeTranscript, appendTurn } = require('./transcripts');

const PROJECTS = ['shop-web', 'shop-api', 'billing', 'mobile', 'handbook', 'infra', 'design-kit', 'reports'];
const TREE = 'checkout-speed'; // a worktree of shop-web
const DEEP = 'The login error came from the session cookie: it was set for the wrong domain.';
const idOf = (n) => `${String(n).padStart(8, '0')}-7777-4777-8777-777777777777`;

// name: what the user or Claude Code called it. first: its first message, all there is for one without a name.
const OPEN = [
  ['shop-web', 'Fix the login form on small screens'], ['shop-web', 'Fix the login redirect after a password reset'],
  ['shop-web', null, 'hi, can you look at the log below'], [TREE, 'Make the checkout faster'],
  ['shop-api', 'Fix the login rate limit'], ['shop-api', null, 'continue where we stopped yesterday'],
  ['billing', 'Fix the rounding of invoices'], ['billing', 'Fix the rounding of credit notes'],
  ['mobile', 'Login with a fingerprint'], ['mobile', null, 'the build is red again'],
  ['handbook', 'Write the chapter on releases'], ['handbook', 'Write the chapter on refunds'],
  ['infra', 'Move the staging server'], ['infra', null, 'hi'],
  ['design-kit', 'New colors for buttons'], ['design-kit', 'New icons for the menu'],
  ['reports', 'Weekly report is empty'], ['reports', null, 'look at this please'],
].map(([project, name, first], i) => ({ id: idOf(i + 1), project, name, title: first || name, label: name || first }));
const OLD = Array.from({ length: 60 }, (_, i) => ({ id: idOf(i + 101), project: PROJECTS[i % 8], name: null, title: `Older work ${i + 1}` }));
const by = (label) => OPEN.find((one) => one.label === label);
const COOKIE = by('hi, can you look at the log below');
const HERE = OPEN.slice(0, 6), SECOND = OPEN.slice(6, 12), THIRD = OPEN.slice(12);
// What changed the same files within the hour, and what is not committed at the end of the day.
const SHARED = [[OPEN[0], OPEN[1], 'login.js'], [OPEN[6], OPEN[7], 'round.js']];

const TASKS = by('Weekly report is empty');

const WAIT_MS = 20000;
const COST = { key: 0.28, press: 0.2, point: 1.1, hand: 0.4, look: 1.35 };

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });
  for (const name of PROJECTS) {
    for (const file of ['login.js', 'round.js', 'notes.md', 'index.js']) fs.writeFileSync(path.join(run[name], file), `// ${file} of ${name}\n`);
    git(run[name], 'init', '-q');
    git(run[name], 'add', '.');
    git(run[name], 'commit', '-q', '-m', 'Begin');
  }
  run[TREE] = path.join(run['shop-web'], '.claude', 'worktrees', TREE);
  git(run['shop-web'], 'worktree', 'add', '-q', '-b', TREE, run[TREE]);
  for (const [i, session] of [...OPEN, ...OLD].entries()) {
    const isOld = i >= OPEN.length;
    const cwd = run[session.project];
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(dir, { recursive: true });
    const text = makeTranscript({
      sessionId: session.id, cwd, title: session.title, turns: isOld ? 6 : 3,
      startMs: Date.now() - (isOld ? 30 + i : 5 + i / 20) * 3600 * 1000,
      blocks: session === COOKIE ? [['user', 'And why did it happen?'], ['assistant', [{ type: 'text', text: DEEP }]]] : [],
    });
    const name = session.name ? JSON.stringify({ type: 'ai-title', aiTitle: session.name, sessionId: session.id }) + '\n' : '';
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), text + name);
  }
}

/** The hands and eyes of the user in one task: every press goes through here and is counted. */
function createHands(now = Date.now) {
  let tally;
  let on = 'keys';
  const to = (what) => { if (on !== what) { tally.hand += COST.hand; on = what; } };
  return {
    begin() { tally = { clicks: 0, keys: 0, looks: 0, hand: 0, app: 0, tries: 1, way: '' }; on = 'keys'; },
    /** Presses something, and waits until the app shows what it leads to. */
    async click(page, selector, what, until) {
      to('mouse');
      tally.clicks++;
      tally.hand += COST.point + COST.press;
      await page.click(selector, what);
      await this.see(page, until);
    },
    async key(page, key, how, until) {
      to('keys');
      tally.keys++;
      tally.hand += COST.key;
      await page.key(key, how);
      await this.see(page, until);
    },
    async type(page, text, until) {
      to('keys');
      tally.keys += text.length;
      tally.hand += COST.key * text.length;
      for (const ch of text) await page.key(ch, { code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
      await this.see(page, until);
    },
    /** One press that goes through another function: a line of a menu, a right-click. */
    async press(act, until, page) {
      to('mouse');
      tally.clicks++;
      tally.hand += COST.point + COST.press;
      await act();
      await this.see(page, until);
    },
    async see(page, until) {
      if (!until) return;
      const from = now();
      await page.waitFor(until, until, WAIT_MS);
      tally.app += (now() - from) / 1000;
    },
    look(times = 1) { tally.looks += times; tally.hand += COST.look * times; },
    wrong() { tally.tries++; },
    way(text) { tally.way = text; },
    end: () => ({ ...tally, seconds: tally.hand + tally.app }),
  };
}

const option = (name) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
const CTRL = { modifiers: 2 }, CTRL_SHIFT = { modifiers: 10 };
const letter = (ch, more) => [ch, { code: `Key${ch}`, keyCode: ch.charCodeAt(0), ...more }];

async function runChecks(run, out, results) {
  const appDir = option('--app') && path.resolve(option('--app'));
  const [width, height] = (option('--size') || '1280x800').split('x').map(Number);
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), ...(appDir && { appDir }) });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const hands = createHands();
  const told = [];
  const onScreen = ({ id }) => `sessionOnScreen() === '${id}'`;
  const task = (name, body) => check(name, async () => {
    hands.begin();
    try { await body(); } finally { told.push({ name, ...hands.end() }); }
  });
  const shoot = (name, where = page) => where.screenshot(path.join(out, `way-${name}.png`));
  /** Typed into a session by the window that shows it: main takes it from no other. */
  const send = (session, text) => app.pages[Math.floor(OPEN.indexOf(session) / 6)].eval(`window.api.sendInput('${session.id}', ${JSON.stringify(text)})`);
  const go = async (where, session) => { await where.click(`${row(session)} .session-summary`, session.label); await where.waitFor('it', onScreen(session), WAIT_MS); };

  await check('18 sessions work in 3 windows', async () => {
    [page] = await app.windows(1);
    for (let n = 1; n <= 3; n++) {
      if (n > 1) { await newWindow(app.pages[0]); await app.windows(n); }
      const where = app.pages.at(-1);
      await where.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await where.waitFor('the list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && !!document.querySelector("#older-fold")', WAIT_MS);
      if (process.argv.includes('--light') && n === 1) {
        await where.click('#global-settings-btn', 'Settings');
        await where.waitFor('the settings', shown('#sv-look'));
        await where.eval(`(() => { const el = document.getElementById('sv-look'); el.value = 'light'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await where.eval(`(document.getElementById('sv-save-btn') || document.getElementById('settings-close')).click()`); // also with --app, an older one
        await where.waitFor('them to close', `!(${shown('#settings-viewer')})`);
      }
      await where.eval(`document.querySelector('.older-fold-head.collapsed')?.click(); document.querySelectorAll('.sessions-more-toggle:not(.expanded)').forEach((el) => el.click())`);
      for (const session of [HERE, SECOND, THIRD][n - 1]) await go(where, session);
      await where.eval(`document.querySelector('.older-fold-head:not(.collapsed)')?.click()`);
    }
    for (const session of OPEN) await programOf(run, session.id);
  });
  const [one, two, three] = app.pages;
  if (!three || results.at(-1).outcome !== 'PASS') return;

  await check('they change files, and three finish while nobody looks', async () => {
    for (const [a, b, file] of SHARED) {
      for (const session of [a, b]) appendTurn(run.home, run, session, [path.join(run[session.project], file)], `toolu_${session.id.slice(0, 8)}`, 'done', `I changed ${file}.`);
      fs.appendFileSync(path.join(run[a.project], file), '// changed\n');
    }
    const todos = ['Read the old numbers', 'Find the empty query', 'Write a test'].map((content, i) => ({ content, activeForm: content, status: i ? 'pending' : 'completed' }));
    appendTurn(run.home, run, TASKS, [], 'toolu_none', 'done', 'One of three is done.', todos);
    await one.waitFor('main to know who shares a file', `Object.keys(sessionFilesOverlaps).length === 4`, WAIT_MS);
    // A user of the whole day has them read long ago.
    await one.waitFor('the conversations to be read', `window.api.search('session', 'cookie', false).then((a) => a.coverage === 'whole' && Object.keys(a.passages).length === 1)`, WAIT_MS);
    await shoot('0-day', one);
  });

  // 1. The word is in no name, but it is in five others.
  page = one;
  await task('1 the session with the login error', async () => {
    await go(page, HERE[0]);
    const inList = `[...document.querySelectorAll('.quick-switch-row')].findIndex((el) => el.textContent.includes('login error'))`;
    hands.look();
    await hands.key(page, ...letter('P', CTRL_SHIFT), shown('.quick-switch'));
    await hands.type(page, 'login', `document.querySelectorAll('.quick-switch-row').length > 1`);
    await sleep(700); // what comes a moment later is seen too
    await shoot('1-switcher');
    hands.look();
    const at = await page.eval(inList);
    if (at >= 0) {
      hands.way('switcher');
      const from = await page.eval(`Number(document.querySelector('.quick-switch-input').getAttribute('aria-activedescendant').split('-').pop())`);
      const clicks = at - from > 3; // so many keys, and a hand takes the mouse
      if (clicks) await hands.click(page, `#quick-switch-row-${at}`, 'the row');
      else { for (let i = from; i < at; i++) await hands.key(page, 'ArrowDown', { keyCode: 40 }); await hands.key(page, 'Enter', { keyCode: 13, text: '\r' }); }
    } else {
      hands.way('switcher, then the search box');
      hands.wrong();
      await hands.key(page, 'Escape', { keyCode: 27 });
      await hands.click(page, '#search-input', 'the search box');
      await hands.type(page, 'login', `[...document.querySelectorAll('.session-passage')].some((el) => el.textContent.includes('login error'))`);
      await shoot('1-search');
      hands.look();
      await hands.click(page, `${row(COOKIE)} .session-summary`, 'the row');
    }
    await hands.see(page, onScreen(COOKIE));
    await page.eval(`if (searchInput.value) { document.getElementById('search-clear').click(); }`);
  });

  // 2. Two of the three wait for a word, one with a box of choices.
  const done = OPEN[4], says2 = OPEN[7], asks = OPEN[13];
  await task('2 three finished, two need an answer', async () => {
    await go(page, HERE[0]);
    await page.key(...letter('S', CTRL_SHIFT));
    await page.waitFor('the list', `!!document.querySelector('.wa-view') && !document.querySelector('.wa-count').textContent.startsWith('Looking')`);
    await page.eval(`document.querySelector('.wa-bar button:not([hidden])')?.click()`);
    await page.key(...letter('S', CTRL_SHIFT));
    await sleep(1200);
    for (const session of [done, says2]) await send(session, 'work\r');
    await sleep(2500);
    for (const session of [done, says2]) await send(session, 'rest\r');
    await send(asks, 'permit\r');
    await sleep(500);
    appendTurn(run.home, run, done, [path.join(run[done.project], 'index.js')], 'toolu_done', 'done', 'The limit is per account now.');
    appendTurn(run.home, run, says2, [path.join(run[says2.project], 'round.js')], 'toolu_says', 'done', 'Done for euros. Shall I do the other currencies too?');
    await page.waitFor('the question', `document.getElementById('waiting-count-btn').textContent.startsWith('1 ')`, WAIT_MS);
    await sleep(1500);
    hands.way('Since you were away');
    hands.look();
    const open = () => hands.key(page, ...letter('S', CTRL_SHIFT), `[...document.querySelectorAll('.wa-text')].some((el) => el.textContent.includes('euros'))`);
    await open();
    await shoot('2-away');
    hands.look(3);
    const pick = (session) => page.eval(`(() => { const all = [...document.querySelectorAll('.wa-item')]; const at = all.findIndex((el) => el.querySelector('.wa-name').textContent === ${JSON.stringify(session.label)}); all[at].querySelector('.wa-open').id = 'way-open'; return at; })()`);
    await pick(says2);
    await hands.click(page, '#way-open', 'the one that asks in words');
    const second = two;
    await hands.see(second, onScreen(says2));
    await hands.type(second, 'yes');
    await hands.key(second, 'Enter', { keyCode: 13, text: '\r' });
    hands.look();
    await hands.key(second, ...letter('A', CTRL_SHIFT), `!!document.querySelector('.ao-card')`);
    await shoot('2-needs-you', second);
    hands.look();
    await sleep(700); // sooner than this a key is taken for one that was meant for the terminal (answer-outside.js)
    await hands.key(second, '1', { code: 'Digit1', keyCode: 49, text: '1' }, `document.activeElement.matches('.ao-choice')`);
    await hands.key(second, 'Enter', { keyCode: 13, text: '\r' });
    await says(three, asks.id, 'answered: 1');
  });

  await task('3 which sessions touch the same files', async () => {
    page = one;
    await go(page, HERE[2]);
    hands.look();
    const marked = `[...document.querySelectorAll('.session-item .session-shared')].map((el) => el.closest('.session-item').dataset.sessionId)`;
    const found = new Set(await page.eval(marked));
    if (found.size) {
      hands.way('the marks in the list');
      hands.look(found.size / 2); // each pair is named once
    } else {
      hands.way('through all sessions, the header of each');
      for (const [i, where] of app.pages.entries()) {
        if (i) await hands.press(() => {}, null, where); // a click into the next window
        for (let n = 0; n < 6; n++) {
          await hands.key(where, ']', { code: 'BracketRight', keyCode: 221, ...CTRL_SHIFT });
          await sleep(250);
          hands.look();
          const id = await where.eval(`document.getElementById('session-files-note')?.hidden === false ? sessionOnScreen() : null`);
          if (id) found.add(id);
        }
      }
    }
    await shoot('3-shared', one);
    const wanted = SHARED.flatMap(([a, b]) => [a.id, b.id]).sort().join();
    if ([...found].sort().join() !== wanted) throw new Error(`found ${[...found].map((id) => id.slice(6, 8))}`);
  });

  await task('4 back to the one before the last, and the one before that', async () => {
    page = one;
    const [first, second, third] = [HERE[4], HERE[1], HERE[3]];
    for (const session of [first, second, third]) { await go(page, session); await sleep(600); }
    await page.eval(`openSessions.get('${third.id}').terminal.focus()`);
    hands.look();
    // The key of Back is the program's in a terminal: the first try types into it.
    hands.way('Alt+Left goes to the program; F6 first, then Alt+Left');
    await hands.key(page, 'ArrowLeft', { keyCode: 37, modifiers: 1 });
    await sleep(600);
    hands.look();
    if (await page.eval(onScreen(third))) hands.wrong();
    await hands.key(page, 'F6', { keyCode: 117 });
    await hands.key(page, 'ArrowLeft', { keyCode: 37, modifiers: 1 }, onScreen(second));
    hands.look();
    await sleep(600);
    if (await page.eval(`document.activeElement.matches('.xterm-helper-textarea')`)) await hands.key(page, 'F6', { keyCode: 117 });
    await hands.key(page, 'ArrowLeft', { keyCode: 37, modifiers: 1 }, onScreen(first));
  });

  await task('5 a session of another window here, and back', async () => {
    page = one;
    const guest = SECOND[4];
    hands.way('a click on its row, then its handle');
    hands.look();
    await hands.click(page, `${row(guest)} .session-summary`, 'the row', onScreen(guest));
    hands.look();
    await sleep(500);
    const at = await page.pointAt(`${row(guest)} .session-drag-handle`);
    await hands.press(async () => { for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'right', clickCount: 1 }); },
      `!!document.querySelector('.session-move-menu-item')`, page);
    await shoot('5-windows');
    hands.look(2);
    const lines = await page.eval(`[...document.querySelectorAll('.session-move-menu-item')].map((el) => el.textContent)`);
    console.log(`     the windows in the menu: ${lines.join(' | ')}`);
    const label = await two.eval(`document.title.replace(/ \\u2013 Switchboard.*$/, '')`);
    await page.eval(`[...document.querySelectorAll('.session-move-menu-item')].find((el) => el.textContent.startsWith(${JSON.stringify(label)})).id = 'way-back'`);
    await hands.click(page, '#way-back', 'the window it came from');
    await hands.see(two, onScreen(guest));
  });

  await task('6 the end of the day: what can be closed', async () => {
    page = one;
    hands.look();
    await hands.click(page, '#process-view-btn', 'Processes', `document.querySelectorAll('.process-view-item').length === 18`);
    await sleep(1500);
    await page.waitFor('what is left of each to be known', `![...document.querySelectorAll('.process-view-left')].some((el) => el.textContent.startsWith('Looking'))`, 30000); // a slow Git
    await shoot('6-processes');
    if (await page.eval(`!!document.querySelector('.process-view-item .process-view-left')`)) {
      const open = await page.eval(`Object.fromEntries([...document.querySelectorAll('.process-view-item')].map((el) => [el.querySelector('.process-view-name').textContent, el.querySelector('.process-view-left').textContent]))`);
      const wanted = { [TASKS.label]: '2 of 3 tasks open', [OPEN[0].label]: '1 file not committed', [OPEN[7].label]: '1 file not committed', [OPEN[10].label]: 'Nothing found' };
      for (const [name, text] of Object.entries(wanted)) if (open[name] !== text) throw new Error(`"${name}" says ${open[name]}, not ${text}`);
      hands.way('Processes, one column');
      hands.look(3);
    } else {
      // Whether it rests is in the list, what is not committed only on the page of each session.
      hands.way('the page "Work of this session" of each');
      hands.wrong();
      await hands.key(page, 'Escape', { keyCode: 27 });
      for (const [i, where] of app.pages.entries()) {
        if (i) await hands.press(() => {}, null, where);
        for (let n = 0; n < 6; n++) {
          await hands.key(where, ']', { code: 'BracketRight', keyCode: 221, ...CTRL_SHIFT });
          await sleep(200);
          await hands.click(where, '#header-more-btn', 'More', `!!document.querySelector('.ctx-menu')`);
          await hands.press(() => choose(where, 'Work of this session'), `!!document.querySelector('.wp-view') && !document.querySelector('.wp-where').textContent.startsWith('Reading')`, where);
          hands.look();
          if (!i && !n) { await sleep(800); await shoot('6-work'); }
          await hands.key(where, 'Escape', { keyCode: 27 }, `!document.querySelector('.wp-view')`);
        }
      }
    }
    await picture();
  });

  // The ways this version has to have: a wrong script tag or call would only make them longer.
  if (!appDir) {
    await check('the count of shared files leads to the next of them, and the card says with whom', async () => {
      await page.escape();
      await page.eval('sidebarContent.scrollTop = 0');
      const jumped = `document.querySelector('.session-item.jumped')?.dataset.sessionId`;
      const at = [];
      for (let i = 0; i < 2; i++) {
        await page.click('#sidebar-countline [data-part="shared"]', 'the count');
        at.push(await page.waitFor('the row it leads to', `(() => { const id = ${jumped}; return id !== ${JSON.stringify(at[0] || '')} && id; })()`));
      }
      if (at.join() !== [OPEN[0].id, OPEN[1].id].join()) throw new Error(`it led to ${at.join()}`);
      await openDetails(page, OPEN[0]);
      await page.waitFor('the card', `(() => { const card = document.getElementById('sidebar-details-card'); return !card.hidden && card.textContent.includes('login.js: also \u201c${OPEN[1].label}\u201d'); })()`);
      await picture();
    });
    await check('the word, the shared files and what is open are found at the first try', () => {
      const long = told.filter((t) => /^[136] /.test(t.name) && (t.tries > 1 || t.clicks > 1));
      if (long.length) throw new Error(long.map((t) => `${t.name}: ${t.way}, ${t.clicks} clicks`).join(' | '));
    });
  }

  console.log(`\n${'task'.padEnd(58)}clicks  keys looks seconds  right at first  way`);
  for (const t of told) console.log(`${t.name.padEnd(58)}${String(t.clicks).padStart(6)}${String(t.keys).padStart(6)}${String(t.looks).padStart(6)}${t.seconds.toFixed(1).padStart(8)}  ${(t.tries === 1 ? 'yes' : 'no').padEnd(16)}${t.way}`);
  console.log('');
}

module.exports = { projects: Object.fromEntries(PROJECTS.map((name) => [name, name])), fill, runChecks, createHands, totalMs: 240000 };
