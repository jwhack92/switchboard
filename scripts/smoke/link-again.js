'use strict';

// "Connect again" (public/link-again.js, link-again.js, mcp-bridge.js): sessions that go on
// while the app is closed, and do not connect to it again by themselves. Called by
// keep-running.js, at its end, with the setting "Keep sessions running" on.

const fs = require('fs');
const path = require('path');
const { sleep } = require('./app');
const { says, screenOf, hasKeyboard, shown } = require('./checks');

const LOST_MS = 30000;  // 20 s after the start the app gives up waiting (RECONNECT_MS in mcp-bridge.js)
const TYPED_MS = 40000; // 8 s of rest, a look every 3 s, and the looks at the answer
const LINE = '/mcp reconnect ide';
const BUTTON = '#link-again-btn';

async function checkLinkAgain({ out, check, picture, start, open, quit, file, servers, pageNow, idle, drafting, working }) {
  const page = () => pageNow();
  const button = async (text, ms) => {
    try { await page().waitFor(`the button to say "${text}"`, `${shown(BUTTON)} && document.querySelector('${BUTTON}').textContent === ${JSON.stringify(text)}`, ms); } catch (err) {
      throw new Error(`${err.message}. It says: ${await page().eval(`[document.querySelector('${BUTTON}').textContent, document.querySelector('${BUTTON}').title].join(': ')`)}`);
    }
  };
  const gone = (ms) => page().waitFor('the button to go', `!(${shown(BUTTON)})`, ms);
  const note = (part) => page().waitFor(`a note with "${part}"`, `document.querySelector('.copy-note')?.textContent.includes(${JSON.stringify(part)})`, 10000);
  const show = async ({ id }) => { await page().eval(`showSession(${JSON.stringify(id)})`); await hasKeyboard(page(), id); };
  /** How often the line stands on the screen: the one from before the restart is still there. */
  const lines = ({ id }) => page().eval(`${screenOf(id)}.split(${JSON.stringify(LINE)}).length`);

  /** What the box of the one with a draft holds. A restart draws the screen again: nothing counts before the draft is there. */
  const DRAFT = 'half a thought';
  const boxOf = ({ id }) => page().eval(`(${screenOf(id)}.split('\\n').findLast((line) => line.startsWith('\u276f ')) || '').trim()`);
  async function keepsDraft(before) {
    const box = await boxOf(drafting), now = await lines(drafting);
    if (box !== `\u276f ${DRAFT}`) throw new Error(`its box holds ${JSON.stringify(box)}`);
    if (now !== before) throw new Error(`the line stands there ${now - 1} times, before ${before - 1}`);
  }

  /** In a window 800 wide its words are whole, and it lies over nothing. */
  async function narrow() {
    try {
      for (const [percent, deviceScaleFactor] of [[100, 1], [200, 2]]) {
        await page().send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor, mobile: false });
        await sleep(300);
        await page().screenshot(path.join(out, `link-again-800-at-${percent}.png`));
        const wrong = await page().eval(`(() => {
          const button = document.querySelector('${BUTTON}');
          const at = button.getBoundingClientRect();
          if (button.scrollWidth > button.clientWidth) return 'its words are cut';
          if (at.right > innerWidth || !button.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2))) return 'it cannot be pressed';
          return [...button.parentElement.children].some((el) => el !== button && el.offsetWidth && el.getBoundingClientRect().left < at.right - 1 && el.getBoundingClientRect().right > at.left + 1 && el.getBoundingClientRect().top < at.bottom && el.getBoundingClientRect().bottom > at.top) ? 'it lies over another button' : '';
        })()`);
        if (wrong) throw new Error(`at ${percent} percent: ${wrong}`);
        await page().click('#header-more-btn', 'the menu of the header');
        await page().waitFor('the menu to have it too', `[...document.querySelectorAll('.ctx-item')].some((el) => el.textContent.trim() === 'Connect again')`);
        await page().screenshot(path.join(out, `link-again-menu-800-at-${percent}.png`));
        await page().escape();
        await page().waitFor('the menu to go', `!document.querySelector('.ctx-item')`);
      }
    } finally { await page().send('Emulation.clearDeviceMetricsOverride'); }
  }

  let isReady = false;
  await check('a session with a link to the app has no button for it, and none comes at once after a restart', async () => {
    await start(1);
    for (const session of [idle, drafting, working]) {
      await open(page(), session);
      await page().typeLine('box');
      await says(page(), session.id, '\u276f');
      await page().typeLine(LINE);
      await says(page(), session.id, 'Reconnected to ide');
      if (await page().eval(shown(BUTTON))) throw new Error('there is a button');
    }
    await page().typeLine('busy');
    await page().waitFor('it to work', `stateForId(${JSON.stringify(working.id)}).state === 'running'`);
    await show(drafting);
    await page().send('Input.insertText', { text: 'half a thought' });
    await says(page(), drafting.id, 'half a thought');
    await quit('Close, sessions go on');
    await start(1);
    await show(idle);
    if (await page().eval(shown(BUTTON))) throw new Error('it says that the link is lost before Claude Code had its time');
    if (Object.keys(servers()).length !== 3) throw new Error(`the servers: ${JSON.stringify(servers())}`);
    isReady = true;
  });
  if (!isReady) return;

  await check('a lost link has a button; when the click brings nothing it says so, and is there again', async () => {
    fs.writeFileSync(file('no-ide'), '');
    await button('Connect again', LOST_MS);
    await picture(page());
    await narrow();
    await page().click(BUTTON, 'Connect again');
    await hasKeyboard(page(), idle.id, 'after the click');
    await button('Connecting\u2026', TYPED_MS);
    await button('Connect again', TYPED_MS);
    await note('Connect again did not work.');
    if (!await page().eval(`/stop the session and open it again/.test(document.querySelector('${BUTTON}').title)`)) throw new Error('its title does not say what is left');
    fs.rmSync(file('no-ide'));
  });

  await check('a click brings the link back, and a diff opens in the app', async () => {
    await page().click(BUTTON, 'Connect again');
    await gone(TYPED_MS);
    await says(page(), idle.id, 'Reconnected to ide');
    await page().typeLine('diff');
    await page().waitFor('the diff', `filePanelState.get(${JSON.stringify(idle.id)})?.tabs.tabs.some((tab) => tab.type === 'diff') && ${shown('#file-panel')}`);
    await picture(page());
  });

  await check('a draft at the prompt stays, and the button says that it waits for it', async () => {
    await show(drafting);
    await says(page(), drafting.id, DRAFT);
    await button('Connect again');
    const before = await lines(drafting);
    await page().click(BUTTON, 'Connect again');
    await note('text in its input box');
    await button('Connects later');
    await picture(page());
    await sleep(6500); // two more looks
    await keepsDraft(before);
    await page().click(BUTTON, 'the button, to take it back');
    await button('Connect again');
  });

  await check('a session that works is not typed into; when its turn has ended it is', async () => {
    await show(working);
    await button('Connect again');
    const before = await lines(working);
    await page().click(BUTTON, 'Connect again');
    await note('until its turn has ended');
    await sleep(6500);
    if (await lines(working) !== before) throw new Error('it was typed into its turn');
    await button('Connects later');
    await page().typeLine('idle');
    await gone(TYPED_MS);
  });

  await check('with the setting on they connect again by themselves, but for the one with a draft', async () => {
    await page().eval('window.api.mergeSetting("global", { connectAgain: true })');
    await page().typeLine('busy'); // so that the quit asks
    await page().waitFor('it to work', `stateForId(${JSON.stringify(working.id)}).state === 'running'`);
    await quit('Close, sessions go on');
    await start(1);
    await show(drafting);
    await says(page(), drafting.id, DRAFT);
    const before = await lines(drafting);
    await show(idle);
    const isLost = `filePanelState.get(${JSON.stringify(idle.id)})?.mcpLost`;
    await page().waitFor('the idle one to have lost its link', `${isLost} === true`, LOST_MS);
    await page().waitFor('it to be back', `${isLost} === false`, TYPED_MS);
    await page().typeLine('diff');
    await page().waitFor('a diff', `filePanelState.get(${JSON.stringify(idle.id)})?.tabs.tabs.some((tab) => tab.type === 'diff')`);
    await show(drafting);
    await button('Connects later');
    await picture(page());
    await keepsDraft(before);
    await show(working);
    await button('Connects later');
  });

  await check('a workflow that goes on after the turn does not hold the line up, though the program says busy', async () => {
    const isBusy = `sessionSignals.get(${JSON.stringify(working.id)})?.busy === true`;
    const before = await lines(working);
    await sleep(6500); // two looks
    if (await lines(working) !== before) throw new Error('it was typed into its turn');
    await page().typeLine('behind');
    await gone(TYPED_MS);
    if (!await page().eval(isBusy)) throw new Error('it does not say busy any more, so this shows nothing');
  });
}

module.exports = { checkLinkAgain };
