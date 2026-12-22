// keys-settings.js: the table "Keys" of the global settings. A row is pressed, then the
// new key; "Default" and "None" stand beside it. A change is saved at once and holds in
// every window (app-keys-ipc.js), so it is no part of what "Save Settings" writes.
//
//   KeysSettings.attach(input)   the form has a new search field: puts the table under it
//   KeysSettings.has(matches)    whether a row is one of these. matches(text) is told its action, its key and "changed"
//   KeysSettings.search(query)   the table shows only what this finds; '' ends that, and leaves what the user typed
//
// It opens with its first rows and those that were changed: all of them are a long way to scroll.
//
// While a key is asked for, AppKeys answers "none" to every handler, so nothing else acts on
// it. Reads when called: AppKeys (app-keys.js), TakenKeys (taken-keys.js), confirmDialog (dialogs.js),
// ignoreHeldKey (quick-switcher.js), SettingsSay (settings-say.js).

/** Every word of the query is in the text; "ctrl+shift+g" is one word. */
function keyRowMatches(text, query) {
  const lower = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => lower.includes(word));
}

(function () {
  if (typeof document === 'undefined') return;

  const el = (tag, className, props = {}, ...children) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(props)) if (key in node) node[key] = value; else node.setAttribute(key, value);
    node.append(...children);
    return node;
  };
  const NOTE = 'Letters and signs are named as on a US keyboard. The app goes by the place of the key, so on another layout it is the key at that place.';

  const FIRST = 6; // rows of a table that is not opened

  let isOpen = false; // the table, for as long as the window is there
  let table = null; // the one on the page; a form that was closed leaves its own behind
  let layout = null;

  /** What this keyboard has at the place of the key, when it is not what the label says. */
  function onThisKeyboard(key) {
    const code = key.split('+').at(-1);
    const sign = layout?.get(code);
    if (!sign) return '';
    // As on the key: a capital, but not SS for the German sharp s, nor I for the Turkish i without a dot.
    const capital = sign.toUpperCase();
    const shown = capital.toLowerCase() === sign ? capital : sign;
    return shown !== AppKeys.keyLabel(code, AppKeys.mac) ? `on your keyboard: ${shown}` : '';
  }

  function attach(input) {
    const rows = [];
    let asking = null; // { stop } while a row waits for its key
    let told = null;   // the line that says something, of a row or of the button below them
    let kept = null;   // the row just changed: its answer stays, also when the search does not find it any more
    /** An answer where the eyes are. A refusal is an alert, what was done is only told. */
    function tell(line, text, isDone = false, ...more) {
      if (told && told !== line) told.textContent = '';
      told = line;
      line.setAttribute('role', isDone ? 'status' : 'alert');
      line.classList.toggle('is-done', isDone);
      line.textContent = text;
      line.append(...more);
      window.SettingsSay?.show(line);
    }
    const found = el('div', 'ks-found', { role: 'status' });
    const list = el('div', 'ks-list', { role: 'group', 'aria-label': 'Keys of the app' });
    const all = el('button', 'ks-btn ks-all', { type: 'button', textContent: 'Set all to default' });
    const more = el('button', 'ks-btn ks-more', { type: 'button' });
    const allSay = el('div', 'ks-say ks-all-say', { role: 'status', tabIndex: -1 });
    input.setAttribute('aria-label', input.placeholder);
    input.after(found, list, more, el('div', 'ks-foot', {}, el('div', 'ks-note', { textContent: NOTE }), all), allSay);

    async function save(id, key) {
      const reply = await window.api.setAppKey(id, key).catch((err) => ({ error: `Not saved: ${err.message}` }));
      return reply?.error || '';
    }

    function makeRow({ id, name }) {
      const keyText = el('kbd', 'ks-key');
      const place = el('span', 'ks-place');
      const main = el('button', 'ks-main', { type: 'button' }, el('span', 'ks-name', { textContent: name }), place, keyText);
      const usual = el('button', 'ks-btn', { type: 'button', textContent: 'Default', 'aria-label': `Default: ${name}` });
      const none = el('button', 'ks-btn ks-none', { type: 'button', textContent: 'None', 'aria-label': `None: ${name}` });
      const say = el('div', 'ks-say', { role: 'alert' });
      const row = el('div', 'ks-row', { id: `ks-row-${id}` }, main, el('div', 'ks-tools', {}, usual, none), say);

      function draw() {
        const key = AppKeys.keyOf(id);
        const label = AppKeys.label(id);
        const usualLabel = AppKeys.keyLabel(AppKeys.defaultOf(id), AppKeys.mac);
        keyText.textContent = label || 'None';
        keyText.classList.toggle('is-none', !key);
        place.textContent = key ? onThisKeyboard(key) : '';
        main.setAttribute('aria-label', `${name}: ${label || 'no key'}. Change it`);
        const isUsual = key === AppKeys.defaultOf(id);
        usual.title = usualLabel;
        // Not disabled: the one that was just pressed keeps the keyboard.
        usual.setAttribute('aria-disabled', String(isUsual));
        none.setAttribute('aria-disabled', String(!key));
        row.classList.toggle('is-changed', !isUsual);
      }

      async function set(key) {
        say.replaceChildren();
        kept = row; // before it is drawn anew: folded away, it would take the keyboard with it
        const problem = await save(id, key);
        const label = AppKeys.keyLabel(key ?? AppKeys.defaultOf(id), AppKeys.mac);
        tell(say, problem || (label ? `${label} works now, in every window.` : 'It has no key now, in every window.'), !problem);
        return !problem;
      }

      function ask() {
        asking?.stop();
        let down = null; // the key whose release belongs to its press
        say.replaceChildren();
        keyText.textContent = 'Press the new key';
        row.classList.add('is-asking');
        main.setAttribute('aria-label', `Press the new key for ${name}. Esc keeps the old one.`);
        AppKeys.hold(true);

        const stop = () => {
          if (asking?.stop !== stop) return;
          asking = null;
          AppKeys.hold(false);
          window.removeEventListener('keydown', onKey, true);
          window.removeEventListener('keyup', onKey, true);
          main.removeEventListener('blur', stop);
          row.classList.remove('is-asking');
          draw();
        };

        function onKey(e) {
          // The page was covered or drawn anew: that takes the keyboard away without a blur.
          if (document.activeElement !== main) { stop(); return; }
          if (e.type === 'keydown' && e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) { stop(); return; } // on to the next button
          e.preventDefault();
          e.stopImmediatePropagation();
          if (e.isComposing || e.repeat) return;
          const key = AppKeys.chordOf(e);
          if (!key) return;
          if (e.type === 'keydown') {
            down = e.code || e.key;
            if (key === 'Escape') { say.replaceChildren(); ignoreHeldKey(); stop(); return; } // held, it would close the settings
            take(key, AppKeys.typedChord(e));
          } else if (down !== (e.code || e.key) && /Ctrl|Alt|Meta/.test(key)) {
            // Only its release came: main or the system kept the press.
            down = null;
            tell(say, `${AppKeys.keyLabel(key, AppKeys.mac)} does not get to the app: something else has it. Press another key.`);
          }
        }

        async function take(key, typed) {
          const label = AppKeys.keyLabel(key, AppKeys.mac);
          const taken = window.TakenKeys.takenKey(key, { id, keyOf: AppKeys.keyOf, platform: window.api.platform, typed });
          if (taken?.refuse) { tell(say, `${label} cannot be set. ${taken.text} Press another key, or Esc.`); return; }
          ignoreHeldKey(); // still down, it would do at once what it is for now
          stop();
          if (!taken) { await set(key); return; }
          const yes = el('button', 'ks-btn', { type: 'button', textContent: `Use ${label}` });
          const no = el('button', 'ks-btn', { type: 'button', textContent: 'Keep the old key' });
          yes.addEventListener('click', async () => { if (await set(key)) main.focus(); });
          no.addEventListener('click', () => { say.replaceChildren(); main.focus(); });
          tell(say, `${label}: ${taken.text}`, false, el('div', 'ks-tools', {}, yes, no));
          no.focus({ preventScroll: true });
        }

        asking = { stop };
        main.focus();
        main.addEventListener('blur', stop);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keyup', onKey, true);
      }

      main.addEventListener('click', () => { if (asking && row.classList.contains('is-asking')) asking.stop(); else ask(); });
      usual.addEventListener('click', () => { if (usual.getAttribute('aria-disabled') !== 'true') set(null); });
      none.addEventListener('click', () => { if (none.getAttribute('aria-disabled') !== 'true') set(''); });
      return { row, draw, text: () => `${name}\n${AppKeys.label(id) || 'none'}\n${row.classList.contains('is-changed') ? 'changed' : ''}` };
    }

    function filter() {
      const query = input.value.trim();
      let count = 0;
      for (const { row, text } of rows) {
        const matches = keyRowMatches(text(), query);
        const folded = !query && !isOpen && rows.findIndex((one) => one.row === row) >= FIRST && !row.classList.contains('is-changed');
        row.hidden = row !== kept && (!matches || folded);
        if (matches) count++;
      }
      more.hidden = !!query;
      more.textContent = isOpen ? 'Show fewer keys' : `Show all ${rows.length} keys`;
      more.setAttribute('aria-expanded', String(isOpen));
      found.textContent = !query ? '' : count ? `${count} found` : 'Nothing matches.';
    }

    more.addEventListener('click', () => {
      const before = rows.filter(({ row }) => !row.hidden).map(({ row }) => row);
      isOpen = !isOpen;
      kept = null;
      filter();
      if (!isOpen) { window.SettingsSay?.show(more); return; }
      // The button is below them all now: the keyboard goes to the first one that came.
      rows.find(({ row }) => !before.includes(row))?.row.querySelector('.ks-main').focus({ preventScroll: true });
    });

    for (const action of AppKeys.actions) rows.push(makeRow(action));
    list.append(...rows.map(({ row }) => row));
    input.addEventListener('input', () => { kept = null; filter(); });
    input.addEventListener('keydown', (e) => {
      // The first Escape clears the search, the next one is that of the page.
      if (e.key !== 'Escape' || !input.value) return;
      e.preventDefault();
      e.stopPropagation();
      input.value = '';
      filter();
    });
    all.addEventListener('click', async () => {
      if (!await confirmDialog('Set every key of the app to its default?', { confirm: 'Set all' })) return;
      const problem = await save(null, null);
      tell(allSay, problem || 'Every key has its default now, in every window.', !problem);
      if (all.hidden) allSay.focus({ preventScroll: true }); // the button is gone, and had the keyboard
    });

    table?.leave();
    const draw = () => { if (!asking) for (const row of rows) row.draw(); all.hidden = !AppKeys.actions.some(({ id }) => AppKeys.isChanged(id)); };
    let searched = false;
    const forget = AppKeys.onChange(() => { asking?.stop(); draw(); filter(); });
    table = {
      draw,
      has: (matches) => rows.some(({ text }) => matches(text())),
      search(query) {
        if (!query && !searched) return;
        searched = !!query;
        input.value = query;
        kept = rows.find(({ row }) => row.contains(document.activeElement))?.row || null; // in use: it stays
        filter();
      },
      leave: () => { asking?.stop(); forget(); },
    };
    draw();
    filter();
    // Known a moment later, and only for the words beside the keys.
    navigator.keyboard?.getLayoutMap?.().then((map) => { layout = map; table?.draw(); }).catch(() => {});
  }

  window.KeysSettings = { attach, has: (matches) => !!table?.has(matches), search: (query) => table?.search(query) };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { keyRowMatches };
