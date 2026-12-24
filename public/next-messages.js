// --- Next messages: the panel, the button and the menu entries -------------------
//
// Several messages for one session, sent one after the other, each when the turn
// before it has ended. The list and the decision are main's (next-messages.js in
// the root), the typing is in next-messages-send.js. Here is what the user sees:
// the button in the terminal header with the number that waits, the entry for
// both menus of a session, and the panel. All windows show the same.
//
// The texts are the user's own or out of a repository: all go in as textContent.
//
// Reads when called: sessionMap, openSessions, activeSessionId (app.js),
// projectForSession, PICONS (projects-view.js), SessionChains (session-chains.js),
// ignoreHeldKey (quick-switcher.js), holdDialogKeys (dialog-keys.js),
// confirmDialog (dialogs.js), SavedPrompts (saved-prompts.js),
// CompletePaths (complete-paths.js), FieldFiles (field-files.js).

(function () {
  'use strict';

  const ABOUT = 'Each one goes when the turn before it has ended.';

  const waiting = new Map(); // id → { count, paused, why }, of every session that has a list
  // What was written and not added, for a session, and as the new text of a message (typed-drafts.js).
  const draftOf = (id) => `next:${id}`;
  const editOf = (id, itemId) => `next-edit:${id}:${itemId}`;
  let shown = null;          // { id, refresh, added } of the open panel

  async function call(...args) {
    const reply = await window.api.nextMessages(...args);
    if (reply?.error) throw new Error(reply.error);
    return reply;
  }

  const el = (...args) => makeWith(...args); // utils.js
  const button = (className, label, onclick, props = {}) => el('button', className, { type: 'button', textContent: label, onclick, ...props });

  // --- The button in the header, and the menus ---

  const infoOf = (id) => waiting.get(id) || { count: 0, paused: false, why: '' };
  const sessionOf = (id) => sessionMap.get(id) || openSessions.get(id)?.session || null;
  const pausedNow = ({ count, paused }) => paused && count > 0;

  let header = null;
  function showInHeader(id) {
    if (!header) {
      const controls = document.getElementById('terminal-header-controls');
      if (!controls) return;
      header = button('fp-toolbar-btn header-icon-btn', '', () => open(header.dataset.sessionId));
      header.id = 'next-messages-btn';
      header.append(el('span', 'header-btn-label', { textContent: 'Next' }), el('span', 'nm-count'));
      controls.insertBefore(header, document.getElementById('terminal-stop-btn')); // it comes and goes: behind Stop it would move that
    }
    const session = id ? sessionOf(id) : null;
    header.dataset.sessionId = id || '';
    const info = infoOf(id);
    const { count } = info;
    // Only while something waits. The first one is written from "…" beside it (header-more.js).
    header.hidden = !id || session?.type === 'terminal' || !count;
    header.querySelector('.nm-count').textContent = count || '';
    header.classList.toggle('nm-paused', pausedNow(info));
    const state = count ? `${count} ${count === 1 ? 'waits' : 'wait'}${info.paused ? ', paused' : ''}` : 'none waits';
    header.setAttribute('aria-label', `Next messages: ${state}`);
    header.title = `Messages for after this turn: ${state}${pausedNow(info) ? `. ${info.why}` : ''}`;
  }

  /** For both menus of a session. */
  function menuItems(session) {
    if (session.type === 'terminal') return [];
    const info = infoOf(session.sessionId);
    return [{
      label: 'Next messages…', icon: PICONS.list(14), onClick: () => open(session.sessionId),
      hint: info.count ? `${info.count}${info.paused ? ', paused' : ''}` : '',
    }];
  }

  const deletedOf = []; // the sessions whose deleted messages Undo has

  function changed({ id, was, ...info }) {
    if (was) {
      waiting.delete(was);
      window.TypedDrafts?.move(draftOf(was), draftOf(id));
      for (const place of window.TypedDrafts?.adopt(editOf(was, '')) || []) window.TypedDrafts.move(place, editOf(id, place.slice(editOf(was, '').length)));
      if (shown?.id === was) shown.id = id;
      for (const one of deletedOf) if (one.id === was) one.id = id;
    }
    waiting.set(id, info);
    if (header && [id, was].includes(header.dataset.sessionId)) showInHeader(activeSessionId);
    if (shown?.id === id) shown.refresh();
  }

  // --- The panel ---

  const timeOf = (ms) => new Date(ms).toLocaleString(undefined, new Date(ms).toDateString() === new Date().toDateString()
    ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  function open(sessionId) {
    if (shown || !sessionId) return;
    const session = sessionOf(sessionId);
    let isOpen = true;
    let view = null;
    let editing = null; // { itemId, row, isChanged } while one message is edited
    let asked = 0;      // the newest answer of main counts, not the last to arrive
    const rows = new Map(); // id of a message → its row

    // new-session-overlay: one of the classes by which the app knows a dialog.
    const overlay = el('div', 'new-session-overlay nm-overlay');
    const box = el('div', 'nm-box');
    const state = el('span', 'nm-state', { role: 'status' });
    const toggle = button('nm-btn', 'Pause', () => act(() => (view?.paused ? call('goOn', shown.id, view.why) : call('pause', shown.id))));
    const problem = el('div', 'nm-problem', { role: 'alert' });
    const notice = el('div', 'nm-notice', { role: 'status' });
    const list = el('ol', 'nm-list', { 'aria-label': 'Messages that wait' });
    const field = el('textarea', 'settings-input nm-field', { rows: 3, 'aria-label': 'New message', placeholder: 'What comes after this turn?', value: window.TypedDrafts?.take(draftOf(sessionId)) || '' });
    const keepField = () => window.TypedDrafts?.keep(draftOf(shown?.id ?? sessionId), field.value);
    field.addEventListener('input', keepField);
    const addBtn = button('new-session-start-btn', 'Add', add);
    KeyTitles.put(addBtn, 'Add the message', 'dialog-save');
    const form = el('div', 'nm-form', {}, field);
    const sentTitle = el('h4', 'nm-sent-title', { textContent: 'Sent last', id: 'nm-sent-title' });
    const sent = el('ul', 'nm-sent', { 'aria-labelledby': 'nm-sent-title' });
    box.append(
      el('h3', 'nm-title', { textContent: 'Next messages' }),
      el('div', 'nm-name', { textContent: (session && SessionChains.nameOf(session)) || 'New session' }),
      el('p', 'nm-about', { textContent: ABOUT }),
      el('div', 'nm-bar', {}, state, toggle), problem, notice, list, form, sentTitle, sent,
      el('div', 'nm-foot', {}, button('new-session-cancel-btn', 'Close', close), addBtn));
    overlay.append(box);

    function close() {
      if (!isOpen) return;
      isOpen = false;
      keepField();
      shown = null;
      overlay.remove();
      keys.release();
    }
    /** Not with a change to a message that is not saved. What stands in the field below is kept. */
    async function leave() {
      if (editing?.isChanged() && !await confirmDialog('What you changed is lost.', { title: 'Close without saving the message?', confirm: 'Discard', danger: true })) return;
      editing?.forget();
      close();
    }

    /** Runs one action of main and says what went wrong. */
    async function act(action, then) {
      problem.textContent = '';
      const undo = [...notice.childNodes];
      const hadFocus = notice.contains(document.activeElement) && document.activeElement;
      notice.replaceChildren();
      try {
        const reply = await action();
        await refresh();
        if (isOpen) then?.(reply);
        return true;
      } catch (err) {
        if (isOpen) {
          problem.textContent = err.message;
          notice.replaceChildren(...undo); // the text of a deleted message is nowhere else
          if (hadFocus) hadFocus.focus();
        }
        return false;
      }
    }

    /** @files, /commands, and files that are dropped or pasted. */
    function takesPaths(input) {
      const folder = () => session?.projectPath || '';
      window.CompletePaths.attach(input, { folder });
      return window.FieldFiles.attach(input, { folder, problem: (text) => { problem.textContent = text; } });
    }

    let adding = false;
    async function add() {
      if (adding) return;
      adding = true;
      if (files.isBusy() && !await files.done()) { adding = false; return; }
      const text = field.value;
      const { id } = shown;
      await act(async () => {
        await call('add', id, text);
        // At once, also when the panel was closed meanwhile, or opened again: it is in the list now, and would go twice.
        if (shown?.id === id) shown.added(text);
        else if (window.TypedDrafts?.take(draftOf(id)) === text) window.TypedDrafts.drop(draftOf(id));
      }, () => {
        field.focus();
        list.lastElementChild?.scrollIntoView({ block: 'nearest' });
      });
      adding = false;
    }

    async function refresh() {
      const mine = ++asked;
      const answer = await call('list', shown.id);
      if (!isOpen || mine !== asked) return;
      view = answer;
      draw();
    }

    // --- One message ---

    function rowOf(item) {
      const row = el('li', 'nm-item', { 'data-id': item.id });
      const tool = (action, label, name, onclick) => button('nm-btn nm-tool', label, onclick, { 'data-action': action, title: name });
      const move = (by, action) => () => act(() => call('move', shown.id, item.id, by), () => focusOn(item.id, action));
      row.append(
        el('div', 'nm-text', { textContent: item.text }),
        el('div', 'nm-tools', {},
          tool('send', 'Send now', 'Send now, before the others', () => act(() => call('sendNow', shown.id, item.id, view.why || ''), ({ sent: gone, why }) => {
            if (!gone) problem.textContent = `Not sent. ${why}`;
            else focusOn();
          })),
          tool('edit', 'Edit', 'Edit', () => edit(item.id)),
          tool('up', '↑', 'Move up', move(-1, 'up')),
          tool('down', '↓', 'Move down', move(1, 'down')),
          tool('delete', 'Delete', 'Delete', () => remove(item.id))));
      return row;
    }

    function remove(itemId) {
      const { text } = view.items.find((one) => one.id === itemId) || {};
      act(() => call('remove', shown.id, itemId), ({ at }) => {
        // Its text is nowhere else, so it can be brought back when this box is closed too.
        const of = { id: shown.id };
        deletedOf.push(of);
        if (deletedOf.length > 20) deletedOf.shift(); // as many as the list of Undos has
        const kept = window.UndoList?.add({ text: `Deleted the next message “${text.replace(/\s+/g, ' ').slice(0, 60)}”`, run: () => call('add', of.id, text, at)
          .catch((err) => sayFailure('The message was not brought back', err, `Its text: ${text}`)) });
        const undo = button('nm-btn', 'Undo', () => act(() => call('add', shown.id, text, at), (made) => { window.UndoList?.drop(kept); focusOn(made.itemId, 'delete'); }));
        notice.replaceChildren('The message was deleted. ', undo);
        undo.focus();
      });
    }

    function edit(itemId) {
      if (editing) { editing.row.querySelector('textarea').focus(); return; }
      const item = view.items.find((one) => one.id === itemId);
      if (!item) return;
      const input = el('textarea', 'settings-input nm-field', { rows: 5, value: item.text, 'aria-label': 'Message' });
      const start = input.value;
      const panel = shown; // its session can get another id
      const place = () => editOf(panel.id, itemId);
      const kept = window.TypedDrafts?.take(place()); // was: the message it was made from
      input.value = kept?.text ?? kept ?? start;
      const forget = () => window.TypedDrafts?.drop(place());
      input.addEventListener('input', () => { if (input.value === start) forget(); else window.TypedDrafts?.keep(place(), { text: input.value, was: kept?.was ?? start }); });
      const back = () => { forget(); editing = null; draw(); focusOn(itemId, 'edit'); };
      const files = takesPaths(input);
      const save = async () => {
        if (files.isBusy() && (!await files.done() || editing?.itemId !== itemId)) return;
        act(() => call('edit', shown.id, itemId, input.value, item.text).then(() => { forget(); editing = null; }), () => focusOn(itemId, 'edit'));
      };
      const saveBtn = button('nm-btn', 'Save', save);
      KeyTitles.put(saveBtn, 'Save the message', 'dialog-save');
      const row = el('li', 'nm-item nm-editing', { 'data-id': itemId }, input,
        el('div', 'nm-tools', {}, button('nm-btn', 'Cancel', () => editing.cancel()), saveBtn));
      if (kept) window.KeptText?.mark(input, { verb: 'save', isChanged: kept.was !== undefined && kept.was !== start });
      editing = {
        itemId, row, save, forget, isChanged: () => input.value !== start,
        async cancel() {
          if (editing.isChanged() && !await confirmDialog('', { title: 'Discard your changes to this message?', confirm: 'Discard', danger: true })) return;
          problem.textContent = '';
          back();
        },
      };
      draw();
      input.focus();
      row.scrollIntoView({ block: 'nearest' }); // with its buttons, in a low window
    }

    /** A button of a message; else the field for a new one. */
    function focusOn(itemId, action) {
      const found = itemId && rows.get(itemId)?.querySelector(`[data-action="${action}"]`);
      (found || field).focus();
    }

    function draw() {
      const active = document.activeElement;
      const at = active?.closest?.('.nm-item') ? { id: active.closest('.nm-item').dataset.id, action: active.dataset.action } : null;
      const { items } = view;
      const texts = new Map(items.map((item) => [item.id, item.text]));
      for (const [id, row] of rows) if (row.querySelector('.nm-text')?.textContent !== texts.get(id)) rows.delete(id);
      for (const item of items) if (!rows.has(item.id)) rows.set(item.id, rowOf(item));
      const wanted = items.map((item) => (item.id === editing?.itemId ? editing.row : rows.get(item.id)));
      // The message was sent while it was edited: what is typed stays until the user lets it go.
      if (editing && !texts.has(editing.itemId)) wanted.unshift(editing.row);
      for (const row of [...list.children]) if (!wanted.includes(row)) row.remove();
      wanted.forEach((row, i) => { if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null); });

      items.forEach((item, i) => {
        const row = rows.get(item.id);
        const isSending = view.sending === item.id;
        row.classList.toggle('nm-sending', isSending);
        for (const tool of row.querySelectorAll('.nm-tool')) {
          const { action } = tool.dataset;
          const off = isSending || (action === 'up' && i === 0) || (action === 'down' && i === items.length - 1);
          tool.setAttribute('aria-disabled', String(off));
          tool.setAttribute('aria-label', `${tool.title}: message ${i + 1}, ${item.text.trim().slice(0, 60)}`);
        }
      });

      const says = view.paused ? `Paused. ${view.why}`
        : view.sending ? 'The next one is being sent.' : items.length ? view.state : 'No message waits.';
      if (state.textContent !== says) state.textContent = says; // a screen reader reads it at every change
      state.classList.toggle('nm-is-paused', view.paused);
      toggle.textContent = view.paused ? 'Go on' : 'Pause';
      sentTitle.hidden = sent.hidden = !view.sent.length;
      sent.replaceChildren(...view.sent.map(({ text, atMs }) => el('li', '', {},
        el('time', 'nm-time', { dateTime: new Date(atMs).toISOString(), textContent: timeOf(atMs) }),
        el('span', 'nm-sent-text', { textContent: text.trim().split('\n')[0].slice(0, 300), title: text.slice(0, 2000) }))));
      // The row that had the keyboard was moved, which takes it away; or was drawn again; or is gone.
      if (at && !list.contains(document.activeElement)) {
        if (active.isConnected) active.focus();
        else focusOn(at.id, at.action);
      }
    }

    box.addEventListener('click', (e) => { // before the button's own
      // The second click of a double click meets what the first has put there: Go on in the place of Pause.
      const isSecond = e.detail > 1 && e.target.closest('button');
      if (isSecond || e.target.closest('[aria-disabled="true"]')) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation(); // nothing typed here is a shortcut of the page
      if (e.isComposing || e.keyCode === 229) return;
      const inEdit = !!editing?.row.contains(e.target);
      if (e.key === 'Escape') {
        e.preventDefault();
        ignoreHeldKey();
        if (inEdit) editing.cancel(); else leave();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.matches('textarea')) {
        e.preventDefault();
        if (!e.repeat) { if (inEdit) editing.save(); else add(); }
      } else if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target.matches('button')) e.preventDefault();
    });
    let pressed = false;
    overlay.addEventListener('mousedown', (e) => { pressed = e.target === overlay; if (pressed) e.preventDefault(); });
    overlay.addEventListener('click', (e) => { if (pressed && e.target === overlay) leave(); });

    const files = takesPaths(field);
    const safeRefresh = () => refresh().catch((err) => { if (isOpen) problem.textContent = err.message; });
    shown = {
      id: sessionId, refresh: safeRefresh,
      added(text) {
        if (field.value === text) { field.value = ''; window.KeptText?.clear(field); }
        keepField();
      },
    };
    window.SavedPrompts?.addButton(field, {
      place: () => ({ folder: session?.projectPath || '', name: (session && projectForSession(session)?.project.name) || '' }),
    });
    document.body.append(overlay);
    window.KeptText?.mark(field);
    const keys = holdDialogKeys(overlay, { start: () => field.focus() });
    field.focus();
    safeRefresh();
  }

  /** "Continue in new session": what still waits goes along (ctx-handoff.js). */
  const follow = (oldId, newId) => call('follow', oldId, newId).catch((err) => console.error('[next-messages]', err));

  window.NextMessages = { open, menuItems, showInHeader, follow };

  window.api.onNextMessagesChanged(changed);
  // The session is in another window now, and what was typed for it goes there too.
  window.api.onReleaseSession?.((id) => {
    if (shown?.id === id) return; // still open here
    const drafts = window.TypedDrafts;
    for (const place of [draftOf(id), ...(drafts?.places(editOf(id, '')) || [])]) if (drafts?.has(place)) drafts.leave(place);
  });
  call('all').then((all) => {
    for (const [id, info] of Object.entries(all)) if (!waiting.has(id)) waiting.set(id, info);
    if (header) showInHeader(activeSessionId);
  }, (err) => console.error('[next-messages]', err));
})();
