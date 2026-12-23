'use strict';
// Part of the second set (more.js): a click does what its look promises. A second one takes
// the first back, a hit opens where it stands, and a look at something leaves the keyboard,
// the scroll place and typed text alone.

const fs = require('fs');
const path = require('path');
const { shown, hasKeyboard } = require('./checks');

const BOATS = Array.from({ length: 80 }, (_, i) => `Boat ${i + 1}.\n`).join('\n');

/** harbor: the folder of `session`, a repository. */
async function checkExpected({ page, run, harbor, session, open, tab, picture }) {
  const code = path.join(harbor, 'crane.js');
  const plan = path.join(run.home, '.claude', 'plans', 'crane.md');
  fs.writeFileSync(code, Array.from({ length: 40 }, (_, i) => `const crane${i + 1} = ${i + 1};`).join('\n'));
  fs.mkdirSync(path.dirname(plan), { recursive: true });
  fs.writeFileSync(plan, `# Build a crane\n\n${BOATS}\nThe periwinkle stands here.\n\n${BOATS}`);
  const menu = '!!document.querySelector(".ctx-menu")';
  const settings = shown('#settings-viewer');
  const size = 'document.getElementById("sv-terminal-font-size").value';
  try {
    await open(session);

    // The button of a menu closes it again, and the terminal has the keyboard as before.
    for (const button of ['#view-menu-btn', '#header-more-btn']) {
      await page.click(button);
      await page.waitFor(`the menu of ${button}`, menu);
      await page.click(button);
      await page.waitFor('it to be closed by the second click', `!(${menu})`);
      await hasKeyboard(page, session.id, 'after the menu');
    }

    // A file named in the terminal is shown, and the next words still go to the session.
    await page.send('Input.insertText', { text: 'look at crane.js:30 now' });
    await page.enter();
    const place = await page.waitFor('the name in the terminal', `(() => {
      const { terminal } = openSessions.get(${JSON.stringify(session.id)}), buffer = terminal.buffer.active;
      const box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
      for (let y = buffer.length - 1; y >= buffer.viewportY; y--) {
        const x = buffer.getLine(y).translateToString(true).indexOf('crane.js:30');
        if (x >= 0) return { x: box.left + (x + 3.5) * box.width / terminal.cols, y: box.top + (y - buffer.viewportY + 0.5) * box.height / terminal.rows };
      }
    })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: place.x - 8, y: place.y });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...place });
    await page.waitFor('the name to be a link', 'document.querySelector(".terminal-link-tooltip")?.textContent.includes("crane.js:30")');
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...place, button: 'left', clickCount: 1 });
    await page.waitFor('its line', "document.querySelector('#file-panel-viewer .cm-activeLine')?.textContent === 'const crane30 = 30;'");
    await hasKeyboard(page, session.id, 'beside the file');
    await picture();
    await page.click('.fp-files-btn', 'Files');
    await page.waitFor('the panel to go', '!document.getElementById("file-panel").classList.contains("open")');
    await hasKeyboard(page, session.id, 'after the panel');

    // The gear: typed text is there again after a look at the session, a second press closes.
    await page.click('#global-settings-btn', 'the gear');
    await page.waitFor('the settings', `(${settings}) && !!document.querySelector('.settings-group-btn') && document.getElementById('settings-viewer').contains(document.activeElement)`);
    const before = await page.eval(size);
    await page.eval(`(() => { const el = document.getElementById('sv-terminal-font-size'); el.value = '17'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await tab('sessions');
    await page.waitFor('the session, though its tab was open already', `!(${settings}) && (${shown('#terminals')})`);
    await page.click('#global-settings-btn', 'the gear');
    await page.waitFor('what was typed', `(${settings}) && ${size} === '17'`);
    await page.eval(`(() => { const el = document.getElementById('sv-terminal-font-size'); el.value = ${JSON.stringify(before)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.click('#global-settings-btn', 'the gear');
    await page.waitFor('the second press to close them', `!(${settings})`);

    // A part of Help in which the search found nothing has no button that leads nowhere.
    await page.click('#help-btn', 'Help');
    await page.fill('.help-search', 'worktree', 'the search of Help');
    await page.waitFor('the buttons of the parts', `[...document.querySelectorAll('.help-jump')].every((el, i) => el.hidden === document.querySelectorAll('.help-part')[i].hidden) && !!document.querySelector('.help-jump[hidden]')`);
    await page.escape();
    await page.escape();

    // A plan that was found opens where the word stands.
    await tab('plans');
    await page.waitFor('the plan', `document.getElementById('plans-content').textContent.includes('Build a crane')`);
    await page.fill('#search-input', 'periwinkle', 'the search');
    await page.click('#plans-content .search-line', 'the line that was found');
    await page.waitFor('the word in view', `(() => {
      const line = [...document.querySelectorAll('#plan-viewer .cm-line, #plan-viewer .markdown-preview p')].find((el) => el.offsetParent && el.textContent.includes('periwinkle'));
      const at = line?.getBoundingClientRect(), view = document.getElementById('plan-viewer').getBoundingClientRect();
      return !!at && at.top > view.top && at.bottom < view.bottom;
    })()`);
    await picture();
  } finally {
    await page.eval('clearSearch()').catch(() => {});
    await tab('sessions').catch(() => {});
    for (const file of [code, plan]) fs.rmSync(file, { force: true });
  }
}

module.exports = { checkExpected };
