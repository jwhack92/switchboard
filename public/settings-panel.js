// The Settings page, of the app and of a folder: it opens over what is on screen, is filled, and
// closes again. Its form is made by settings-rows.js from the list in settings-list.js; every
// change is saved at once by settings-save.js, so there is no Save and nothing to throw away.

(function () {
  const settingsViewer = document.getElementById('settings-viewer');
  const settingsViewerTitle = document.getElementById('settings-viewer-title');
  const settingsViewerBody = document.getElementById('settings-viewer-body');

  // What was on screen when settings opened (view-return.js).
  let covered = null;
  const displayOf = (id) => document.getElementById(id).style.display;

  /** isKept: only out of sight. What was typed is there again with the gear (settings-find.js) and with Back. */
  function closeSettingsViewer({ isKept = false } = {}) {
    window._settingsSave?.flush();
    if (!isKept) window._settingsOf = null; // what the form holds is done with
    // It waits for what is being saved: by then the user may have opened something else.
    if (settingsViewer.style.display === 'none') return;
    settingsViewer.style.display = 'none';
    const activeSessionId = sessionStorage.getItem('activeSessionId') || null;
    const views = window.ViewReturn.viewsAfterSettings(covered, {
      terminal: !!(activeSessionId && window._openSessions && window._openSessions.has(activeSessionId)),
      grid: sessionStorage.getItem('gridViewActive') === '1',
      task: typeof activeTaskView !== 'undefined' && !!activeTaskView,
      projectPage: displayOf('project-viewer') !== 'none',
    });
    for (const [id, display] of Object.entries(views)) document.getElementById(id).style.display = display;
    // The notes can have come beside them meanwhile. All projects stand only beside the sessions, and Changes beside
    // its own list: each would take that list back.
    if ((window.ProjectsOverview?.isOpen() && activeTab !== 'sessions') || (window.ChangesPage?.isOpen() && activeTab !== 'changes')) showPaneAfterProject(); // projects-view.js
    else if (window.ChangesPage?.isOpen()) window.ChangesPage.show(); // with what was written meanwhile
    // The button that closed them is out of sight now, and would keep the keyboard.
    // They can close a moment later: the user may be in another field by then.
    if (displayOf('terminal-area') !== 'none') {
      const at = document.activeElement;
      restoreFocusAfterAppDialog(settingsViewer.contains(at) ? null : at);
      return;
    }
    const at = document.activeElement;
    const page = [window.ProjectsOverview, window.FolderPage].find((one) => one?.isOpen());
    if (page && (!at || at === document.body || settingsViewer.contains(at))) page.showAgain(); // the keyboard goes to it
    else window.keyboardSomewhere?.();
  }

  /** Back to the form the user left without closing it, with what was typed. False: there is none for these. */
  function returnToSettings(scope, projectPath) {
    const of = window._settingsOf;
    if (!of || of.scope !== scope || of.projectPath !== projectPath) return false;
    if (settingsViewer.style.display === 'none') {
      covered = window.ViewReturn.coveredViews(displayOf);
      for (const id of Object.keys(covered)) document.getElementById(id).style.display = 'none';
      settingsViewer.style.display = 'flex';
    }
    return true;
  }

  // One listener for the window, which finds the form that is on the page then.
  // The preload can't take one off again: one per opening kept every form.
  let listeningForUpdates = false;
  function listenForUpdates() {
    if (listeningForUpdates) return;
    listeningForUpdates = true;
    window.api.onUpdaterEvent((type, data) => {
      const updateStatusEl = settingsViewerBody.querySelector('#sv-update-status');
      if (!updateStatusEl) return;
      updateStatusEl.ariaLive = type === 'download-progress' ? 'off' : 'polite'; // not every percent is read out
      switch (type) {
        case 'checking': updateStatusEl.textContent = '\u2014 checking\u2026'; break;
        case 'update-available': updateStatusEl.textContent = `\u2014 v${data.version} available`; break;
        case 'update-not-available': updateStatusEl.textContent = '\u2014 up to date'; break;
        case 'download-progress': updateStatusEl.textContent = `\u2014 downloading ${Math.round(data.percent)}%`; break;
        case 'update-downloaded': updateStatusEl.textContent = `\u2014 v${data.version} ready, restart to update`; break;
        case 'error': updateStatusEl.textContent = '\u2014 this did not work. Look whether this computer is online, then try again.'; break;
      }
    });
  }

  // Over all openings of this window: which groups are open behind "More", and what was found
  // the last time, so that a list is full at once.
  const openGroups = new Set();
  let shells = [];
  let voices = [];

  const quiet = async (ask, none) => { try { return (await ask()) ?? none; } catch { return none; } };

  async function openSettingsViewer(scope, projectPath) {
    const stillWanted = globalThis.takeViewTurn?.(); // a session that opens late stays behind this
    const isProject = scope === 'project';
    const settingsKey = isProject ? 'project:' + projectPath : 'global';
    await window._settingsSave?.flush(); // the form that is there: what is read now has it
    // The app's real defaults. Every fallback below comes from here so the page
    // can never show a value the app would not itself have used.
    // What stands in the form is read before it is drawn, or it would grow under the pointer.
    const [current, globalSettings, appDefaults, limits, knowledge, asking] = await Promise.all([
      Promise.resolve(window.api.getSetting(settingsKey)).then((row) => row || {}),
      isProject ? Promise.resolve(window.api.getSetting('global')).then((row) => row || {}) : {},
      quiet(() => window.api.getSettingDefaults(), {}),
      isProject && window.api.readCtxLimits ? quiet(() => window.api.readCtxLimits(projectPath), { error: 'There was no answer.' }) : null,
      !isProject && window.api.getKnowledgeFolders ? quiet(() => window.api.getKnowledgeFolders(), null) : null,
      !isProject && window.api.askNotes ? quiet(() => window.api.askNotes('state', {}), null) : null,
    ]);
    if (stillWanted && !stillWanted()) return; // the user has gone on, to the settings of another folder for one

    const shortName = isProject ? shortProjectPath(projectPath) : '';

    settingsViewerTitle.textContent = isProject ? 'Folder settings — ' + shortName : 'Global settings';

    // Show settings viewer, hide others
    // Another page than the one on screen begins at its top, not where the last one was left.
    const other = settingsViewer.style.display === 'none' || window._settingsOf?.scope !== scope || window._settingsOf?.projectPath !== projectPath;
    if (settingsViewer.style.display === 'none') covered = window.ViewReturn.coveredViews(displayOf);
    document.getElementById('placeholder').style.display = 'none';
    document.getElementById('terminal-area').style.display = 'none';
    document.getElementById('plan-viewer').style.display = 'none';
    document.getElementById('stats-viewer').style.display = 'none';
    document.getElementById('memory-viewer').style.display = 'none';
    document.getElementById('jsonl-viewer').style.display = 'none';
    window.AskPage?.hide();
    window.FolderPage?.hide();
    window.ProjectsOverview?.hide();
    window.ChangesPage?.hide();
    settingsViewer.style.display = 'flex';
    // Which ones they are, for Back and Forward (view-history.js).
    window._settingsOf = { scope, projectPath };
    if (typeof viewHistory !== 'undefined') viewHistory.changed();

    // --- The values ---

    // The two handoff limits are in a file of their own (ctx-limits.js in main), in tokens; here in thousands.
    const LIMITS = { 'sv-ctx-limit': 'ctxLimit', 'sv-ctx-rearm': 'ctxRearm' };
    const entries = window.SettingsList.settingsOf(isProject).map((entry) => (LIMITS[entry.id] ? { ...entry, key: LIMITS[entry.id] } : entry));
    const thousands = (tokens) => (tokens == null ? undefined : tokens / 1000);
    const row = { ...current };
    const limitDefaults = { ctxLimit: thousands(limits?.defaults?.limit) ?? 400, ctxRearm: thousands(limits?.defaults?.rearm) ?? 150 };
    if (limits?.own) Object.assign(row, { ctxLimit: thousands(limits.own.limit), ctxRearm: thousands(limits.own.rearm) });
    // What counts where a folder has no value of its own, and the app where nothing was chosen.
    const under = { cardTexts: true, cardTextModel: 'claude-haiku-5-5', ...appDefaults, ...globalSettings, ...limitDefaults };
    const pick = window.SettingsSave.pick;
    const base = (key) => pick(under, key);

    const facts = {
      valueOf: ({ key }) => window.SettingsSave.valueOf(row, under, key),
      hasHide: !globalThis.isScratchFolder?.(projectPath), openGroups, mac: window.api.platform === 'darwin', shells, voices, sets: window.StartSets?.all() || [],
    };
    settingsViewerBody.innerHTML = window.SettingsRows.formHtml(isProject, { ...facts, valueOf: (entry) => facts.valueOf(entries.find(({ id }) => id === entry.id)) });

    const field = (id) => settingsViewerBody.querySelector('#' + id);
    nameFields(settingsViewerBody);
    // Or the first field is a whole sidebar of Tab away, and typing goes to what is covered.
    settingsViewerBody.tabIndex = -1;
    settingsViewerBody.role = 'region';
    settingsViewerBody.ariaLabel = 'Settings';
    settingsViewerBody.focus();
    if (other) settingsViewerBody.scrollTop = 0;
    const isHere = () => window._settingsSave === save; // no other form is on the page by now

    // --- Saving ---

    const said = document.getElementById('settings-said');
    const undoButton = document.getElementById('settings-undo');
    const sayDone = (text, entry) => {
      said.textContent = text;
      undoButton.style.visibility = entry ? 'visible' : 'hidden';
      undoButton.ariaLabel = entry ? `Undo: ${entry.label}` : 'Undo';
      undoButton.title = undoButton.ariaLabel;
    };
    sayDone('', null);

    async function write(patch, unset, was) {
      if (!Object.keys(patch).concat(unset).some((key) => key in limitDefaults)) return window.api.mergeSetting(settingsKey, patch, unset, was);
      // Only the one that was changed: the other may be another in the file by now.
      const tokens = (key) => (unset.includes(key) ? null : key in patch ? Math.round(patch[key] * 1000) : undefined);
      return (await window.api.writeCtxLimits(projectPath, tokens('ctxLimit'), tokens('ctxRearm'))) || { ok: false, error: '' };
    }

    /** Before what a slip is dear for. Fewer copies than there are now: the oldest are deleted, which nothing brings back. */
    function mayWrite({ key }, gb, now, isUndo) {
      const isFree = (mode) => [window.SettingsRows.DANGEROUS_SKIP, 'bypassPermissions'].includes(mode);
      if (key === 'permissionMode' && isFree(gb) && !isFree(now) && !isUndo) {
        return (async () => {
          const [title, text] = ['Let Claude do everything without asking?', `Sessions started ${isProject ? 'in this folder ' : ''}from now on change files and run commands without asking.`];
          if (!await confirmDialog(text, { title, confirm: 'Allow', danger: true })) return false;
          return true;
        })();
      }
      if (key !== 'keepCopiesGb' || !(gb > 0) || (now > 0 && gb >= now)) return null;
      return (async () => {
        const { bytes } = await quiet(() => window.api.sessionKeepOverview(), {});
        if (bytes <= gb * 1e9) return true;
        const [title, text] = ['Delete the oldest copies of sessions?', `${bytes === undefined ? 'How much the copies use now could not be read.' : `The copies use ${window.SessionKeep.sizeText(bytes)} now.`} The oldest over ${gb} GB are deleted.`];
        if (!await confirmDialog(text, { title, confirm: 'Delete', danger: true })) return false;
        return 'final';
      })();
    }

    let marks = null;
    let isWarned = false; // Escape has said once what is not saved
    const save = window.SettingsSave.create({
      entries: entries.filter(({ key }) => key), field, row, under, write, mayWrite, storeKey: `settings-typed:${settingsKey}`,
      changed: () => marks?.update(),
      told({ saved, isFinal, undone, stale, problem, text }) {
        if (!isHere()) return;
        if (saved) sayDone('Saved', isFinal ? null : saved);
        if (undone) sayDone('Undone', null);
        if (stale && (text || undoButton.style.visibility === 'visible')) sayDone(text || '', null);
        if (!problem) return;
        if (text) sayDone('Not saved', null); else if (said.textContent === 'Not saved' && !save.problems().length) sayDone('', null);
        isWarned = false;
        window.SettingsSay?.wrong(field(problem.id), text);
        if (!text || settingsViewer.style.display !== 'none') return;
        // The user has gone on to something else: said where it is seen.
        globalThis.showStatusNote?.({ key: 'settings-unsaved', error: true, ms: 20000, text: `${problem.label}: ${text}`,
          action: { label: 'Show', run: () => { if (!returnToSettings(scope, projectPath)) return openSettingsViewer(scope, projectPath); window.SettingsFind.reveal(problem.id); } } });
      },
    });
    window._settingsSave = save;
    undoButton.onclick = () => {
      const entry = save.undo();
      if (!entry) return;
      window.SettingsFind?.reveal(entry.id); // the button goes, and the eyes to what changed
    };

    // --- The marks: what differs from its default, and what a folder has of its own ---

    /** A value in words. */
    function inWords({ id, unit }, value) {
      if (typeof value === 'boolean') return value ? 'On' : 'Off';
      const option = [...(field(id).options || [])].find((one) => one.value === String(value));
      if (option) return option.textContent.trim();
      return String(value) ? `${value}${unit && !unit.startsWith('×') ? ` ${unit}` : ''}` : 'empty';
    }
    marks = window.SettingsMarks?.attach(settingsViewerBody.querySelector('.settings-form'), entries.filter(({ key }) => key).map((entry) => ({
      id: entry.id,
      say() {
        const { key } = entry;
        if (isProject && !(key in limitDefaults)) return save.isOwn(key) ? `Set for this folder. Global: ${inWords(entry, base(key))}` : '';
        return String(save.valueOf(key)) === String(base(key)) || base(key) === undefined ? '' : `Changed. Default: ${inWords(entry, base(key))}`;
      },
      reset: () => save.reset(entry.key),
    })));

    // --- What is known a moment later, each in the place it has already ---

    const lists = (key, found) => {
      Object.assign(facts, found);
      const entry = entries.find((one) => one.key === key);
      if (!isHere() || !field(entry.id)) return; // the form goes, and its open list loses the keyboard by it
      // Its list can be open under the pointer: it is full once that is closed.
      if (document.activeElement === field(entry.id)) { field(entry.id).addEventListener('blur', () => lists(key, found), { once: true }); return; }
      const html = window.SettingsRows.optionsHtml(entry, { ...facts, valueOf: () => save.valueOf(key) });
      if (field(entry.id).innerHTML !== html) field(entry.id).innerHTML = html;
    };
    if (isProject) {
      const note = limits?.error ? `The limits could not be read. ${limits.error}`
        : limits?.code === 'EVERSION' ? 'The file limits.json is from another version of the handoff hook. The built-in numbers count, and nothing can be saved here.'
          : limits?.code === 'ESIZE' ? 'The file limits.json is larger than 64 KB, so the handoff hook does not read it. The built-in numbers count, and nothing can be saved here.'
            : limits?.code ? `The file limits.json could not be read (${limits.code}). The built-in numbers count.` : '';
      const section = field('sv-ctx-limit')?.closest?.('.settings-section');
      if (section && !limits) section.style.display = 'none';
      if (section && note) section.querySelector('.settings-group-note').textContent = note;
    } else {
      notifySettings.wire(settingsViewerBody);
      anywhereSettings.wire(settingsViewerBody);
      window.SessionKeep?.showOverview(field('sv-keep-text'));
      quiet(() => window.api.ownUse?.(), null).then((use) => { if (isHere()) sayCardsUse(use); });
      window.KeysSettings?.attach(field('sv-keys'));
      window.LogSettings?.attach(settingsViewerBody);
      window.DataFolderSettings?.attach(settingsViewerBody);
      if (knowledge && typeof drawKnowledgeFolders === 'function') drawKnowledgeFolders(field('sv-knowledge'), knowledge.folders || []);
      if (typeof showKnowledgeFolders === 'function') void showKnowledgeFolders(field('sv-knowledge'));
      window.AskPageSettings?.attach(field('sv-ask'), asking);
      quiet(() => window.api.getShellProfiles(), []).then((found) => { shells = found; lists('shellProfile', { shells }); });
      // Chromium fills the voice list about a second after load, so ask the engine
      // rather than reading getVoices() directly here.
      quiet(() => window.tts?.loadVoices(), []).then((found) => {
        voices = found;
        lists('speechVoice', { voices });
        if (isHere() && !voices.length) field('sv-speech-voice-text').textContent = 'None was found on this computer, so nothing can be spoken.';
      });

      // Some programs take all they have started with them when they end. Then the setting must not promise more.
      const keepRunning = field('sv-keep-running');
      const sayLimit = async () => {
        if (keepRunning.checked && await window.api.sessionsEndWithStarter() === true) window.SettingsSay?.told(keepRunning, 'Not this time: Windows ends them with the program that started Switchboard.', { isQuiet: true });
      };
      keepRunning.addEventListener('change', sayLimit);
      sayLimit();

      field('sv-show-changed').addEventListener('click', () => window.SettingsFind.search('changed'));
      field('sv-keys-btn').addEventListener('click', () => window.Help.open('keys'));

      window.api.getAppVersion().then((v) => { if (isHere()) field('sv-current-version').textContent = `v${v}`; });
      window.showProgramPlace?.(field('sv-program')); // program-notice.js
      listenForUpdates();
      field('sv-check-updates-btn').addEventListener('click', () => {
        // What comes of it is told by the events; a failure is one of them.
        Promise.resolve(window.api.updaterCheck()).then((reply) => {
          if (!reply?.dev) return;
          field('sv-update-status').textContent = !window.SettingsList.updatesAtStart ? '— only an installed Switchboard can look for updates'
            : save.valueOf('updateAtStart') ? '— npm start looks for a new version, and installs it' : '— looking for one at the start is turned off';
        }, () => {});
      });

      // Everything grows with this one: the setting stays under the pointer.
      const scale = field('sv-ui-scale');
      scale.addEventListener('change', () => {
        const at = scale.getBoundingClientRect().top * devicePixelRatio;
        const stay = () => { settingsViewerBody.scrollTop += scale.getBoundingClientRect().top - at / devicePixelRatio; };
        window.addEventListener('resize', stay, { once: true });
        setTimeout(() => window.removeEventListener('resize', stay), 1000); // not for a window that is drawn larger later
      });

      // After an import the form is behind.
      window.SettingsCarry?.attach(settingsViewerBody, {
        reload: async () => { if (isHere() && settingsViewer.style.display !== 'none') await openSettingsViewer(scope, projectPath); },
      });
    }

    // --- Closing ---

    /** Escape, Close and the gear. What cannot be saved is shown once; it is kept, and there again the next time. */
    async function leave() {
      await save.flush();
      if (!isHere() || settingsViewer.style.display === 'none') return;
      const [wrong] = save.problems();
      if (wrong && !isWarned) {
        isWarned = true;
        window.SettingsFind?.reveal(wrong.entry.id);
        window.SettingsSay?.wrong(field(wrong.entry.id), wrong.text);
        return;
      }
      closeSettingsViewer();
    }
    document.getElementById('settings-close').onclick = leave;
    window.SettingsFind?.attach({ project: isProject, leave, isEdited: save.isUnsaved, setOpen: (id, isOpen) => openGroups[isOpen ? 'add' : 'delete'](id) });
    // The app is about to quit (quit-question.js): what can be saved is, and only the rest is a reason to ask.
    window.settingsUnsaved = () => { if (!window._settingsOf) return false; save.flush({ isLast: true }); return save.isUnsaved(); };
    // The same, once main has answered: a full disk refuses a moment later. Not for ever: a quit waits for this.
    window.settingsAnswered = () => (window._settingsOf ? Promise.race([save.flush({ isLast: true }), new Promise((resolve) => { setTimeout(resolve, 1000); })]) : null);

    field('sv-remove-btn')?.addEventListener('click', async () => {
      if (!await hideFolder(projectPath, shortName)) return; // hide-undo.js
      settingsViewer.style.display = 'none';
      document.getElementById('placeholder').style.display = 'flex';
    });

    listenForSaves();
    save.takeBack();
  }

  // Another window has saved, or Ctrl+wheel: the form shows it, but not over what is typed.
  let listeningForSaves = false;
  function sayCardsUse(use) {
    const line = settingsViewerBody.querySelector('#sv-card-texts-use');
    if (line) line.textContent = window.OwnUse?.cardsLine(use) || '';
  }
  function listenForSaves() {
    if (listeningForSaves) return;
    listeningForSaves = true;
    window.api.onSettingsChanged?.((patch) => {
      if (window._settingsOf?.scope === 'global') window._settingsSave?.take(patch);
      else if (window._settingsOf) window._settingsSave?.takeUnder(patch);
    });
    window.api.onOwnUseChanged?.(sayCardsUse);    // it goes on while the page is open
    // Those of one folder. Its handoff limits come in tokens.
    window.api.onFolderSettingsChanged?.((key, patch, unset) => {
      if (window._settingsOf?.scope !== 'project' || key !== `project:${window._settingsOf.projectPath}`) return;
      const limits = ['ctxLimit', 'ctxRearm'].filter((name) => name in patch);
      window._settingsSave?.take({ ...patch, ...Object.fromEntries(limits.map((name) => [name, patch[name] / 1000])) }, [...unset, ...limits.filter((name) => patch[name] === null)]);
    });
  }
  // The page is loaded again, or its window closes: what is typed goes to main before that. The settings
  // of a project and a start set save a field when it is left.
  globalThis.addEventListener?.('pagehide', () => {
    window._settingsSave?.flush({ isLast: true });
    if (document.activeElement?.closest?.('.ws-settings, .start-sets')) document.activeElement.blur();
  });

  // Expose globally
  window.openSettingsViewer = openSettingsViewer;
  window.closeSettingsViewer = closeSettingsViewer;
  window.returnToSettings = returnToSettings;
})();
