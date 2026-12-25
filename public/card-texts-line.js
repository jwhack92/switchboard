// The line at the end of Active (active-top.js): what the texts on the cards cost today, and the switch
// that turns them on and off. A click on its words opens a small box right above it, with today, 7 and 30 days.
//
//   CardTextsLine.build()   the line as it is now, for a list that is about to be drawn
//   CardTextsLine.drawn()   the list was drawn, with the line or without
//   CardTextsLine.tick()    time went on: after midnight "today" is another day
//   CardTextsLine.place()   the cards can have got another height: the box stays at its line
//   CardTextsLine.close()   closes the box, if it is open
//
// Main counts, and says so after each text (own-use.js). It is asked only at the start, on a new day and when the
// window is seen again. The switch is the setting cardTexts, one for all windows.
//
// Looks up when it is called: OwnUse, SettingsFind, viewHistory, closeCoveringViews (quick-switcher.js), noteLayer (dialog-keys.js),
// ignoreHeldKey, restoreFocusAfterAppDialog (dialogs.js), showStatusNote, clearStatusNote (status-note.js), failureReason (failure-note.js).
(function () {
  'use strict';

  const GAP_PX = 6;       // around the box
  const MOST_PX = 330;    // its width
  const NOTE_MS = 20000;
  const NAMES = { 'claude-sonnet-5-6': 'Sonnet' };    // main writes with Haiku for any other (MODELS in card-texts.js)
  const { api } = window;
  const list = document.getElementById('sidebar-content');

  const make = (tag, className, parent, text) => {
    const el = document.createElement(tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text !== undefined) el.textContent = text;
    parent?.append(el);
    return el;
  };
  const say = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const set = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
  const lineNow = () => document.getElementById('card-texts-line');
  const partOf = (line, className) => line.querySelector('.' + className);

  // --- What it says ---

  let isKnown = false;    // until the settings were read nobody knows whether it is on
  let isOn = true;        // as the switch shows it
  let saved = true;       // as main has it
  let name = 'Haiku';
  let use = null;         // the sums of main
  let useDay = '';        // the day on which they were those of today
  let asks = 0;

  const dayNow = () => new Date().toDateString();

  /** { rest, isLong }: what stands after "Descriptions by ". */
  function words() {
    const usd = Number(use?.today?.cards?.usd) || 0;
    const cost = usd > 0 ? ` \u00b7 ${window.OwnUse.usdText(usd)} today` : '';
    return { rest: `${name}${isOn ? '' : ' \u00b7 off'}${cost}`, isLong: !isOn && !!cost };
  }

  /** The line that is built and the one on the page alike. Its height is always the same. */
  function paint(line) {
    if (!line) return;
    const { rest, isLong } = words();
    line.className = `card-texts-line${isLong ? ' is-long' : ''}${isKnown ? '' : ' is-unknown'}`;
    say(partOf(line, 'texts-rest'), rest);
    set(partOf(line, 'texts-words'), 'aria-expanded', String(!!box));
    set(partOf(line, 'texts-switch'), 'aria-checked', String(isOn));
    set(partOf(line, 'texts-switch'), 'aria-label', `Descriptions by ${name}`);
  }

  function build() {
    const line = make('div', 'card-texts-line');
    line.id = 'card-texts-line';
    // With an id the elements stay when the list is drawn, and the keyboard on them.
    const button = make('button', 'texts-words', line);
    button.id = 'card-texts-words';
    button.setAttribute('aria-haspopup', 'dialog');
    make('span', 'texts-lead', button, 'Descriptions by ');
    make('span', 'texts-rest', button);
    const toggle = make('button', 'texts-switch', line);
    toggle.id = 'card-texts-switch';
    toggle.setAttribute('role', 'switch');
    paint(line);
    return line;
  }

  function show() {
    paint(lineNow());
    if (box) fillBox();
  }

  // --- What it cost ---

  function took(sums, day) {
    use = sums;
    useDay = day;
    show();
  }

  async function ask() {
    const mine = ++asks;
    const day = dayNow();
    const sums = await Promise.resolve(api?.ownUse?.()).catch(() => null);
    if (mine === asks && sums?.today) took(sums, day);    // else main has said something newer meanwhile
  }

  api?.onOwnUseChanged?.((sums) => { asks += 1; took(sums, dayNow()); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void ask(); });

  // --- The switch ---

  let pending = 0;    // how many clicks main has not answered yet

  function takeSettings(patch) {
    if ('cardTexts' in patch) saved = patch.cardTexts !== false;
    if ('cardTextModel' in patch) name = NAMES[patch.cardTextModel] || 'Haiku';
    if (!pending) isOn = saved;
    isKnown = true;
    show();
  }

  /** Shows it at once. Only the last answer counts: until then the switch stands as the user left it. */
  async function turn(on) {
    isOn = on;
    pending += 1;
    clearStatusNote('card-texts-line');
    show();
    const answer = await api.mergeSetting('global', { cardTexts: on }).catch((err) => ({ error: err }));
    pending -= 1;
    if (answer?.ok) saved = on;
    if (!pending) isOn = saved;
    show();
    if (!answer?.ok) showStatusNote({ key: 'card-texts-line', error: true, ms: NOTE_MS, text: `The descriptions were not turned ${on ? 'on' : 'off'}. ${failureReason(answer?.error)}`.trim() });
  }

  // --- The box ---

  let box = null;
  let previous = null;    // what had the keyboard before it

  /** The words and the switch belong to it: a press on them does not count as one elsewhere. */
  const isOfLine = (el) => !!el.closest?.('.texts-words, .texts-switch');

  function fillBox() {
    const [cards] = window.OwnUse.rowsOf(use) || [];    // the first is that of the cards
    [...box.querySelectorAll('.texts-row')].forEach((row, i) => {
      const { runs, tokens, usd } = cards?.cells[i] || { runs: 0, tokens: 0, usd: 0 };
      const says = [runs.toLocaleString('en-US'), window.OwnUse.tokensText(tokens), window.OwnUse.usdText(usd)];
      [...row.querySelectorAll('td')].forEach((cell, n) => say(cell, says[n]));
    });
  }

  function open() {
    previous = document.activeElement;
    box = make('div', '');
    box.id = 'card-texts-use';
    box.tabIndex = -1;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'What the descriptions cost');
    const table = make('table', 'texts-table', box);
    const head = make('tr', '', make('thead', '', table));
    make('td', '', head);
    for (const label of ['Descrip\u00adtions', 'Tokens', 'Cost']) make('th', '', head, label).setAttribute('scope', 'col');
    const body = make('tbody', '', table);
    for (const [, label] of window.OwnUse.SPANS) {
      const row = make('tr', 'texts-row', body);
      make('th', '', row, label).setAttribute('scope', 'row');
      for (let i = 0; i < 3; i++) make('td', '', row);
    }
    make('p', 'texts-note', box, 'At list price. With a plan it is part of your usage, not extra money.');
    make('button', 'texts-settings', box, 'Settings').addEventListener('click', () => {
      close({ focus: false });
      viewHistory.during(() => {
        closeCoveringViews({ focus: false });
        return window.SettingsFind.show('sv-card-texts');
      });
    });
    fillBox();
    document.body.append(box);
    paint(lineNow());
    noteLayer(box, () => box.focus({ preventScroll: true }), previous);
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('keydown', onKey, true);
    box.focus({ preventScroll: true });
    place();
  }

  /** Right above the line, as wide as the sidebar at most: never over the terminal. Without the line in view it closes. */
  function place() {
    if (!box) return;
    const line = lineNow();
    const at = line?.getClientRects().length ? line.getBoundingClientRect() : null;
    const view = list.getBoundingClientRect();
    if (!at || at.top >= view.bottom || at.bottom <= view.top) { close(); return; }
    box.style.left = `${view.left + GAP_PX}px`;
    box.style.width = `${Math.min(MOST_PX, view.right - view.left - 2 * GAP_PX)}px`;
    box.style.bottom = `${window.innerHeight - at.top + 2}px`;
    box.style.maxHeight = `${Math.max(60, at.top - GAP_PX)}px`;
  }

  /** The keyboard goes back to where it was, but not when it is elsewhere by now. */
  function close({ focus = true } = {}) {
    if (!box) return;
    const old = box;
    const hadKeyboard = old.contains(document.activeElement) || isOfLine(document.activeElement);
    box = null;
    document.removeEventListener('pointerdown', onPress, true);
    document.removeEventListener('focusin', onFocus, true);
    document.removeEventListener('keydown', onKey, true);
    old.remove();
    paint(lineNow());
    if (!focus || !hadKeyboard) return;
    ignoreHeldKey();    // the key that closed it may still be down, and the terminal is next
    // Opened with a key it goes on from the words, else to the session.
    if (isOfLine(previous) && previous.isConnected) previous.focus({ preventScroll: true });
    else restoreFocusAfterAppDialog(previous);
  }

  const isOutside = (el) => !box.contains(el) && !isOfLine(el);
  // What is pressed gets the keyboard right after that, if it takes it: an empty place in the list does not.
  function onPress(e) { if (isOutside(e.target)) close(); }
  function onFocus(e) { if (isOutside(e.target)) close({ focus: false }); }
  function onKey(e) {
    if (e.key !== 'Escape' || e.isComposing || (e.target !== document.body && isOutside(e.target))) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }

  // --- The mouse, and the size of the list ---

  // The keyboard stays with the session. A name that is being typed is saved first, as by any other click.
  list.addEventListener('mousedown', (e) => {
    if (isOfLine(e.target) && !document.activeElement?.matches('.session-rename-input')) e.preventDefault();
  });
  list.addEventListener('click', (e) => {
    if (e.target.closest('.texts-switch')) void turn(!isOn);
    else if (e.target.closest('.texts-words') && !(e.detail > 1)) { if (box) close(); else open(); }    // a double click is one
  });
  list.addEventListener('scroll', place, { passive: true });
  new ResizeObserver(place).observe(list);

  api?.onSettingsChanged?.((patch) => { if (patch) takeSettings(patch); });
  Promise.resolve(api?.getSetting?.('global')).catch(() => null).then((all) => takeSettings(all || {}));
  void ask();

  window.CardTextsLine = {
    build, close, place,
    drawn() { paint(lineNow()); place(); },
    tick() { if (useDay !== dayNow()) void ask(); },
  };
})();
