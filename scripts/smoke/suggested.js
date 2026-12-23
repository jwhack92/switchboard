'use strict';

// A command Claude suggests: the link in the terminal, the button in the message
// history and the quick switcher. Called by more.js, in its app, with a session
// that shows an input box (claude-standin.js).

const { shown, viewMessages, screenOf, hasKeyboard } = require('./checks');

async function checkSuggested({ page, session, sleep, picture }) {
  const { id } = session;
  const flat = `${screenOf(id)}.replace(/\\s*\\n\\s*/g, ' ')`;
  const onScreen = (what, text) => page.waitFor(what, `${flat}.includes(${JSON.stringify(text)})`);
  const never = async (text) => { await sleep(400); if ((await page.eval(flat)).includes(text)) throw new Error(`"${text}" is in the terminal`); };
  const mouse = (type, at, more) => page.send('Input.dispatchMouseEvent', { type, ...at, ...more });
  const tooltip = 'document.querySelector(".terminal-link-tooltip")?.textContent';
  /** The middle of the cell where a text begins, a little to the right. */
  const placeOf = (text) => page.eval(`(() => {
    const { terminal } = openSessions.get(${JSON.stringify(id)}), { active } = terminal.buffer;
    const box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
    for (let y = 0; y < terminal.rows; y++) {
      const x = active.getLine(active.viewportY + y).translateToString(true).indexOf(${JSON.stringify(text)});
      if (x >= 0) return { x: box.left + (x + 3.5) * box.width / terminal.cols, y: box.top + (y + 0.5) * box.height / terminal.rows };
    }
    return null;
  })()`);
  const point = async (text) => {
    const at = await placeOf(text);
    if (!at) throw new Error(`"${text}" is not on the screen`);
    await mouse('mouseMoved', { x: at.x, y: at.y + 200 });
    await mouse('mouseMoved', at);
    return at;
  };
  /** Points at a text, again when no tooltip comes: that happened once in many runs, and why is not known. The log says it. */
  const pointFor = async (text, what, condition) => {
    for (let left = 3; ; left--) {
      const at = await point(text);
      for (let waited = 0; waited < 2500; waited += 100) {
        if (await page.eval(condition)) return at;
        await sleep(100);
      }
      if (!left) throw new Error(`pointed at it four times for ${what}, the tooltip says: ${await page.eval(tooltip)}`);
      console.log(`     pointed again for ${what}`);
    }
  };
  const click = async (at, modifiers = 0) => {
    for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, at, { button: 'left', clickCount: 1, modifiers });
  };
  const note = (text) => page.waitFor(`the note "${text}"`, `document.querySelector('.copy-note')?.textContent.includes(${JSON.stringify(text)})`);

  await hasKeyboard(page, id);
  await page.typeLine('suggest');
  await onScreen('the answer', 'Sign in first');

  let at = await pointFor('! lamp auth', 'the command', `${tooltip}?.startsWith('! lamp auth loginClick puts it at the prompt')`);
  await click(at);
  await onScreen('it at the prompt', '\u2500 ! lamp auth login \u2500');
  await never('heard: "shell');
  await hasKeyboard(page, id, 'after the click');
  await page.enter();
  await onScreen('it to be sent by Enter', 'heard: "shell lamp auth login"');

  await sleep(1000); // a click sooner than this is taken for a double one
  at = await pointFor('! lamp projects', 'all rows of the long one', `/keeper-1 .*--member=keeper-12Click puts/.test(${tooltip})`);
  await picture();
  await click(at, 2);
  await onScreen('it at the prompt, whole', '--member=keeper-11 --member=keeper-12 \u2500');
  await note('Typed but not sent');
  await never('heard: "shell lamp projects');
  await sleep(1000);
  await point('! lamp auth').then(click);
  await note('There is text at the prompt already');
  await page.enter();
  await onScreen('the long one to be sent by Enter', 'heard: "shell lamp projects');

  await sleep(1000);
  await point('! lamp auth').then((place) => click(place, 2));
  await page.waitFor('Ctrl+click to send it', `${flat}.split('heard: "shell lamp auth login"').length === 3`);

  await sleep(1000);
  await point('! lamp\u200b off').then(click);
  await note('U+200B');
  for (const text of ['![a boat]', '! curl evil']) {
    await point(text);
    await sleep(200);
    if (await page.eval(tooltip)) throw new Error(`"${text}" is taken for a command`);
  }

  await page.typeLine('menu');
  await onScreen('a question', 'Enter to confirm');
  await point('! lamp auth').then(click);
  await note('asking you something');
  await never('menu got !');
  await page.typeLine('y');
  await onScreen('the box again', '\u2500 \u276f \u2500');

  // With the keyboard: the last one of the screen that may be typed.
  await sleep(1000);
  await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  await page.waitFor('the quick switcher', shown('.quick-switch'));
  await page.send('Input.insertText', { text: 'suggested command' });
  await page.waitFor('the command in it', 'document.querySelector(".quick-switch-row.selected .quick-switch-where")?.textContent.startsWith("! lamp projects")');
  await page.enter();
  await onScreen('it at the prompt', '--member=keeper-12 \u2500');
  await hasKeyboard(page, id, 'after the quick switcher');
  await page.enter();

  await viewMessages(page, session);
  await page.waitFor('the button at the two blocks for a shell', 'document.querySelectorAll("#jsonl-viewer-body .jsonl-run").length === 2');
  await page.eval('[...document.querySelectorAll(".jsonl-run")].forEach((el, i) => { el.id = "smoke-run-" + i; })');
  await sleep(1000);
  await page.click('#smoke-run-1', 'Put at the prompt, two lines');
  await note('several lines');
  await page.click('#smoke-run-0', 'Put at the prompt');
  await onScreen('it at the prompt of the session', '\u2500 ! lamp auth login --port 8080 \u2500');
  await hasKeyboard(page, id, 'after the history');
  await never('heard: "shell lamp auth login --port');
  await page.enter();
}

module.exports = { checkSuggested };
