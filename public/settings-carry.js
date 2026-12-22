// settings-carry.js: "Another computer" in the global settings: an export of the settings and
// what belongs to them into one file, an import with everything that would change in view
// first, and Undo. What goes in and what a file may do is decided in main (settings-carry.js
// there); this page shows it, and sends back what is ticked.
//
//   SettingsCarry.attach(form, { reload })   a new form is on the page. reload(): it shows what is stored now
//
// Everything that comes from a file is put on the page as text, never as HTML.
//
// Depends on, when it runs: holdDialogKeys, isTopLayer (dialog-keys.js), showStatusNote,
// clearStatusNote (status-note.js).

(function () {
  'use strict';

  const SYSTEMS = { win32: 'Windows', darwin: 'a Mac', linux: 'Linux' };
  const NOTE = 'settings-carry';
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  /** What is ticked at first: everything but what takes away a protection. */
  const tickedAtFirst = (items) => new Set(items.filter((item) => !item.risk).map((item) => item.id));

  /** "2 new, 1 changed, 30 the same", or what there is of it. */
  function sumUp(items, same = 0) {
    const n = (state) => items.filter((item) => item.state === state).length;
    return [n('new') && `${n('new')} new`, n('changed') && `${n('changed')} changed`, same && `${same} the same`].filter(Boolean).join(', ') || 'nothing in the file';
  }

  /** After an Undo, in words. */
  const undoneText = ({ left }) => (left
    ? `The import was undone. ${left === 1 ? '1 thing was' : `${left} things were`} changed again since, and left as ${left === 1 ? 'it is' : 'they are'}.`
    : 'The import was undone. Everything is as it was before.');

  if (typeof module !== 'undefined' && module.exports) module.exports = { tickedAtFirst, sumUp, undoneText };
  if (typeof document === 'undefined') return;

  const call = (...args) => window.api.settingsCarry(...args).catch((err) => ({ error: err.message }));

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function button(className, text, run) {
    const el = make('button', className, text);
    el.type = 'button';
    el.addEventListener('click', run);
    return el;
  }
  let ids = 0;
  /** A box with its words, which are its name. */
  function tick(text, { checked = false, describe = [] } = {}) {
    const label = make('label', 'carry-tick');
    const box = make('input');
    box.type = 'checkbox';
    box.checked = checked;
    label.append(box, make('span', '', text));
    const about = describe.filter(Boolean);
    for (const el of about) el.id = el.id || `carry-about-${++ids}`;
    if (about.length) box.setAttribute('aria-describedby', about.map((el) => el.id).join(' '));
    return { label, box };
  }

  /** The frame of both dialogs. */
  function dialog(title, className, closed) {
    const overlay = make('div', 'add-project-overlay carry-overlay');
    const box = make('div', `add-project-dialog carry-dialog ${className}`);
    const body = make('div', 'carry-body');
    const error = make('div', 'session-config-error carry-error');
    const actions = make('div', 'add-project-actions');
    box.append(make('h3', '', title), body, error, actions);
    overlay.append(box);
    document.body.append(overlay);
    const keys = holdDialogKeys(overlay);
    const onKey = (e) => {
      if (e.key !== 'Escape' || !isTopLayer(overlay)) return;
      e.stopPropagation(); // or the settings behind it close too
      e.preventDefault();
      close();
    };
    document.addEventListener('keydown', onKey, true);
    function close() {
      if (!overlay.isConnected) return;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      keys.release();
      closed?.();
    }
    return { box, body, actions, close, isOpen: () => overlay.isConnected, say: (text) => { error.textContent = text || ''; } };
  }

  const leftOutList = (list) => {
    const ul = make('ul', 'carry-list');
    for (const { name, why } of list) ul.append(make('li', '', `${name}: ${why}.`));
    return ul;
  };

  // --- Export ---

  async function openExport(say) {
    const contents = await call('contents');
    if (contents.error) { say(contents.error); return; }
    const d = dialog('Export settings', 'carry-export');
    d.body.append(make('p', 'add-project-hint', 'One file that you can read, for Switchboard on another computer. There you choose what to take from it.'));
    const boxes = new Map();
    const parts = make('div', 'carry-parts');
    for (const part of contents.parts) {
      const about = make('span', 'carry-about', part.id === 'settings' || part.id === 'looks' ? 'all of them' : part.count ? String(part.count) : 'none here');
      const { label, box } = tick(part.name, { checked: part.count > 0, describe: [about] });
      box.disabled = part.count === 0;
      label.append(about);
      box.addEventListener('change', show);
      boxes.set(part, box);
      parts.append(label);
    }
    const paths = make('p', 'carry-warning');
    const left = make('div', 'carry-left');
    d.body.append(parts, paths, left);
    const go = button('add-project-add-btn', 'Export…', write);
    d.actions.append(button('add-project-cancel-btn', 'Cancel', d.close), go);

    function show() {
      const chosen = [...boxes].filter(([, box]) => box.checked).map(([part]) => part);
      const withPaths = chosen.filter((part) => part.paths).map((part) => part.name);
      paths.textContent = withPaths.length ? `The full paths of your folders will be in the file, often with your user name in them: ${withPaths.join(', ')}.${chosen.some((part) => part.id === 'prompts') ? ' Saved prompts for one folder have its path too.' : ''}`
        : chosen.some((part) => part.id === 'prompts') ? 'Saved prompts for one folder have the full path of it in the file.' : '';
      // The parts whose boxes are off for want of anything else say here why.
      const own = contents.parts.filter((part) => chosen.includes(part) || !part.count).flatMap((part) => part.leftOut);
      left.replaceChildren(make('h4', '', 'Not in the file'));
      if (own.length) left.append(leftOutList(own));
      const never = make('ul', 'carry-list');
      for (const text of contents.never) never.append(make('li', '', `${text}.`));
      left.append(never);
      go.disabled = !chosen.length;
    }
    async function write() {
      go.disabled = true;
      d.say('');
      const result = await call('export', [...boxes].filter(([, box]) => box.checked).map(([part]) => part.id));
      if (!d.isOpen()) return;
      go.disabled = false;
      if (result.error) { d.say(result.error); return; }
      if (result.canceled) return;
      d.close();
      say(`Saved: ${result.file}`);
    }
    show();
    [...boxes.values()].find((box) => !box.disabled)?.focus();
  }

  // --- Import ---

  async function openImport(say, reload) {
    let seen = await call('open');
    if (seen.error) { say(seen.error); return; }
    if (seen.canceled) return;
    say('');
    let ticked = tickedAtFirst(seen.items);
    let round = 0;       // of the comparisons that are on the way, only the last counts
    let waiting = false; // for one of them
    const token = seen.token;
    const d = dialog('Import settings', 'carry-import', () => call('close', token));
    const made = seen.made ? `, made ${new Date(seen.made).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : '';
    d.body.append(make('p', 'add-project-hint', `${seen.name}${made} on ${SYSTEMS[seen.platform]}. Nothing is changed before you press Import, and nothing that is only here is deleted.`));

    const places = new Map(); // path in the file -> { input, wrong }
    if (seen.folders.length) d.body.append(folderTable());
    const parts = make('div', 'carry-changes');
    const aside = make('div', 'carry-left');
    d.body.append(parts, aside);
    const go = button('add-project-add-btn', 'Import', write);
    const cancel = button('add-project-cancel-btn', 'Cancel', d.close);
    d.actions.append(cancel, go);

    /** "This folder is here …": first those that have none. */
    function folderTable() {
      const section = make('section', 'carry-folders');
      section.append(make('h4', '', 'Where your folders are here'), make('p', 'carry-about', 'A folder without a place here is left out, with what belongs to it. Import the file again once it is there.'));
      const table = make('table');
      const top = make('tr');
      for (const text of ['In the file', 'Here']) { const th = make('th', '', text); th.scope = 'col'; top.append(th); }
      const head = make('thead');
      head.append(top);
      const rows = make('tbody');
      for (const folder of [...seen.folders].sort((a, b) => !!a.here - !!b.here)) {
        const row = make('tr');
        const from = make('th');
        from.scope = 'row';
        const hint = make('div', 'carry-about', `${folder.uses.join(', ')}${folder.how === 'guess' ? '. A guess: the same name' : ''}`);
        from.append(make('div', 'carry-path', folder.path), hint);
        const input = make('input');
        Object.assign(input, { type: 'text', value: folder.here, placeholder: 'No folder here: left out', spellcheck: false, autocomplete: 'off' });
        input.setAttribute('aria-label', `The folder here for ${folder.path}`);
        const wrong = make('div', 'carry-wrong');
        wrong.setAttribute('role', 'alert');
        // The end of a path says more than its beginning.
        const showEnd = () => { input.title = input.value; if (input !== document.activeElement) input.scrollLeft = input.scrollWidth; };
        input.addEventListener('blur', showEnd);
        input.addEventListener('change', compare);
        const choose = button('add-project-browse-btn', 'Choose…', async () => {
          const chosen = await window.api.browseFolder();
          if (!chosen || !d.isOpen()) return;
          input.value = chosen;
          showEnd();
          compare();
        });
        choose.setAttribute('aria-label', `Choose the folder here for ${folder.path}`);
        const line = make('div', 'folder-input-row');
        line.append(input, choose);
        const here = make('td');
        here.append(line, wrong);
        row.append(from, here);
        rows.append(row);
        places.set(folder.path, { input, wrong, showEnd });
      }
      table.append(head, rows);
      const frame = make('div', 'carry-table');
      frame.append(table);
      section.append(frame);
      return section;
    }
    const folders = () => Object.fromEntries([...places].map(([path, { input }]) => [path, input.value.trim()]));

    /** The same file with the folders as they are typed now. What was ticked stays so. */
    async function compare() {
      const mine = ++round;
      waiting = true;
      update();
      const next = await call('compare', token, folders());
      if (mine !== round || !d.isOpen()) return;
      waiting = false;
      if (next.error) { d.say(next.error); update(); return; }
      take(next);
    }
    function take(next) {
      const known = new Set(seen.items.map((item) => `${item.id} ${item.risk}`));
      const fresh = tickedAtFirst(next.items);
      ticked = new Set(next.items.filter((item) => (known.has(`${item.id} ${item.risk}`) ? ticked.has(item.id) : fresh.has(item.id))).map((item) => item.id));
      seen = next;
      for (const [path, { input, wrong }] of places) {
        wrong.textContent = next.wrong?.[path] || '';
        input.setAttribute('aria-invalid', String(!!next.wrong?.[path]));
      }
      d.say('');
      draw();
    }

    const boxes = new Map(); // id of an item -> its box
    const heads = [];        // { box, items } of the parts
    function draw() {
      // The part that has the keyboard is made anew.
      const at = parts.contains(document.activeElement) ? document.activeElement.dataset.of : null;
      boxes.clear();
      heads.length = 0;
      parts.replaceChildren(make('h4', '', 'What would change'), ...seen.parts.map(drawPart));
      aside.replaceChildren();
      if (seen.aside.length) aside.append(make('h4', '', 'Left out'), leftOutList(seen.aside));
      if (at) [...parts.querySelectorAll('input')].find((box) => box.dataset.of === at)?.focus({ preventScroll: true });
      update();
    }
    function drawPart(part) {
      const items = seen.items.filter((item) => item.part === part.id);
      const section = make('section', 'carry-part');
      const about = make('span', 'carry-about', sumUp(items, seen.same[part.id]));
      if (!items.length) {
        const line = make('div', 'carry-tick is-same');
        line.append(make('span', '', part.name), about);
        section.append(line);
        return section;
      }
      const { label, box } = tick(part.name, { describe: [about] });
      box.dataset.of = part.id;
      label.append(about);
      label.classList.add('carry-part-head');
      // Never all at once what takes away a protection: each of those is ticked by itself.
      box.addEventListener('change', () => {
        for (const item of items) if (box.checked && !item.risk) ticked.add(item.id); else if (!box.checked) ticked.delete(item.id);
        update();
      });
      heads.push({ box, items });
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', part.name);
      section.append(label, ...items.map(drawItem));
      return section;
    }
    function drawItem(item) {
      const row = make('div', 'carry-item');
      const values = make('div', 'carry-values');
      if (item.state === 'changed') values.append(make('span', 'carry-word', 'Here'), make('span', 'carry-value', item.here));
      else if (item.here) values.append(make('span', 'carry-word', 'Now'), make('span', 'carry-value', item.here));
      values.append(make('span', 'carry-word', 'File'), make('span', 'carry-value', item.there));
      const note = item.note ? make('div', 'carry-about', item.note) : null;
      const risk = item.risk ? make('div', 'carry-risk', `Takes away a protection. ${item.risk}`) : null;
      const { label, box } = tick(item.name, { checked: ticked.has(item.id), describe: [values, note, risk] });
      box.dataset.of = item.id;
      label.append(make('span', 'carry-state', item.state));
      box.addEventListener('change', () => { if (box.checked) ticked.add(item.id); else ticked.delete(item.id); update(); });
      boxes.set(item.id, box);
      row.append(label, ...[risk, values, note].filter(Boolean));
      return row;
    }
    function update() {
      for (const [id, box] of boxes) box.checked = ticked.has(id);
      for (const { box, items } of heads) {
        const n = items.filter((item) => ticked.has(item.id)).length;
        box.checked = n > 0;
        box.indeterminate = n > 0 && n < items.length;
      }
      const wrong = Object.keys(seen.wrong || {}).length;
      go.textContent = waiting ? 'Looking…' : ticked.size ? `Import ${ticked.size}` : 'Import';
      go.disabled = waiting || !ticked.size || wrong > 0;
    }

    async function write() {
      waiting = true;
      round++;
      update();
      const result = await call('import', token, folders(), [...ticked], seen.state);
      if (!d.isOpen()) { if (result.imported) imported(result); return; }
      waiting = false;
      if (result.error) { d.say(`${result.error} Nothing was changed.`); update(); return; }
      if (result.changed) {
        take(result);
        d.say('Something changed meanwhile, here or in a folder. Nothing was imported yet: look at the list again.');
        return;
      }
      d.close();
      imported(result);
    }
    function imported(result) {
      say(`Imported ${count(result.imported, 'thing')}.${result.tasks ? ` ${count(result.tasks, 'scheduled task is', 'scheduled tasks are')} switched off until you turn ${result.tasks === 1 ? 'it' : 'them'} on.` : ''}`);
      showStatusNote({ key: NOTE, text: `Imported ${count(result.imported, 'thing')} from ${seen.name}`, ms: 20000, action: { label: 'Undo', run: () => undo(say, reload) } });
      reload();
    }
    draw();
    for (const { showEnd } of places.values()) showEnd();
    // Where something is to be done first: a folder without a place, else the list.
    // A file with nothing new has neither, and nothing to import.
    ([...places.values()].map(({ input }) => input).find((input) => !input.value) || parts.querySelector('input') || cancel).focus();
  }

  async function undo(say, reload) {
    clearStatusNote(NOTE);
    const result = await call('undo');
    const text = result.error || undoneText(result);
    say(text);
    // Undone from the status bar, with the settings closed: nobody would see it there.
    showStatusNote({ key: NOTE, text, error: !!result.error, ms: 8000 });
    if (!result.error) reload();
  }

  // --- The rows in the settings ---

  let last = ''; // what was said last: the form is made anew after an import
  function attach(form, { reload }) {
    const line = form.querySelector('#sv-carry-says');
    const back = form.querySelector('#sv-carry-undo');
    const about = form.querySelector('#sv-carry-undo-text');
    if (!line || !back) return;
    const say = (text) => {
      const now = document.getElementById('sv-carry-says');
      if (now) now.textContent = text;
    };
    line.textContent = last;
    if (last) {
      // The form was made anew under the user: back to where it was, with the keyboard.
      form.querySelector('#sv-carry-import').focus({ preventScroll: true });
      requestAnimationFrame(() => line.scrollIntoView({ block: 'center' }));
    }
    last = '';
    const again = async () => { last = document.getElementById('sv-carry-says')?.textContent || ''; await reload(); last = ''; know(); };
    const busy = (el, run) => el.addEventListener('click', async () => {
      if (el.getAttribute('aria-busy') === 'true') return; // a second dialog of the system
      el.setAttribute('aria-busy', 'true');
      try { await run(); } finally { el.removeAttribute('aria-busy'); }
    });
    busy(form.querySelector('#sv-carry-export'), () => openExport(say));
    busy(form.querySelector('#sv-carry-import'), () => openImport(say, again));
    busy(back, () => undo(say, again));
    // Asked again after an import and an Undo: a form with something typed in it is not made anew.
    const know = () => call('undo-info').then((info) => {
      back.disabled = !info || !!info.error;
      about.textContent = back.disabled ? 'There is no import to undo.' : `Puts back what was here before ${info.file} was imported, ${new Date(info.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. What you changed since stays.`;
    });
    know();
  }

  window.SettingsCarry = { attach };
})();
