'use strict';
// Part of the second set (more.js): the browser leaves out rows and cards that nobody sees, or
// they get another place. What it takes for the height of a found row out of view must be the
// height it has, or the scrollbar jumps; and the card with the keyboard stays in view.

/** The found rows, with one to three lines, in a narrow and a wide sidebar, with and without the folder in the row. */
async function checkFoundRows({ page, picture }) {
  const before = await page.eval('({ group: ListViews.now().group, width: document.getElementById("sidebar").style.width })');
  try {
    await page.fill('#search-input', 'answer', 'the search field');
    await page.waitFor('rows with a line', '!!document.querySelector("#sidebar-content .session-item.has-passage")');
    for (const group of ['folder', 'none']) {
      for (const width of [190, 270, 420]) {
        const wrong = await page.eval(`(async () => {
          document.getElementById('sidebar').style.width = '${width}px';
          ListViews.choose({ group: '${group}' });
          await new Promise((done) => setTimeout(done, 50));
          const found = document.querySelector('#sidebar-content .session-item.has-passage');
          return [1, 2, 3].flatMap((lines) => {
            const row = found.cloneNode(true); // a new one: of the other the browser remembers the height
            row.removeAttribute('id');
            const line = row.querySelector('.session-passage');
            row.querySelectorAll('.session-passage').forEach((el) => el.remove());
            for (let i = 0; i < lines; i++) row.append(line.cloneNode(true));
            row.style.contentVisibility = 'hidden'; // as out of view
            found.after(row);
            const unseen = row.getBoundingClientRect().height;
            row.style.contentVisibility = 'visible';
            const seen = row.getBoundingClientRect().height;
            row.remove();
            return Math.abs(unseen - seen) < 0.5 ? [] : [lines + ' lines: ' + unseen + ' out of view, ' + seen + ' in view'];
          });
        })()`);
        if (wrong.length) throw new Error(`grouped by ${group}, ${width} wide, ${wrong.join('; ')}`);
        if (group === 'none' && width === 270) await picture();
      }
    }
  } finally {
    await page.eval(`(() => { document.getElementById('sidebar').style.width = ${JSON.stringify(before.width)}; ListViews.choose({ group: ${JSON.stringify(before.group)} }); clearSearch(); })()`);
  }
}

/** The grid is open. In a narrow window its cards stand below each other, and the last one had been in view. */
async function checkGridPlace({ page, waitFor }) {
  const resize = (width) => page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  const columns = (is) => page.waitFor(`the grid to have ${is} column`, `getComputedStyle(terminalsEl).gridTemplateColumns.split(' ').length ${is}`);
  try {
    await resize(2400);
    await columns('> 1');
    await page.eval(`focusGridCard([...terminalsEl.querySelectorAll('.grid-card')].at(-1).dataset.sessionId)`);
    const seen = () => page.eval(`isCardSeen(terminalsEl.querySelector('.grid-card.focused'))`);
    await waitFor('the last card to be in view', seen);
    await resize(900);
    await columns('=== 1');
    await waitFor('the card with the keyboard to be in view still', seen);
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
}

module.exports = { checkFoundRows, checkGridPlace };
