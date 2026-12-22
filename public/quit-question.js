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

  let open = null; // { token, dialog, cancel, finish, openedAt } while it is on screen

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (tag === 'button') node.type = 'button';
    if (text) node.textContent = text; // names come from transcripts and files: text, never markup
    return node;
  }

  const fileName = (filePath) => String(filePath).split(/[\\/]/).pop();

  /** The names of what holds text that is not saved in this window. */
  function unsavedNames() {
    const names = [];
    // One part of the page that fails must not hide the others.
    const add = (read) => { try { names.push(...read()); } catch (err) { console.error('[quit] unsaved text:', err); } };
    if (typeof ViewerPanel !== 'undefined') {
      for (const panel of ViewerPanel.all) {
        add(() => [...panel._drafts.keys(), ...panel._aside.keys(), ...(panel.isDirty() ? [panel.filePath] : [])].map(fileName));
      }
      // Kept over a reload (unsaved-reload.js), and in no viewer until its file is opened.
      add(() => [...ViewerPanel.reloaded.keys()].map(fileName));
    }
    if (typeof filePanelState !== 'undefined') {
      add(() => [...filePanelState.values()].map((state) => state.currentTab)
        .filter((tab) => {
          if (!tab || tab.type !== 'diff' || tab.resolved) return false;
          tab.lookForDraft?.(); // the last keys may not have been looked at yet
          return typeof tab.draft === 'string' && tab.draft !== tab.savedContent;
        })
        .map((tab) => `${fileName(tab.filePath)} (diff)`));
    }
    add(() => (window.SavedPrompts?.hasUnsaved() ? ['a saved prompt'] : []));
    return names;
  }

  function build(question, finish) {
    const dialog = el('dialog', 'quit-question');
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-labelledby', 'quit-question-title');
    dialog.setAttribute('aria-describedby', 'quit-question-intro quit-question-back');
    const box = el('div', 'add-project-dialog app-dialog');
    const title = el('h3', '', question.title);
    title.id = 'quit-question-title';
    const intro = el('p', 'quit-question-intro', question.intro);
    intro.id = 'quit-question-intro';

    const list = el('ul', 'quit-question-list');
    for (const session of question.sessions) {
      const item = el('li');
      const go = el('button', 'quit-question-session');
      go.title = 'Go to this session and do not quit';
      go.append(el('span', 'quit-question-name', cleanDisplayName(session.name) || session.name), ' ', el('span', 'quit-question-does', session.does));
      go.addEventListener('click', () => finish({ open: session.id }));
      item.append(go);
      list.append(item);
    }
    if (question.more) list.append(el('li', 'quit-question-line', `and ${question.more} more`));
    for (const line of question.lines) list.append(el('li', 'quit-question-line', line));

    const back = el('p', 'quit-question-back', question.back);
    back.id = 'quit-question-back';
    const actions = el('div', 'add-project-actions');
    const cancel = el('button', 'add-project-cancel-btn', 'Cancel');
    cancel.addEventListener('click', () => finish(null));
    const confirm = el('button', 'add-project-add-btn app-dialog-danger', question.confirm);
    confirm.addEventListener('click', () => finish('stop'));
    actions.append(cancel, confirm);
    box.append(title, intro, list, back, actions);
    dialog.append(box);
    return { dialog, cancel };
  }

  function show(token, question) {
    if (open) {
      if (open.token === token && open.dialog.isConnected) { open.cancel.focus(); return; }
      open.close();
    }
    const previous = document.activeElement;
    const close = () => {
      open = null;
      dialog.close();
      dialog.remove();
    };
    const finish = (answer) => {
      if (open?.token !== token || performance.now() - open.openedAt < GUARD_MS) return;
      const { byKey } = open;
      close();
      // A key that is still down must not go on into the terminal.
      if (byKey) ignoreHeldKey();
      // Another dialog that was open keeps the keyboard; close() gave it back.
      if (!document.querySelector('.app-dialog-overlay')) restoreFocusAfterAppDialog(previous);
      window.api.replyQuitQuestion('answer', token, answer);
    };
    const { dialog, cancel } = build(question, finish);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    document.body.append(dialog);
    dialog.showModal();
    open = { token, dialog, cancel, finish, close, openedAt: performance.now(), byKey: false };
    globalThis.logShown?.('question before a quit');
    cancel.focus();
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
      else open.cancel.focus();
      if (open) open.byKey = false;
    }
  }
  for (const type of ['keydown', 'keypress', 'keyup']) window.addEventListener(type, onKey, true);

  window.api.onQuitQuestion?.((step, token, data) => {
    if (step === 'look') window.api.replyQuitQuestion('look', token, unsavedNames());
    else if (step === 'ask') {
      show(token, data);
      window.api.replyQuitQuestion('ask', token, true);
    }
  });
})();
