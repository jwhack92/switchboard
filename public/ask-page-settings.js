// ask-page-settings.js: "Ask the knowledge base" in the global settings, under the knowledge folders:
// which folder is asked, whether its own search tool may run, the model, and whether an answer comes
// by itself.
//
// Main keeps these four and checks each one (ask-notes.js in the root), so they are not part of the
// form that settings-save.js writes: a change is there at once, and what main refuses goes back.
//
//   AskPageSettings.attach(field, got)   got: main's 'state', read before the form was drawn, or null
//
// Reads when called: makeEl (utils.js), AskPage (ask-page.js).
(function () {
  'use strict';

  if (typeof window === 'undefined') return;
  let field = null; // the one on screen, or one that has left it
  let isHeard = false;

  const call = async (verb, data) => {
    try { return (await window.api.askNotes(verb, data)) || { ok: false, error: 'There was no answer.' }; } catch (err) { return { ok: false, error: err.message }; }
  };

  function line(id, label, help, control) {
    const row = makeEl('div', 'ask-set');
    const words = makeEl('div', 'ask-set-words');
    const name = makeEl('label', 'ask-set-label', label);
    name.htmlFor = id;
    words.append(name);
    if (help) {
      const about = makeEl('div', 'settings-description', help);
      about.id = `${id}-help`;
      words.append(about);
      (control.matches?.('input, select') ? control : control.querySelector('input')).setAttribute('aria-describedby', about.id);
    }
    row.append(words, control);
    return row;
  }

  function select(id, choices, now, run) {
    const el = makeEl('select', 'settings-select');
    el.id = id;
    for (const [value, text] of choices) {
      const option = makeEl('option', '', text);
      option.value = value;
      el.append(option);
    }
    el.value = now;
    el.addEventListener('change', () => run(el.value));
    return el;
  }

  function toggle(id, isOn, run, isOff = false) {
    const el = makeEl('label', 'settings-toggle');
    const box = makeEl('input');
    Object.assign(box, { type: 'checkbox', id, checked: isOn, disabled: isOff });
    box.addEventListener('change', () => run(box.checked));
    el.append(box, makeEl('span', 'settings-toggle-slider'));
    return el;
  }

  /** said: why a change was refused. */
  function draw(state, said = '') {
    const had = field.contains(document.activeElement) ? document.activeElement.id : '';
    const note = makeEl('div', 'knowledge-said', said);
    note.setAttribute('role', 'status');
    if (!state.ok || !state.folders.length) {
      field.replaceChildren(makeEl('div', 'settings-description', state.ok ? 'Choose a knowledge folder first.' : `This cannot be read: ${state.error}`), note);
      return;
    }
    const chosen = state.folders.find((one) => one.path === state.folder) || state.folders[0];
    const twins = new Set(state.folders.map((one) => one.name)).size < state.folders.length;
    field.replaceChildren(
      line('sv-ask-folder', 'Folder that is asked', '', select('sv-ask-folder', state.folders.map((one) => [one.path, twins ? one.path : one.name]), chosen.path, (folder) => set({ folder }))),
      line('sv-ask-tool', 'Use the search tool of this folder (_kb/kb.py)',
        chosen.hasTool ? 'It is run as a program, with Python, at each question. Off: the search of Switchboard.' : 'This folder has none. The search of Switchboard is used.',
        toggle('sv-ask-tool', chosen.hasTool && state.usesTool, (usesTool) => set({ folder: chosen.path, usesTool }), !chosen.hasTool)),
      line('sv-ask-model', 'Model', '', select('sv-ask-model', state.models.map((one) => [one.id, one.name]), state.model, (model) => set({ model }))),
      line('sv-ask-auto', 'Answer by itself', 'Off: the notes are listed, and a button asks for the answer.', toggle('sv-ask-auto', state.isAuto !== false, (isAuto) => set({ isAuto }))),
      note);
    if (had) field.querySelector(`#${had}`)?.focus();
  }

  async function set(change) {
    const at = field;
    const got = await call('set', change);
    const state = got.ok ? got : await call('state', {});
    if (at === field) draw(state, got.ok ? '' : `This was not changed. ${got.error}`);
    window.AskPage?.refresh();
  }

  async function refresh() {
    const at = field;
    const state = await call('state', {});
    if (at === field && at.isConnected) draw(state);
  }

  function attach(el, got) {
    if (!el) return;
    field = el;
    draw(got || { ok: false, error: 'There was no answer.' });
    if (isHeard) return;
    isHeard = true;
    window.api.onNotesChanged?.(() => { if (field.isConnected) refresh(); });
  }

  window.AskPageSettings = { attach };
})();
