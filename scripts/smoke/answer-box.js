'use strict';

// A set of its own with `--all`: the small window with what waits for the user
// (answer-box.js), opened by its key while another program is in front. The system's
// part is outside-recorder.js: no real key is taken. Alone: npm run smoke -- --answer-box

const fs = require('fs');
const path = require('path');
const { App, Page, waitFor, sleep } = require('./app');
const { row, openOlder, screenOf, says, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const TITLES = ['Ask about the buoy', 'Count the ropes', 'Trim the wick', 'Paint the pier', 'Mend the nets', 'Read the tide table', 'Sort the flags', 'Oil the winch',
  'Find out why the light on the far end of the northern pier goes out in the second half of every night with an easterly wind'];
const SESSIONS = TITLES.map((title, i) => ({ id: `f${i + 1}111111-1111-4111-8111-111111111111`, project: i % 2 ? 'lighthouse' : 'harbor', title }));
const KEY = 'Ctrl+Alt+K';
const QUIET_MS = 650;  // QUIET_MS of public/answer-box.js and SETTLE_MS of question-card.js, and a bit
const OPENS_MS = 200;  // the most between the key and the window

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in says there that it asks
  for (const session of SESSIONS) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs: Date.now() - 3600000 }));
  }
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let box = null;
  const dir = path.join(run.home, 'outside');
  fs.mkdirSync(dir);
  const outside = () => { try { return fs.readFileSync(path.join(dir, 'log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)); } catch { return []; } };
  const last = (...kinds) => outside().filter(({ what }) => kinds.includes(what)).at(-1);
  const act = (name, text = '') => { fs.writeFileSync(path.join(dir, `${name}.part`), text); fs.renameSync(path.join(dir, `${name}.part`), path.join(dir, name)); };
  const { check } = createChecks({ run, out, results, on: () => ({ app, page }) });

  const boxTarget = async () => (await (await fetch(`http://127.0.0.1:${app.port}/json/list`, { signal: AbortSignal.timeout(2000) })).json()).find((t) => t.url.endsWith('/public/answer-box.html'));
  const isShown = () => last('box-shown', 'box-hidden')?.what === 'box-shown';
  /** Presses the key with another program in front, and says how long the window took. */
  const press = async () => {
    act('away');
    await sleep(900); // sooner it is taken for the key held down
    const before = outside().filter(({ what }) => what === 'box-shown').length;
    act('key', KEY);
    await waitFor('the small window', () => outside().filter(({ what }) => what === 'box-shown').length > before);
    const took = last('box-shown').at - last('pressed').at;
    box ||= await new Page(await boxTarget(), (text) => app.errors.push(text)).open();
    return took;
  };
  const gone = (when) => waitFor(`the small window to go ${when}`, () => !isShown());
  const state = () => box.eval(`({ count: document.getElementById('count').textContent, name: document.querySelector('.ab-name')?.textContent || '', text: document.querySelector('.ab-text')?.textContent || '',
    says: document.getElementById('says').textContent, choices: [...document.querySelectorAll('.ao-choice')].map((b) => b.textContent), none: document.body.classList.contains('ab-none') ? document.getElementById('card-place').textContent : '',
    keyboard: document.activeElement.className || document.activeElement.id })`);
  const until = async (what, holds, ms = 8000) => {
    let now;
    try { await waitFor(what, async () => { now = await state(); return holds(now); }, ms); } catch (err) { throw new Error(`${err.message}: ${JSON.stringify(now)}`); }
    return now;
  };
  const digit = (n) => box.key(String(n), { code: `Digit${n}`, keyCode: 48 + n, text: String(n) });
  const open = async (session, lines) => {
    await page.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
    if (!known.has(session.id)) await says(page, session.id, 'stand-in ready'); // later its screen may show something else
    known.add(session.id);
    await hasKeyboard(page, session.id);
    for (const line of lines) await page.typeLine(line);
  };
  const known = new Set();
  const heard = (session, text) => says(page, session.id, text);
  /** As it is, and as on a screen of 200 percent. What stands out of the window is a fault. */
  const pictures = async (name) => {
    for (const scale of [1, 2]) {
      const size = await box.eval('({ width: innerWidth, height: innerHeight })');
      await box.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: scale, mobile: false });
      try {
        const cut = await box.eval('[...document.querySelectorAll("button, textarea, .ab-text")].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth || b.left < 0); }).length');
        if (cut) throw new Error(`${cut} parts stand out of the small window (${name})`);
        await box.screenshot(path.join(out, `answer-box-${name}-${scale * 100}.png`));
      } finally { await box.send('Emulation.clearDeviceMetricsOverride'); }
    }
  };

  await check('the app starts for the small window, which is not made', async () => {
    app = run.app = new App({ env: { ...run.env, SMOKE_OUTSIDE: dir }, userData: run.userData, logFile: path.join(out, 'app.log'), extraArgs: ['-r', path.join(__dirname, 'outside-recorder.js')] });
    [page] = await app.windows(1);
    await openOlder(page);
    await page.eval(`window.api.mergeSetting('global', { answerKey: ${JSON.stringify(KEY)} })`);
    await waitFor('the key to be taken', () => last('key')?.key === KEY);
    if (await boxTarget()) throw new Error('it is there before anybody wants it');
  });
  if (results.at(-1).outcome !== 'PASS') return;

  let firstMs = 0;
  await check('with nothing waiting the small window says so and goes by itself; it is no window of the app', async () => {
    firstMs = await press();
    const now = await until('that nothing waits', ({ none }) => none);
    if (now.none !== 'Nothing waits for you.') throw new Error(now.none);
    await pictures('none');
    if ((await page.eval('window.api.listWindows ? window.api.listWindows() : null'))?.length > 1) throw new Error('it is in the list of windows');
    await gone('by itself');
    if (last('back', 'front').what !== 'back') throw new Error('the keyboard did not go back');
  });

  const [first, , finished] = SESSIONS;
  await check('a key pressed for the program before answers nothing; a number and Enter do, and the next question follows', async () => {
    await open(first, ['permit twice']);
    await heard(first, 'Do you want to proceed?');
    const took = await press();
    console.log(`     the small window came ${firstMs} ms after the key the first time, ${took} ms the second`);
    // As one who types on: 1 and Enter, faster than anybody could have read it.
    for (let i = 0; i < 3; i += 1) { await digit(1); await box.enter(); await box.key('Tab', { keyCode: 9 }); }
    let now = await until('the question', ({ choices }) => choices.length === 3);
    if (!now.text.includes('curl --') || !now.keyboard.includes('ab-card') || now.name !== first.title) throw new Error(`it shows ${JSON.stringify(now)}`);
    if ((await page.eval(screenOf(first.id))).includes('Which color')) throw new Error('a key typed too early answered');
    await pictures('one');
    await sleep(QUIET_MS);
    await digit(1);
    await box.waitFor('the keyboard on the first answer', `document.activeElement.dataset.n === '1'`);
    await box.enter();
    await heard(first, 'Which color');
    now = await until('its next question', ({ text }) => text.includes('Which color'));
    await sleep(QUIET_MS);
    await digit(2);
    await box.enter();
    await heard(first, 'answered: 1 2');
    // On a busy computer its turn can have ended before anybody looked.
    const hasFinished = ({ name, keyboard }) => name === first.title && keyboard.includes('ab-field');
    now = await until('that nothing else waits', (at) => at.none || hasFinished(at));
    if (now.none && !now.none.includes('Sent: 2. Blue')) throw new Error(`it says ${now.none}`);
    // Its turn ends before the window has gone: then that is what waits, and it stays.
    await until('that it has finished', hasFinished);
    await sleep(QUIET_MS); // sooner the click could be meant for what stood there before
    await box.click('#seen', 'Mark as read');
    await until('that nothing waits', ({ none }) => none);
    await gone('after the last one');
  });

  await check('a finished session gets the next message, but not with text at its prompt; Escape keeps what was typed', async () => {
    await open(finished, ['box', 'turns', 'the wick is short']);
    await heard(finished, 'the wick is short');
    await open(SESSIONS[1], []); // or it counts as looked at
    await page.typeLine('permit');
    await heard(SESSIONS[1], 'Do you want to proceed?');
    await page.eval(`window.api.sendInput(${JSON.stringify(finished.id)}, 'a draft')`);
    await sleep(2500); // the turn ends
    await press();
    let now = await state();
    if (now.name !== finished.title) { await sleep(QUIET_MS); await box.key('PageDown', { keyCode: 34 }); }
    now = await until('what it said', ({ name, text }) => name === finished.title && text.includes('the wick is short'));
    if (!now.keyboard.includes('ab-field')) throw new Error(`the keyboard is on ${now.keyboard}`);
    await sleep(QUIET_MS);
    // A message begins, and its session works again before it is sent: the text stays where it is, and goes nowhere.
    await box.send('Input.insertText', { text: 'Cut it' });
    await page.eval(`window.api.sendInput(${JSON.stringify(finished.id)}, '\\r')`);
    await box.waitFor('that it no longer waits', `document.querySelector('.ab-hint').textContent.includes('Your text stays here')`, 8000);
    await pictures('left');
    await box.send('Input.insertText', { text: ' at' });
    if (await box.eval(`document.activeElement.value`) !== 'Cut it at' || (await state()).name !== finished.title) throw new Error(`the text is gone: ${JSON.stringify(await state())}`);
    await until('its next turn to end', ({ text, name }) => name === finished.title && text.includes('a draft'), 12000);
    if (await box.eval(`document.activeElement.value`) !== 'Cut it at') throw new Error('the text did not stay over the end of the turn');
    await page.eval(`window.api.sendInput(${JSON.stringify(finished.id)}, 'a draft')`);
    await sleep(QUIET_MS);
    await box.send('Input.insertText', { text: ' the top' });
    await pictures('finished');
    await box.enter();
    now = await until('why it is not sent', ({ says: said }) => said.startsWith('Not sent.') && said.includes('text at the prompt'));
    await pictures('refused');
    const left = await page.eval(`window.api.nextMessages('list', ${JSON.stringify(finished.id)})`);
    if (left.items.length || left.paused) throw new Error(`it stays in the list: ${JSON.stringify(left)}`);
    await box.escape();
    await box.key('Escape', { keyCode: 27 });
    await gone('at Escape');
    await page.eval(`window.api.sendInput(${JSON.stringify(finished.id)}, '\\r')`);
    await sleep(3000);
    await press();
    now = await state();
    if (now.name !== finished.title) { await sleep(QUIET_MS); await box.key('PageDown', { keyCode: 34 }); }
    await box.waitFor('the text from before', `document.querySelector('.ab-field')?.value === 'Cut it at the top'`);
    await sleep(QUIET_MS);
    await box.enter();
    await heard(finished, 'Cut it at the top');
    await until('the other one', ({ name }) => name === SESSIONS[1].title);
    await box.key('Escape', { keyCode: 27 });
    await gone('at Escape');
  });

  await check('nine wait: the oldest first, one after the other, and one that cannot be answered here leads to its session', async () => {
    for (const [i, session] of SESSIONS.entries()) if (i !== 1 && session !== finished) await open(session, [i === 3 ? 'permit long' : i === 4 ? 'permit many' : 'permit']);
    await sleep(1000); // the end of its last turn says that it is idle
    await open(finished, ['plain', 'permit']);
    await waitFor('nine to wait', () => page.eval(`document.getElementById('waiting-count-btn').textContent === '9 need you'`));
    // The best of three: a runner that does something else meanwhile is no fault of the window.
    const took = [await press()];
    while (Math.min(...took) > OPENS_MS && took.length < 3) {
      await box.key('Escape', { keyCode: 27 });
      await gone('at Escape');
      took.push(await press());
    }
    console.log(`     with nine waiting it came after ${took.join(', ')} ms`);
    if (Math.min(...took) > OPENS_MS) throw new Error(`it took ${took} ms`);
    let now = await until('nine', ({ count, choices }) => count === '1 of 9 waiting' && choices.length === 3);
    if (now.name !== SESSIONS[1].title) throw new Error(`the first is ${now.name}`);
    await pictures('nine');
    const seen = [];
    let long = false;
    for (let i = 0; i < 9; i += 1) {
      now = await until('the question', ({ text }) => text && !text.startsWith('Reading'));
      seen.push(now.name);
      if (now.name === SESSIONS[3].title) await pictures('long-question');
      if (now.name === SESSIONS[4].title) await pictures('many-answers');
      if (now.name.startsWith(SESSIONS[8].title.slice(0, 80))) { await pictures('long-name'); long = true; }
      await sleep(QUIET_MS);
      await box.key('PageDown', { keyCode: 34 });
    }
    if (new Set(seen).size !== 9 || !long) throw new Error(`it went through ${seen}`);
    while ((await state()).name !== SESSIONS[3].title) { await sleep(QUIET_MS); await box.key('PageDown', { keyCode: 34 }); await sleep(100); }
    await box.click('#open', 'Open the session');
    await gone('for the session');
    await hasKeyboard(page, SESSIONS[3].id, 'after Open the session');
  });

  await check('the text size of the app makes the small window larger, and all of it is there', async () => {
    try {
      await page.eval(`window.api.mergeSetting('global', { uiScale: 1.25 })`);
      await waitFor('the size in the page', async () => Math.abs(await page.eval('window.api.getZoomFactor()') - 1.25) < 0.01);
      await press();
      await until('the question', ({ choices }) => choices.length > 1);
      const { width } = last('box-shown');
      const inside = await box.eval('innerWidth');
      const zoom = width / inside;
      const cut = await box.eval('document.querySelector(".ab-foot").getBoundingClientRect().bottom - innerHeight');
      if (cut > 1 || Math.abs(inside - 560) > 2 || (zoom < 1.2 || zoom > 1.3)) throw new Error(`the window is ${width} wide, its page ${inside}, and ${cut} of it are cut off`);
      await box.key('Escape', { keyCode: 27 });
      await gone('at Escape');
    } finally { await page.eval(`window.api.mergeSetting('global', { uiScale: 1 })`); }
  });

  await check('the app ends with its last window, though the small one was used', async () => {
    box.ws.terminate();
    box = null;
    await page.eval(`window.api.mergeSetting('global', { askBeforeQuit: false })`);
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 20000);
    if (app.exit.code !== 0) throw new Error(`it ended with ${JSON.stringify(app.exit)}`);
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 150000 };
