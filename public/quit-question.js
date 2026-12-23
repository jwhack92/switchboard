// The question before a quit that would stop work. Main decides when it comes
// and what it says (quit-question.js in the root); this shows it and answers.
//
// Not confirmDialog(): that one waits its turn behind a dialog that is open,
// where nobody would see why the app does not close. This is a <dialog> shown
// as a modal: it lies above everything, and the browser lets nothing behind it
// take the keyboard. It looks the same (style.css, .app-dialog).
(function () {
  /** What comes sooner was meant for what was there before: the second click of a double-click, typing. */
  const GUARD_MS = 350;

  let open = null; // { token, dialog, first, finish, openedAt } while it is on screen

  const el = (...args) => makeEl(...args); // utils.js

  const fileName = (filePath) => String(filePath).split(/[\\/]/).pop();

  /** The names of what holds text that is not saved in this window. */
  function unsavedNames() {
    const names = [];
    // One part of the page that fails must not hide the others.
    const add = (read) => { try { names.push(...read()); } catch (err) { console.error('[quit] unsaved text:', err); } };
    // Every file with text that is not saved, one in a tab behind too (unsaved-reload.js).
    // What is kept for the next start is not lost (typed-drafts.js).
    window.keepUnsavedTexts?.();
    add(() => (window.unsavedTexts?.() ?? []).filter((one) => !window.isTextKept?.(one.filePath)).map((one) => fileName(one.filePath)));
    if (typeof filePanelState !== 'undefined') {
      add(() => [...filePanelState.values()].flatMap((state) => state.tabs.tabs)
        .filter((tab) => {
          if (tab.type !== 'diff' || tab.resolved) return false;
          tab.lookForDraft?.(); // the last keys may not have been looked at yet
          return typeof tab.draft === 'string' && tab.draft !== tab.savedContent;
        })
        .map((tab) => `${fileName(tab.filePath)} (diff)`));
    }
    // What stands in a dialog (dialogs.js holdFields).
    add(() => [...document.querySelectorAll('.new-session-overlay, .add-project-overlay')].map((overlay) => overlay.unsavedName?.()).filter(Boolean));
    add(() => (window.settingsUnsaved?.() ? ['the settings'] : []));
    // Not written to the disk: it looks like a password, or there is no room.
    add(() => window.TypedDrafts?.looseNames() || []);
    return names;
  }

  /** One paragraph and what it is about: { intro, sessions, more, lines }. */
  function listOf(part, finish) {
    const intro = el('p', 'quit-question-intro', part.intro);
    const list = el('ul', 'quit-question-list');
    for (const session of part.sessions) {
      const item = el('li');
      const go = el('button', 'quit-question-session');
      go.title = 'Go to this session and do not quit';
      go.append(el('span', 'quit-question-name', cleanDisplayName(session.name) || session.name), ' ', el('span', 'quit-question-does', session.does));
      go.addEventListener('click', () => finish({ open: session.id }));
      item.append(go);
      list.append(item);
    }
    if (part.more) list.append(el('li', 'quit-question-line', `and ${part.more} more`));
    for (const line of part.lines) list.append(el('li', 'quit-question-line', line));
    return list.childElementCount ? [intro, list] : [];
  }

  function build(question, finish) {
    const dialog = el('dialog', 'quit-question');
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-labelledby', 'quit-question-title');
    dialog.setAttribute('aria-describedby', 'quit-question-intro quit-question-back');
    const box = el('div', 'add-project-dialog app-dialog');
    const title = el('h3', '', question.title);
    title.id = 'quit-question-title';
    // What can go on without the app stands first (quit-work.js).
    const lists = [...(question.goesOn ? listOf(question.goesOn, finish) : []), ...listOf(question, finish)];
    if (lists[0]) lists[0].id = 'quit-question-intro';

    const back = el('p', 'quit-question-back', question.back);
    back.id = 'quit-question-back';
    const actions = el('div', 'add-project-actions');
    const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
    cancel.addEventListener('click', () => finish(null));
    actions.append(cancel);
    // The red one is always the one that ends the most.
    const addChoice = (label, answer, danger) => {
      if (!label) return null;
      const button = el('button', `add-project-add-btn${danger ? ' app-dialog-danger' : ''}`, label);
      button.addEventListener('click', () => finish(answer));
      actions.append(button);
      return button;
    };
    const keep = addChoice(question.keep, 'keep', !question.confirm);
    addChoice(question.confirm, 'stop', true);
    box.append(title, ...lists, back, actions);
    dialog.append(box);
    // Nothing is lost by the choice that lets everything go on. When something stops in any case, there is no such choice.
    const losesNothing = question.keep && question.confirm && !question.sessions.length && !question.lines.length;
    return { dialog, first: losesNothing ? keep : cancel };
  }

  function show(token, question) {
    if (open) {
      if (open.token === token && open.dialog.isConnected) { open.first.focus(); return; }
      open.close();
    }
    const previous = document.activeElement;
    const close = () => {
      open = null;
      // Not dialog.close(): that gives the keyboard back while the dialog is still there, and a layer behind would not take it.
      dialog.remove();
    };
    const finish = (answer) => {
      if (open?.token !== token || performance.now() - open.openedAt < GUARD_MS) return;
      const { byKey } = open;
      close();
      // A key that is still down must not go on into the terminal.
      if (byKey) ignoreHeldKey();
      restoreFocusAfterAppDialog(previous);
      if (answer !== 'keep' && answer !== 'stop') window.UnsentText?.seen?.();
      window.api.replyQuitQuestion('answer', token, answer);
    };
    const { dialog, first } = build(question, finish);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    document.body.append(dialog);
    noteLayer(dialog, () => first.focus(), previous); // dialog-keys.js
    dialog.showModal();
    open = { token, dialog, first, finish, close, openedAt: performance.now(), byKey: false };
    globalThis.logShown?.('question before a quit');
    first.focus();
  }

  // Registered as the page loads, so it comes before the listeners of the
  // dialogs behind the question, and of the app's shortcuts.
  function onKey(e) {
    if (!open) return;
    e.stopImmediatePropagation();
    if (e.type !== 'keydown' || e.ctrlKey || e.altKey || e.metaKey) return;
    const buttons = [...open.dialog.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement);
    const step = { Tab: e.shiftKey ? -1 : 1, ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      buttons[(at + step + buttons.length) % buttons.length].focus();
    } else if (['Escape', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      if (e.repeat) return; // still down from before
      open.byKey = true;
      if (e.key === 'Escape') open.finish(null);
      else if (at >= 0) buttons[at].click();
      else open.first.focus();
      if (open) open.byKey = false;
    }
  }
  for (const type of ['keydown', 'keypress', 'keyup']) window.addEventListener(type, onKey, true);

  window.api.onQuitQuestion?.((step, token, data) => {
    if (step === 'close') {
      if (open?.token !== token) return;
      open.close();
      restoreFocusAfterAppDialog(null);
    } else if (step === 'look') {
      try { window.UnsentText?.reportAll(); } catch (err) { console.error('[quit] text at the prompts:', err); }
      const reply = () => window.api.replyQuitQuestion('look', token, unsavedNames());
      const saving = window.settingsAnswered?.();
      if (saving) saving.then(reply, reply); else reply();
    }
    else if (step === 'ask') {
      show(token, data);
      window.api.replyQuitQuestion('ask', token, true);
    }
  });
})();
