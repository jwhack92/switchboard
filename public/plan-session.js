// plan-session.js: the way from a plan back to the session that wrote it: a button in
// the toolbar of the Plans tab. When the user has changed the plan, it saves it and
// puts at the prompt of that session that it is to be read again. Nothing is sent.
//
//   PlanSession.show(filename)                 a plan was opened: whose is it?
//   PlanSession.save(filePath, content, base)  what the Save of the plans does
//
// Claude Code gives a session a name of three words ("slug" in its transcript), and its
// plan has that name. After /clear or a fork several sessions can have the same one.
//
// Depends on globals, when called: planPanel, sessionMap, activePtyIds, openSessions
// (app.js), goToSession (quick-switcher.js), sessionFilesName (session-files.js),
// PromptTyping, copyText, showCopyNote (copy-text.js), window.api.

(function () {
  'use strict';

  const changed = new Set(); // the plans that were saved here, and whose session was not told

  /** The session of a plan: of several the one that runs, then the one used last. Or null. */
  function sessionOf(filename, sessions, runs) {
    const slug = String(filename).replace(/\.md$/i, '');
    return [...sessions].filter((session) => session.slug === slug && session.type !== 'terminal' && !session.onlyCopy)
      .sort((a, b) => runs(b) - runs(a) || (a.archived || 0) - (b.archived || 0) || String(b.modified).localeCompare(String(a.modified)))[0] || null;
  }

  const textFor = (filePath) => `I changed the plan in ${filePath}. Read it again, and go by what it says now.`;

  if (typeof module !== 'undefined' && module.exports) module.exports = { sessionOf, textFor };
  if (typeof document === 'undefined') return;

  let button = null;
  let shown = ''; // the file name of the plan on screen

  const find = () => sessionOf(shown, sessionMap.values(), (session) => Number(activePtyIds.has(session.sessionId)));

  function show(filename) {
    shown = filename;
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'fp-toolbar-btn plan-session-btn';
      button.textContent = 'Back to its session';
      button.addEventListener('click', go);
      planPanel.toolbar.openBtn.before(button);
    }
    const session = find();
    button.hidden = !session;
    if (session) button.title = `Open “${sessionFilesName(session.sessionId)}”. If you changed the plan, it is saved, and the session's prompt says so. You send it.`;
  }

  async function save(filePath, content, base) {
    const result = await window.api.savePlan(filePath, content, base);
    if (result?.ok) changed.add(filePath);
    return result;
  }

  async function go() {
    const { filePath } = planPanel;
    if (planPanel.isDirty()) {
      planPanel.toolbar.saveBtn.click();
      await planPanel.saveDone();
      if (planPanel.isDirty()) return; // the panel says why it was not saved
    }
    const session = find();
    if (!session) return;
    const isOpen = openSessions.has(session.sessionId) && !openSessions.get(session.sessionId).closed;
    await goToSession({ session, running: false });
    if (!changed.delete(filePath)) return;
    const text = textFor(filePath);
    let why = '';
    try {
      const target = window.PromptTyping.targetOnScreen();
      if (target?.entry.session.sessionId !== session.sessionId) why = 'The session is not on screen in this window.';
      else ({ why } = await (isOpen ? window.PromptTyping.typeText(target, text, { atEmpty: true }) : window.PromptTyping.typeWhenReady(target, text)));
    } catch (err) {
      console.warn('[plan]', err);
      why = 'Something went wrong.';
    }
    if (!why) showCopyNote('The message about the plan is at the prompt. Press Enter to send it.');
    else if (await copyText(text)) showCopyNote(`Nothing was typed. ${why} The text is in the clipboard instead.`);
  }

  window.PlanSession = { show, save };
})();
