'use strict';

// Part of the second set (more.js): the name of a session keeps room in its row, whatever tag
// stands beside it, at every width of the sidebar and with the buttons under the pointer.

const { row } = require('./checks');

const WIDTHS = [185, 215, 264, 300, 345, 430];
const TAGS = {
  'no tag': { state: 'idle' },
  'a limit of tomorrow': { state: 'idle', limitText: 'limit until tomorrow 12:33 AM' },
  'one that goes on tomorrow': { state: 'idle', limitText: 'goes on tomorrow 12:33 AM', goesOn: true },
  'set aside until a date': { state: 'aside', aside: { untilMs: 1 }, asideText: 'until Sep 20, 12:33 AM' },
  'a long turn': { state: 'long', longMinutes: 1234 },
  'agents': { state: 'running', agents: 12 },
  'an error': { state: 'error', word: 'exited sig SIGTERM' },
  'a question': { state: 'attention' },
  'text not sent': { state: 'idle', unsent: true },
};

/** What is wrong with the room in a row, at each width and with each tag: texts. The pointer is on the row or not, as it is. withMarks: three symbols behind the name, and a file it shares. */
const measure = (session, withMarks) => `(() => {
  const item = document.querySelector(${JSON.stringify(row(session))}), sidebar = document.getElementById('sidebar'), was = sidebar.style.width, wrong = [];
  const name = item.querySelector('.session-summary'), line = item.querySelector('.session-row');
  const marks = item.querySelector('.session-marks'), had = [...marks.children], added = [];
  let ownShared = null;
  if (${!!withMarks}) {
    added.push(buildMark('session-pin', '', ICONS.pin(12)), buildMark('session-mute', '', ICONS.speakerMuted(12)), buildMark('session-unopened', '', UNOPENED_MARK + '<span class="mark-label">failed to start</span>'));
    marks.replaceChildren(...added);
    const shared = Object.assign(document.createElement('span'), { className: 'session-shared', textContent: 'README-of-the-harbor.md' });
    ownShared = item.querySelector('.session-shared'); // a row names one file, never two
    ownShared?.remove();
    item.querySelector('.session-data').before(shared);
    added.push(shared);
  }
  try {
    for (const width of ${JSON.stringify(WIDTHS)}) for (const [what, st] of Object.entries(${JSON.stringify(TAGS)})) {
      sidebar.style.width = width + 'px';
      showSessionState(item, st);
      const { right } = line.getBoundingClientRect(), has = name.getBoundingClientRect().width;
      const needs = width < 200 ? 32 : width < 240 ? 45 : width < 300 && added.length ? 55 : 72;
      if (has < needs - 0.5) wrong.push(width + ' wide, ' + what + ': ' + Math.round(has) + ' for the name');
      for (const el of line.querySelectorAll('.session-actions button, .session-time, .session-pill')) {
        const box = el.getBoundingClientRect();
        // The buttons have room of their own around them: at the narrowest the last one stands 2 over the edge.
        if (box.width && box.right > right + 2.5) wrong.push(width + ' wide, ' + what + ': ' + (el.title || el.className) + ' stands ' + Math.round(box.right - right) + ' out of the row');
      }
      const pill = line.querySelector('.session-pill'), word = pill.querySelector('.pill-text'), { borderLeftColor: edge, borderLeftWidth: thick } = getComputedStyle(pill);
      if (word?.getClientRects().length && parseFloat(thick) && !/, 0\\)$|^transparent$/.test(edge) && word.getBoundingClientRect().left - pill.getBoundingClientRect().left < 4) wrong.push(width + ' wide, ' + what + ': the word touches the edge of its tag');
      // Those that wrapped out of sight stand below the row's line.
      const symbols = [...marks.querySelectorAll('svg')].map((el) => el.getBoundingClientRect()).filter((box) => box.width && box.top < marks.getBoundingClientRect().bottom);
      [name.getBoundingClientRect(), ...symbols].forEach((box, i, all) => { if (i && box.left < all[i - 1].right - 0.5) wrong.push(width + ' wide, ' + what + ': symbol ' + i + ' lies under what follows'); });
    }
  } finally {
    sidebar.style.width = was;
    for (const el of added) el.remove();
    if (ownShared) item.querySelector('.session-data').before(ownShared);
    if (added.length) marks.replaceChildren(...had);
    showSessionState(item, stateForId(item.dataset.sessionId));
  }
  return { wrong, buttons: item.querySelector('.session-actions').checkVisibility() };
})()`;

/** session: one that runs and is not on screen, so that its row has all the buttons there are. */
async function checkNameRoom(page, session) {
  const at = await page.pointAt(`${row(session)} .session-state`, `the row of "${session.title}"`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
  await page.waitFor('its buttons', `document.querySelector(${JSON.stringify(`${row(session)} .session-actions`)}).checkVisibility()`);
  const both = async () => {
    const [plain, marked] = [await page.eval(measure(session)), await page.eval(measure(session, true))];
    return { buttons: plain.buttons && marked.buttons, wrong: [...plain.wrong, ...marked.wrong.map((text) => `with marks, ${text}`)] };
  };
  const under = await both();
  if (!under.buttons) throw new Error('the buttons went while it was measured');
  const x = await page.eval('innerWidth - 5');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: 300 });
  await page.waitFor('its buttons to go', `!document.querySelector(${JSON.stringify(`${row(session)} .session-actions`)}).checkVisibility()`);
  const rest = await both();
  const wrong = [...under.wrong.map((text) => `under the pointer, ${text}`), ...rest.wrong];
  if (wrong.length) throw new Error(`${wrong.length} times wrong: ${wrong.slice(0, 6).join('; ')}`);
}

module.exports = { checkNameRoom, measure };
