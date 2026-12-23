// Settings panel component
// Manages the global and project settings viewer UI.

(function () {
  const settingsViewer = document.getElementById('settings-viewer');
  const settingsViewerTitle = document.getElementById('settings-viewer-title');
  const settingsViewerBody = document.getElementById('settings-viewer-body');

  // What was on screen when settings opened (view-return.js).
  let covered = null;
  const displayOf = (id) => document.getElementById(id).style.display;

  function closeSettingsViewer() {
    window._settingsOf = null; // what the form holds is done with
    // Save closes a moment later: by then the user may have opened something else.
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
    // The button that closed them is out of sight now, and would keep the
    // keyboard. A save closes them later: the user may be in another field by then.
    if (displayOf('terminal-area') !== 'none') {
      const at = document.activeElement;
      restoreFocusAfterAppDialog(settingsViewer.contains(at) ? null : at);
    } else window.keyboardSomewhere?.();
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

  let form = null; // of the form that is on the page: { leave, hasEdits }

  /** The gear. Pressed again it closes them, as Escape does: it asks first when something was changed. */
  function toggleGlobalSettings() {
    const isGlobal = window._settingsOf?.scope === 'global';
    if (isGlobal && settingsViewer.style.display !== 'none') return form?.leave();
    // Left for another page with something typed in it: that is still there.
    if (isGlobal && form?.hasEdits()) return returnToSettings('global', window._settingsOf.projectPath);
    return openSettingsViewer('global');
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

  async function openSettingsViewer(scope, projectPath) {
    const stillWanted = globalThis.takeViewTurn?.(); // a session that opens late stays behind this
    const isProject = scope === 'project';
    const settingsKey = isProject ? 'project:' + projectPath : 'global';
    const current = (await window.api.getSetting(settingsKey)) || {};
    const globalSettings = isProject ? ((await window.api.getSetting('global')) || {}) : {};
    // The app's real defaults. Every fallback below comes from here so the panel
    // can never show a value the app would not itself have used — the literals
    // that used to be inline had already drifted (visibleSessionCount was 10
    // here and 5 in main.js).
    let appDefaults = {};
    try {
      if (typeof window.api.getSettingDefaults === 'function') {
        appDefaults = (await window.api.getSettingDefaults()) || {};
      }
    } catch { appDefaults = {}; }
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
    settingsViewer.style.display = 'flex';
    // Which ones they are, for Back and Forward (view-history.js).
    window._settingsOf = { scope, projectPath };
    if (typeof viewHistory !== 'undefined') viewHistory.changed();

    // The permission picker is one control over two keys, and "Default (none)"
    // is saved as permissionMode null, so for it the project's own choice is
    // "either key is stored", whatever the value.
    function usesGlobal(fieldName) {
      if (fieldName === 'permissionMode') {
        return current.permissionMode === undefined && current.dangerouslySkipPermissions === undefined;
      }
      return current[fieldName] === undefined || current[fieldName] === null;
    }

    function useGlobalCheckbox(fieldName) {
      if (!isProject) return '';
      const useGlobal = usesGlobal(fieldName);
      return `<label class="settings-use-global"><input type="checkbox" data-field="${fieldName}" class="use-global-cb" ${useGlobal ? 'checked' : ''}> Use global default</label>`;
    }

    function fieldValue(fieldName, fallback) {
      const base = appDefaults[fieldName] !== undefined ? appDefaults[fieldName] : fallback;
      if (isProject && (fieldName === 'permissionMode' ? current[fieldName] === undefined : usesGlobal(fieldName))) {
        return globalSettings[fieldName] !== undefined ? globalSettings[fieldName] : base;
      }
      return current[fieldName] !== undefined ? current[fieldName] : base;
    }

    function fieldDisabled(fieldName) {
      if (!isProject) return '';
      return usesGlobal(fieldName) ? 'disabled' : '';
    }

    // Sentinel for the --dangerously-skip-permissions option in the Permission
    // Mode picker. Not a real permission mode: it maps to its own claude flag.
    const DANGEROUS_SKIP = '__dangerous_skip__';
    const dangerSkipValue = fieldValue('dangerouslySkipPermissions', false);
    const permModeValue = dangerSkipValue
      ? DANGEROUS_SKIP
      : fieldValue('permissionMode', '');
    const worktreeValue = fieldValue('worktree', false);
    const worktreeNameValue = fieldValue('worktreeName', '');
    const chromeValue = fieldValue('chrome', false);
    const preLaunchValue = fieldValue('preLaunchCmd', '');
    const addDirsValue = fieldValue('addDirs', '');
    const visCountValue = fieldValue('visibleSessionCount', 10);
    const maxAgeValue = fieldValue('sessionMaxAgeDays', 3);
    // Fall back to the theme that is actually rendering, not a hardcoded name.
    // With a literal here, the dropdown could show a different theme than the
    // terminal was using, and saving any unrelated setting would silently
    // switch the user's theme out from under them.
    const themeValue = fieldValue('terminalTheme',
      typeof currentThemeName === 'string' ? currentThemeName : 'switchboard');
    const lookValue = fieldValue('look', 'dark');
    const fontFamilyValue = fieldValue('terminalFontFamily', '');
    const fontSizeValue = fieldValue('terminalFontSize', 12);
    const lineHeightValue = fieldValue('terminalLineHeight', 1);
    const readingSizeValue = fieldValue('readingSize', 100);
    const uiScaleValue = fieldValue('uiScale', 1);
    const projectBaseValue = fieldValue('projectBaseDir', '');
    const mcpEmulationValue = fieldValue('mcpEmulation', true);
    const shellProfileValue = fieldValue('shellProfile', 'auto');
    const restoreValue = fieldValue('restoreOnStartup', 'ask');
    const startSetValue = fieldValue('startSetOnStartup', '');
    const keepRunningValue = fieldValue('keepSessionsRunning', false);
    const askBeforeQuitValue = fieldValue('askBeforeQuit', true);
    const keepAwakeValue = fieldValue('keepAwake', false);
    const goOnAfterLimitValue = fieldValue('goOnAfterLimit', false);
    const keepCopiesValue = fieldValue('keepCopiesGb', 2);
    const sidebarStripValue = fieldValue('sidebarStrip', true);
    const speakRepliesValue = fieldValue('speakReplies', 'focused');
    const speakAlertsValue = fieldValue('speakAlerts', true);
    const speechVoiceValue = fieldValue('speechVoice', '');
    const speechRateValue = fieldValue('speechRate', 1);
    const speechWindowValue = fieldValue('speechWindowSec', 30);
    const notifyValues = notifySettings.values(fieldValue);
    const anywhereValues = anywhereSettings.values(fieldValue);

    // Discover available shell profiles
    let shellProfiles = [];
    try { shellProfiles = await window.api.getShellProfiles(); } catch {};
    const autoPicked = shellProfiles.find(p => p.autoPick);
    const autoPickLabel = autoPicked ? 'Auto (' + escapeHtml(autoPicked.name) + ')' : 'Auto (detect)';
    // Chromium fills the voice list about a second after load, so ask the engine
    // rather than reading getVoices() directly here.
    let speechVoices = [];
    try { if (window.tts) speechVoices = await window.tts.loadVoices(); } catch {};

    settingsViewerBody.innerHTML = `
    <div class="settings-form">
      ${isProject ? '' : `<p class="settings-about" id="settings-about">What differs from its default is marked “Changed”, with Reset beside it. <button type="button" class="settings-reset" id="sv-show-changed">Show only those</button></p>`}
      <div class="settings-section" data-group="claude">
        <div class="settings-section-title">Claude</div>
        <p class="settings-group-note">For sessions started after you save. One that runs keeps what it has.</p>
        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Permission mode</span>
              ${useGlobalCheckbox('permissionMode')}
            </div>
            <div class="settings-description">What Claude may do without asking you first. “Default” leaves it to the settings of Claude Code.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-perm-mode" ${fieldDisabled('permissionMode')}>
              ${PERMISSION_MODES.map(m => m.value === null
                ? '<option value="">Default</option>'
                : `<option value="${m.value}" ${permModeValue === m.value ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
              ).join('')}
              <option value="${DANGEROUS_SKIP}" ${permModeValue === DANGEROUS_SKIP ? 'selected' : ''}>Skip permissions (--dangerously-skip-permissions)</option>
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Worktree</span>
              ${useGlobalCheckbox('worktree')}
            </div>
            <div class="settings-description">Each new session works in a git worktree, a second copy of the files with a branch of its own.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-worktree" ${worktreeValue ? 'checked' : ''} ${fieldDisabled('worktree')}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Worktree name</span>
              ${useGlobalCheckbox('worktreeName')}
            </div>
            <div class="settings-description">Only used when Worktree is on. Every new session goes into the one of this name; leave it empty and each gets its own.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-worktree-name" placeholder="auto" value="${escapeHtml(worktreeNameValue)}" ${fieldDisabled('worktreeName')} style="width:140px">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Chrome</span>
              ${useGlobalCheckbox('chrome')}
            </div>
            <div class="settings-description">Let Claude use the Chrome browser. Its extension Claude in Chrome has to be installed.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-chrome" ${chromeValue ? 'checked' : ''} ${fieldDisabled('chrome')}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        ${isProject ? '' : `<div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">IDE emulation</span>
            <div class="settings-description">Claude shows files and changes in a panel beside the terminal, not in your own editor.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-mcp-emulation" ${mcpEmulationValue ? 'checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>`}

        <div class="settings-field settings-field-wide">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Additional folders</span>
              ${useGlobalCheckbox('addDirs')}
            </div>
            <div class="settings-description">More folders that Claude may work in, separated by commas.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-add-dirs" placeholder="/path/to/dir1, /path/to/dir2" value="${escapeHtml(addDirsValue)}" ${fieldDisabled('addDirs')}>
          </div>
        </div>

        <div class="settings-field settings-field-wide">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Pre-launch command</span>
              ${useGlobalCheckbox('preLaunchCmd')}
            </div>
            <div class="settings-description">Put before the claude command, for example one that sets up an environment. On Windows it runs in Git Bash unless another shell is chosen.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-pre-launch" placeholder="e.g. aws-vault exec profile --" value="${escapeHtml(preLaunchValue)}" ${fieldDisabled('preLaunchCmd')}>
          </div>
        </div>
      </div>

      ${isProject ? `<div class="settings-section" data-group="handoff" id="sv-ctx-limits-section">
        <div class="settings-section-title">Context handoff</div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Handoff limit (thousand tokens)</span>
            <div class="settings-description">A session in this folder is asked for a handoff when its context passes this. 100 to 950. Leave it empty for the default (<span id="sv-ctx-limit-default">400</span>K).</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-ctx-limit" min="100" max="950" step="1" placeholder="400">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Ask again after (thousand tokens)</span>
            <div class="settings-description">After a handoff the session is asked again this far past it. 25 to 500. Leave it empty for the default (<span id="sv-ctx-rearm-default">150</span>K). Running sessions use both from their next step on.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-ctx-rearm" min="25" max="500" step="1" placeholder="150">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-description" id="sv-ctx-limits-note"></div>
          </div>
        </div>
      </div>` : `<div class="settings-section" data-group="look">
        <div class="settings-section-title">Appearance</div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Look</span>
            <div class="settings-description">The colors of all windows.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-look">
              ${[['dark', 'Dark'], ['light', 'Light'], ['system', 'As the system says']]
                .map(([v, l]) => `<option value="${v}" ${lookValue === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Text size</span>
            <div class="settings-description">Makes everything in all windows larger or smaller, the terminals too.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-ui-scale">
              ${[['0.9', 'Small (90%)'], ['1', 'Default (100%)'], ['1.1', 'Large (110%)'],
                 ['1.2', 'Larger (120%)'], ['1.35', 'Largest (135%)']]
                .map(([v, l]) => `<option value="${v}" ${String(uiScaleValue) === v ? 'selected' : ''}>${l}</option>`)
                .join('')}
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Text size in files and messages</span>
            <div class="settings-description">60 to 250 percent, for the file editor, previews and the message history. Ctrl+mouse wheel over one of them changes it too, in every window.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-reading-size" min="60" max="250" step="10" value="${escapeHtml(String(readingSizeValue))}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Terminal theme</span>
            <div class="settings-description">The colors of the terminals. Only Switchboard Neutral goes along with the look.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-terminal-theme">
              ${Object.entries(TERMINAL_THEMES).map(([key, t]) =>
                `<option value="${key}" ${themeValue === key ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
              ).join('')}
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Terminal font size</span>
            <div class="settings-description">8 to 32. Ctrl+mouse wheel over a terminal changes it too, in every window.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-terminal-font-size" min="8" max="32" step="1" value="${escapeHtml(String(fontSizeValue))}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Terminal font</span>
            <div class="settings-description">An installed monospaced font, or several separated by commas. Leave it empty for the built-in list.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-terminal-font" placeholder="built-in"
                   value="${escapeHtml(String(fontFamilyValue || ''))}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Terminal line height</span>
            <div class="settings-description">1 to 1.6. 1 is the height of the font, more puts space between the lines.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-terminal-line-height" min="1" max="1.6" step="0.1" value="${escapeHtml(String(lineHeightValue))}">
          </div>
        </div>
      </div>
      <div class="settings-section" data-group="alerts">
        <div class="settings-section-title">Notifications</div>
        ${notifySettings.html(notifyValues).trim()}
      </div>
      <div class="settings-section" data-group="anywhere">
        <div class="settings-section-title">From other programs</div>
        ${anywhereSettings.html(anywhereValues).trim()}
      </div>
      <div class="settings-section" data-group="voice">
        <div class="settings-section-title">Voice</div>
        <p class="settings-group-note">Nothing is spoken while the status bar says “Voice off”: click that to turn the voice on.</p>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Speak replies</span>
            <div class="settings-description">Read the reply of the session on screen aloud when it finishes a turn.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-speak-replies">
              <option value="off"${speakRepliesValue === 'off' ? ' selected' : ''}>Off</option>
              <option value="focused"${speakRepliesValue === 'focused' ? ' selected' : ''}>Session on screen</option>
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Speak alerts</span>
            <div class="settings-description">Say it when another session finishes or needs you.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-speak-alerts"${speakAlertsValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Voice</span>
            <div class="settings-description">${speechVoices.length ? 'The voices of this computer.' : 'No voice was found on this computer, so nothing can be spoken.'}</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-speech-voice">
              <option value=""${!speechVoiceValue ? ' selected' : ''}>System default</option>
              ${speechVoices.map(v => `<option value="${escapeHtml(v.name)}"${speechVoiceValue === v.name ? ' selected' : ''}>${escapeHtml(v.name)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Speech speed</span>
            <div class="settings-description">1 is normal, 3 the fastest, 0.5 the slowest.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-speech-rate" min="0.5" max="3" step="0.1" value="${speechRateValue}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Longest spoken reply (seconds)</span>
            <div class="settings-description">A reply that takes longer is read as a summary. Most take about 90 seconds in full.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-speech-window" min="5" max="300" value="${speechWindowValue}">
          </div>
        </div>
      </div>
      <div class="settings-section" data-group="sessions">
        <div class="settings-section-title">Sessions</div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Reopen last sessions at startup</span>
            <div class="settings-description">Claude sessions that were open when Switchboard last ran come back in the windows they were in. So does a plain terminal with a name, a pin or a color, as a new shell in its folder. Those that kept running are there again in any case.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-restore-startup">
              ${[['ask', 'Ask'], ['auto', 'Automatically'], ['off', 'Off']]
                .map(([v, l]) => `<option value="${v}"${restoreValue === v ? ' selected' : ''}>${l}</option>`)
                .join('')}
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Start a set with the app</span>
            <div class="settings-description">The sessions of this set open when Switchboard starts. Sets are made under Start sets, beside the + above the list of sessions.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-start-set">
              <option value="">Off</option>
              ${(window.StartSets?.all() || []).map(({ id, name }) => `<option value="${escapeHtml(id)}"${startSetValue === id ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-keep-running-label">Keep sessions running when Switchboard closes</span>
            <div class="settings-description" id="sv-keep-running-text">Claude sessions and plain terminals you start from now on go on when Switchboard is closed, is updated or crashes, and are there again when it starts. They use your plan while no window is open. Tasks still end, and so does everything when you sign out or shut down.<span id="sv-keep-running-limit" hidden> Not on this start of Switchboard: Windows ends them together with the program it was started from.</span></div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-keep-running" aria-labelledby="sv-keep-running-label" aria-describedby="sv-keep-running-text"${keepRunningValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-ask-quit-label">Ask before quitting</span>
            <div class="settings-description" id="sv-ask-quit-text">Ask once when quitting would stop something that runs or lose text that is not saved.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-ask-quit" aria-labelledby="sv-ask-quit-label" aria-describedby="sv-ask-quit-text"${askBeforeQuitValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-keep-awake-label">Keep the computer awake while a session works</span>
            <div class="settings-description" id="sv-keep-awake-text">The computer does not go to sleep by itself while a session works. The screen still turns off, and a battery runs down sooner.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-keep-awake" aria-labelledby="sv-keep-awake-label" aria-describedby="sv-keep-awake-text"${keepAwakeValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-go-on-after-limit-label">Go on by itself after a usage limit</span>
            <div class="settings-description" id="sv-go-on-after-limit-text">A session that a limit of your plan stops in its work gets “continue” when the limit is over: one first, then the others. Switchboard has to stay open and the computer awake. A session with text at its prompt or an open question gets none.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-go-on-after-limit" aria-labelledby="sv-go-on-after-limit-label" aria-describedby="sv-go-on-after-limit-text"${goOnAfterLimitValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Sessions shown for each folder</span>
            <div class="settings-description">Under "Older", this many sessions of a folder are listed before "show all". A folder that you open in the list shows as many.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-visible-count" min="1" max="100" value="${visCountValue}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Days a session is shown</span>
            <div class="settings-description">Under "Older", what was used last before that is behind "show all", unless the folder has nothing newer.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-max-age" min="1" max="365" value="${maxAgeValue}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-sidebar-strip-label">Open sessions in the closed sidebar</span>
            <div class="settings-description" id="sv-sidebar-strip-text">When the sidebar is closed, a narrow strip shows a sign for each open session with its state. A click goes there.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-sidebar-strip" aria-labelledby="sv-sidebar-strip-label" aria-describedby="sv-sidebar-strip-text"${sidebarStripValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Space for copies of sessions (GB)</span>
            <div class="settings-description">Switchboard copies pinned sessions, and those with "Keep a copy" in their menu, before Claude Code deletes them. Over the limit the oldest copies are deleted, but never of a pinned or open session, or the last one of a session. 0 makes no copies; the ones there are stay.</div>
            <div class="settings-description" id="sv-keep-text"></div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-keep-copies" min="0" max="50" step="0.5" value="${keepCopiesValue}">
          </div>
        </div>
      </div>
      <div class="settings-section" data-group="folders">
        <div class="settings-section-title">Folders and shell</div>
        <div class="settings-field settings-field-wide">
          <div class="settings-field-info">
            <span class="settings-label">Knowledge folders</span>
            <div class="settings-description">Folders of .md files that the Agent files tab shows, read only. Folders whose name starts with . or _ are left out. A change here applies at once.</div>
          </div>
          <div class="settings-field-control"><div id="sv-knowledge"></div></div>
        </div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Where to look for new folders</span>
            <div class="settings-description">The place where "Add folder…" opens. Leave it empty for the one you used last.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-project-base"
                   placeholder="the last one used"
                   value="${escapeHtml(String(projectBaseValue || ''))}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Shell</span>
            <div class="settings-description">For terminals, tasks and pre-launch commands. On Windows, Claude itself starts without a shell, and PowerShell profiles are not loaded. What is open keeps its shell.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-shell-profile">
              <option value="auto" ${shellProfileValue === 'auto' ? 'selected' : ''}>${autoPickLabel}</option>
              ${shellProfiles.map(p =>
                `<option value="${escapeHtml(p.id)}" ${shellProfileValue === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
              ).join('')}
            </select>
          </div>
        </div>
      </div>
      <div class="settings-section" data-group="keys">
        <div class="settings-section-title">Keys</div>
        <div class="settings-field settings-field-wide">
          <div class="settings-field-info">
            <span class="settings-label">Keys of the app</span>
            <div class="settings-description">Click a row and press the new key. It works at once, in every window.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-keys" placeholder="Find an action or a key" spellcheck="false">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">All keys</span>
            <div class="settings-description">Also those you cannot set, by place, with a search.</div>
          </div>
          <div class="settings-field-control">
            <button type="button" class="settings-check-updates-btn" id="sv-keys-btn">Show the list</button>
          </div>
        </div>
      </div>
      <div class="settings-section" data-group="carry">
        <div class="settings-section-title">Another computer</div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Export to a file</span>
            <div class="settings-description" id="sv-carry-export-text">Write settings, keys, saved prompts, groups and scheduled tasks into one file. You choose which, and see what stays out.</div>
          </div>
          <div class="settings-field-control">
            <button type="button" class="settings-check-updates-btn" id="sv-carry-export" aria-describedby="sv-carry-export-text">Export…</button>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Import from a file</span>
            <div class="settings-description" id="sv-carry-import-text">Take them from such a file. You see what is different first, and tick what you want.</div>
          </div>
          <div class="settings-field-control">
            <button type="button" class="settings-check-updates-btn" id="sv-carry-import" aria-describedby="sv-carry-import-text">Import…</button>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Undo the last import</span>
            <div class="settings-description" id="sv-carry-undo-text">There is no import to undo.</div>
          </div>
          <div class="settings-field-control">
            <button type="button" class="settings-check-updates-btn" id="sv-carry-undo" aria-describedby="sv-carry-undo-text" disabled>Undo</button>
          </div>
        </div>
        <div id="sv-carry-says" role="status"></div>
      </div>
      <div class="settings-section" data-group="help">
        <div class="settings-section-title">Updates and log</div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Version</span>
            <div class="settings-description"><span id="sv-current-version"></span> <span id="sv-update-status" role="status"></span></div>
            <div class="settings-description" id="sv-program"></div>
          </div>
          <div class="settings-field-control">
            <button class="settings-check-updates-btn" id="sv-check-updates-btn">Check for updates</button>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Data folder</span>
            <div class="settings-description" id="sv-data-folder"></div>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Log</span>
            <div class="settings-description">What the app did and what went wrong, for looking for a fault. <span id="sv-log-size"></span></div>
          </div>
          <div class="settings-field-control">
            <button type="button" class="settings-check-updates-btn" id="sv-log-show">Show the file</button>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-log-detail-label">Write more detail until the app closes</span>
            <div class="settings-description" id="sv-log-detail-text">Works at once, in every window. The log has names of files, folders and scheduled tasks in it, and not what you type or what a session prints. Only a scheduled run that failed without a window leaves its last words there.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-log-detail" aria-labelledby="sv-log-detail-label" aria-describedby="sv-log-detail-text"><span class="settings-toggle-slider"></span></label>
          </div>
        </div>
      </div>`}

      <div class="settings-foot">
        <div class="session-config-error" id="sv-save-error" role="alert"></div>
        <div class="settings-btn-row">
          <button class="settings-cancel-btn" id="sv-cancel-btn">Cancel</button>
          <button class="settings-save-btn" id="sv-save-btn">Save</button>
          ${isProject && !(typeof isScratchFolder === 'function' && isScratchFolder(projectPath)) ? '<button class="settings-remove-btn" id="sv-remove-btn">Hide folder</button>' : ''}
        </div>
      </div>
    </div>
  `;

    window.SettingsFind?.arrange?.();
    nameFields(settingsViewerBody);
    // Or the first field is a whole sidebar of Tab away, and typing goes to what is covered.
    settingsViewerBody.tabIndex = -1;
    settingsViewerBody.role = 'region';
    settingsViewerBody.ariaLabel = 'Settings';
    settingsViewerBody.focus();
    if (other) settingsViewerBody.scrollTop = 0;

    const field = (id) => settingsViewerBody.querySelector('#' + id);

    // Read when a session or a terminal starts: one that runs keeps what it has.
    const FOR_NEW_SESSIONS = new Set(['permissionMode', 'worktree', 'worktreeName', 'chrome', 'preLaunchCmd', 'addDirs', 'mcpEmulation', 'shellProfile']);

    // Which control has which setting. Those of notify-settings.js and from-anywhere.js are named by their key.
    const CONTROLS = {
      permissionMode: 'sv-perm-mode', worktree: 'sv-worktree', worktreeName: 'sv-worktree-name', chrome: 'sv-chrome',
      preLaunchCmd: 'sv-pre-launch', addDirs: 'sv-add-dirs',
      ...(isProject ? {} : {
        look: 'sv-look', terminalTheme: 'sv-terminal-theme', terminalFontFamily: 'sv-terminal-font', terminalFontSize: 'sv-terminal-font-size', terminalLineHeight: 'sv-terminal-line-height', uiScale: 'sv-ui-scale', readingSize: 'sv-reading-size',
        projectBaseDir: 'sv-project-base', mcpEmulation: 'sv-mcp-emulation', shellProfile: 'sv-shell-profile', restoreOnStartup: 'sv-restore-startup', startSetOnStartup: 'sv-start-set', keepSessionsRunning: 'sv-keep-running',
        askBeforeQuit: 'sv-ask-quit', keepAwake: 'sv-keep-awake', goOnAfterLimit: 'sv-go-on-after-limit', keepCopiesGb: 'sv-keep-copies', sidebarStrip: 'sv-sidebar-strip', speakReplies: 'sv-speak-replies', speakAlerts: 'sv-speak-alerts', speechVoice: 'sv-speech-voice',
        speechRate: 'sv-speech-rate', speechWindowSec: 'sv-speech-window', visibleSessionCount: 'sv-visible-count', sessionMaxAgeDays: 'sv-max-age',
        ...Object.fromEntries(Object.keys({ ...notifyValues, ...anywhereValues }).map((key) => [key, 'sv-' + key])),
      }),
    };
    /** The value of a setting among these, as its control has it. */
    const pick = (values, key) => (key === 'permissionMode' && values.dangerouslySkipPermissions ? DANGEROUS_SKIP : values[key] ?? '');
    const held = (id) => { const el = field(id); return el.type === 'checkbox' ? el.checked : el.value; };
    const put = (id, value) => { const el = field(id); if (el.type === 'checkbox') el.checked = value === true; else el.value = String(value); };
    // What a project gets where it has no value of its own.
    const fromGlobal = { ...appDefaults, ...globalSettings };

    // Use-global checkboxes toggle field disabled state
    const ownValues = new Map(); // what a ticked box took out of its field: it is there again without the tick
    settingsViewerBody.querySelectorAll('.use-global-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        const id = CONTROLS[cb.dataset.field];
        if (cb.checked) {
          ownValues.set(id, held(id));
          put(id, pick(fromGlobal, cb.dataset.field));
        } else if (ownValues.has(id)) put(id, ownValues.get(id));
        field(id).disabled = cb.checked;
      });
    });

    notifySettings.wire(settingsViewerBody);
    anywhereSettings.wire(settingsViewerBody);
    if (!isProject) window.SessionKeep?.showOverview(field('sv-keep-text'));
    if (!isProject) { window.KeysSettings?.attach(field('sv-keys')); window.LogSettings?.attach(settingsViewerBody); window.DataFolderSettings?.attach(settingsViewerBody); }

    const saveError = field('sv-save-error');

    // min and max on a number input are advisory only: [key, id, label, min, max, default, whole, off: 0 is right too]
    const NUMBERS = isProject ? [] : [
      ['visibleSessionCount', 'sv-visible-count', 'Sessions shown for each folder', 1, 100, appDefaults.visibleSessionCount ?? 10, true],
      ['sessionMaxAgeDays', 'sv-max-age', 'Days a session is shown', 1, 365, 3, true],
      ['terminalFontSize', 'sv-terminal-font-size', 'Terminal font size', 8, 32, 12, true],
      ['terminalLineHeight', 'sv-terminal-line-height', 'Terminal line height', 1, 1.6, 1, false],
      ['readingSize', 'sv-reading-size', 'Text size in files and messages', 60, 250, 100, true],
      ['keepCopiesGb', 'sv-keep-copies', 'Space for copies of sessions', 0.5, 50, 2, false, true],
      ['speechRate', 'sv-speech-rate', 'Speech speed', 0.5, 3, 1, false],
      ['speechWindowSec', 'sv-speech-window', 'Longest spoken reply', 5, 300, 30, true],
    ];

    // The settings that were put back to the default: their keys are taken out, not written.
    const putBack = new Set();

    /** Every setting as the form has it; undefined: the project uses the global one, or it was put back. */
    function readForm() {
      const form = {
        worktree: field('sv-worktree').checked,
        worktreeName: field('sv-worktree-name').value.trim(),
        chrome: field('sv-chrome').checked,
        preLaunchCmd: field('sv-pre-launch').value.trim(),
        addDirs: field('sv-add-dirs').value.trim(),
      };
      // permissionMode and dangerouslySkipPermissions are one choice in the UI
      // and mutually exclusive in main.js.
      const pm = field('sv-perm-mode').value;
      form.dangerouslySkipPermissions = pm === DANGEROUS_SKIP;
      form.permissionMode = pm === DANGEROUS_SKIP ? null : (pm || null);
      if (isProject) {
        settingsViewerBody.querySelectorAll('.use-global-cb').forEach(cb => {
          if (!cb.checked) return;
          form[cb.dataset.field] = undefined;
          if (cb.dataset.field === 'permissionMode') form.dangerouslySkipPermissions = undefined;
        });
        return form;
      }
      form.look = field('sv-look').value;
      form.terminalTheme = field('sv-terminal-theme').value;
      form.terminalFontFamily = field('sv-terminal-font').value.trim();
      form.uiScale = parseFloat(field('sv-ui-scale').value) || 1;
      form.projectBaseDir = field('sv-project-base').value.trim();
      form.mcpEmulation = field('sv-mcp-emulation').checked;
      form.shellProfile = field('sv-shell-profile').value || 'auto';
      form.restoreOnStartup = field('sv-restore-startup').value || 'ask';
      form.startSetOnStartup = field('sv-start-set').value;
      form.keepSessionsRunning = field('sv-keep-running').checked;
      form.askBeforeQuit = field('sv-ask-quit').checked;
      form.keepAwake = field('sv-keep-awake').checked;
      form.goOnAfterLimit = field('sv-go-on-after-limit').checked;
      form.sidebarStrip = field('sv-sidebar-strip').checked;
      form.speakReplies = field('sv-speak-replies').value || 'off';
      form.speakAlerts = field('sv-speak-alerts').checked;
      form.speechVoice = field('sv-speech-voice').value || '';
      for (const [key, id] of NUMBERS) form[key] = field(id).validity?.badInput ? 'not a number' : field(id).value.trim();
      Object.assign(form, notifySettings.read(settingsViewerBody), anywhereSettings.read(settingsViewerBody));
      for (const key of putBack) form[key] = undefined;
      if (putBack.has('permissionMode')) form.dangerouslySkipPermissions = undefined;
      return form;
    }

    // Only what is edited here is written. An absent setting means "use the app
    // default", and must not become an explicit one. And the form can be behind:
    // another window may have saved since, or a list has no entry for what is
    // stored (a voice Windows has not reported yet, a shell that is gone).
    const rendered = readForm();

    /** { settings } to write, or { error } for the user. */
    function editedSettings() {
      const settings = {};
      const form = readForm();
      for (const key of Object.keys(form)) if (form[key] !== rendered[key]) settings[key] = form[key];
      if ('permissionMode' in settings || 'dangerouslySkipPermissions' in settings) {
        settings.permissionMode = form.permissionMode;
        settings.dangerouslySkipPermissions = form.dangerouslySkipPermissions;
      }
      for (const [key, id, label, min, max, normal, whole, off] of NUMBERS) {
        if (settings[key] === undefined) continue;
        const n = settings[key] === '' ? normal : Number(settings[key]);
        if (!((n >= min && n <= max) || (off && n === 0)) || (whole && !Number.isInteger(n))) {
          return { id, error: `${label} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}${off ? ', or 0 for none' : ''}.` };
        }
        settings[key] = n;
      }
      return { settings };
    }

    let saveCtxLimits = null; // set below, when the project has them
    let ctxLimitsEdited = () => false;

    // --- The marks: what differs from its default, and what a project has from the global settings ---

    /** What counts now: what is typed, or where the form was not touched what is stored. A list may have no entry for that. */
    function valueNow(key) {
      if (putBack.has(key)) return pick(appDefaults, key);
      const typed = pick(readForm(), key);
      return typed === pick(rendered, key) ? pick({ ...appDefaults, ...current }, key) : typed;
    }

    /** A value in words. */
    function inWords(key, value) {
      if (typeof value === 'boolean') return value ? 'On' : 'Off';
      const option = [...(field(CONTROLS[key]).options || [])].find((one) => one.value === String(value));
      return option ? option.textContent.trim() : String(value) || 'empty';
    }

    function markOf(key) {
      const id = CONTROLS[key];
      if (isProject) {
        const box = settingsViewerBody.querySelector(`.use-global-cb[data-field="${key}"]`);
        return { id, say: () => (box.checked ? '' : `Set for this folder. Global: ${inWords(key, pick(fromGlobal, key))}`) };
      }
      const normal = pick(appDefaults, key);
      return {
        id,
        say() {
          const value = valueNow(key);
          // An empty number is saved as the default.
          const same = String(value) === String(normal) || (value === '' && NUMBERS.some(([name]) => name === key));
          return same || appDefaults[key] === undefined ? '' : `Changed. Default: ${inWords(key, normal)}`;
        },
        reset() {
          put(id, normal);
          if (current[key] !== undefined || (key === 'permissionMode' && current.dangerouslySkipPermissions !== undefined)) putBack.add(key);
        },
      };
    }

    // The two numbers of another file. Empty is their default.
    const limitMark = (id) => ({
      id,
      say: () => (field(id).value === '' ? '' : `Changed. Default: ${field(id).placeholder}`),
      reset: () => { field(id).value = ''; },
    });

    // Typed into again after it was put back: it is a value like any other.
    for (const [key, id] of Object.entries(CONTROLS)) for (const type of ['input', 'change']) field(id)?.addEventListener(type, () => putBack.delete(key));
    const marks = window.SettingsMarks?.attach(settingsViewerBody.querySelector('.settings-form'), [
      ...Object.keys(CONTROLS).map(markOf),
      ...(isProject ? ['sv-ctx-limit', 'sv-ctx-rearm'].map(limitMark) : []),
    ]);

    /** At the setting itself, which has the keyboard then: it may be a long way from the button. */
    function sayWrong(control, text) {
      window.SettingsFind?.clear(); // or it is hidden
      control.focus?.({ preventScroll: true });
      window.SettingsSay?.wrong(control, text);
    }

    // Save button
    settingsViewerBody.querySelector('#sv-save-btn').addEventListener('click', async () => {
      const { settings, id, error } = editedSettings();
      saveError.textContent = error || '';
      if (error) {
        sayWrong(field(id), error);
        return;
      }
      const withLimits = ctxLimitsEdited();
      if (saveCtxLimits && !await saveCtxLimits()) {
        saveError.textContent = 'The handoff limits were not saved, see above.';
        // Again: the row with Save is higher now.
        window.SettingsSay?.show(settingsViewerBody.querySelector('.settings-wrong:not(:empty)') || field('sv-ctx-limits-note'));
        return;
      }

      // Merge inside a transaction rather than read-modify-write out here.
      // The old sequence (getSetting -> spread -> setSetting) drops any key a
      // second window wrote in between, which is how a tightened setting could
      // silently revert to its default.
      // "Use global default": the project's own value goes away in the same write.
      let unset = [];
      try {
        unset = Object.keys(settings).filter((key) => settings[key] === undefined);
        for (const key of unset) delete settings[key];
        const reply = await window.api.mergeSetting(settingsKey, settings, unset);
        if (reply && reply.ok === false) throw new Error(reply.error);
      } catch (err) {
        tellIn(saveError, 'Not saved. What you changed is still here. ' + err.message);
        window.SettingsSay?.show(saveError);
        return;
      }

      // Apply immediately — a size control whose effect you cannot see is
      // useless for finding your own optimum.
      if (!isProject && settings.uiScale && typeof window.api.setZoomFactor === 'function') {
        window.api.setZoomFactor(settings.uiScale);
      }

      // Update visibleSessionCount, sessionMaxAgeDays, and theme
      if (!isProject) {
        if (settings.visibleSessionCount && typeof window._setVisibleSessionCount === 'function') {
          window._setVisibleSessionCount(settings.visibleSessionCount);
        }
        if (settings.sessionMaxAgeDays && typeof window._setSessionMaxAge === 'function') {
          window._setSessionMaxAge(settings.sessionMaxAgeDays);
        }
        if (settings.terminalTheme && typeof window._applyTerminalTheme === 'function') {
          window._applyTerminalTheme(settings.terminalTheme);
        }
        if (typeof refreshSidebar === 'function') refreshSidebar();
      }

      // The page closes in a moment: said in the status bar, which stays.
      const later = Object.keys(CONTROLS).some((key) => FOR_NEW_SESSIONS.has(key) && (key in settings || unset.includes(key)));
      if (withLimits || unset.length || Object.keys(settings).length) {
        globalThis.showStatusNote?.({ key: 'settings-saved', ms: 8000, text: `Settings saved.${later ? ' What is new for Claude or the shell counts for sessions started from now on.' : ''}` });
      }

      const saveBtn = settingsViewerBody.querySelector('#sv-save-btn');
      saveBtn.textContent = '✓ Saved';
      saveBtn.style.background = 'var(--c-running-fill-63)';
      saveBtn.style.color = 'var(--c-on-solid)';
      // Not a page opened since, of another project.
      setTimeout(() => { if (field('sv-save-btn') === saveBtn) closeSettingsViewer(); }, 600);
    });

    // Knowledge folders: applied at once, not by Save Settings (knowledge-settings.js).
    if (!isProject && typeof showKnowledgeFolders === 'function') await showKnowledgeFolders(settingsViewerBody.querySelector('#sv-knowledge'));

    // Context handoff limits: the hook's <ctx folder>/limits.json, through main
    // (read-ctx-limits / write-ctx-limits, ctx-limits.js). It is another file,
    // which Save writes too, and main may refuse a value, which is said here. The inputs are in K tokens; blank = the default's.
    const ctxSection = settingsViewerBody.querySelector('#sv-ctx-limits-section');
    if (ctxSection) {
      const limitIn = settingsViewerBody.querySelector('#sv-ctx-limit');
      const rearmIn = settingsViewerBody.querySelector('#sv-ctx-rearm');
      const note = settingsViewerBody.querySelector('#sv-ctx-limits-note');
      const k = (tokens) => String(tokens / 1000);
      const typed = (input) => (input.validity?.badInput ? 'not a number' : input.value);
      let shown = null;
      const show = (reply) => {
        if (!reply || reply.error) { tellIn(note, 'The limits could not be read. ' + ((reply && reply.error) || 'Close the settings and open them again.')); return; }
        limitIn.value = reply.own.limit == null ? '' : k(reply.own.limit);
        rearmIn.value = reply.own.rearm == null ? '' : k(reply.own.rearm);
        shown = [typed(limitIn), typed(rearmIn)];
        marks?.update();
        settingsViewerBody.querySelector('#sv-ctx-limit-default').textContent = k(reply.defaults.limit);
        settingsViewerBody.querySelector('#sv-ctx-rearm-default').textContent = k(reply.defaults.rearm);
        limitIn.placeholder = k(reply.defaults.limit);
        rearmIn.placeholder = k(reply.defaults.rearm);
        note.textContent = 'In use: ' + k(reply.effective.limit) + 'K, then ' + k(reply.effective.rearm) + 'K past each handoff.'
          + (reply.code === 'EVERSION' ? ' The file limits.json is from another version of the handoff hook. The built-in numbers count, and nothing can be saved here.'
            : reply.code === 'ESIZE' ? ' The file limits.json is larger than 64 KB, so the handoff hook does not read it. The built-in numbers count, and nothing can be saved here.'
            : reply.code ? ' The file limits.json could not be read (' + reply.code + '). The built-in numbers count.' : '');
      };
      // parseLimitK (ctx-handoff.js): blank = null, text the input could not
      // read (validity.badInput) refused, else whole tokens.
      if (typeof window.api.readCtxLimits !== 'function' || typeof parseLimitK !== 'function') {
        ctxSection.style.display = 'none';
      } else {
        window.api.readCtxLimits(projectPath).then(show, () => show(null));
        const writeLimits = async () => {
          const limit = parseLimitK(limitIn, 'The handoff limit');
          const rearm = parseLimitK(rearmIn, '“Ask again after”');
          if (limit.error || rearm.error) { sayWrong(limit.error ? limitIn : rearmIn, limit.error || rearm.error); return false; }
          let reply;
          try { reply = await window.api.writeCtxLimits(projectPath, limit.value, rearm.value); }
          catch (err) { reply = { ok: false, error: String(err && err.message || err) }; }
          if (!reply || !reply.ok) {
            window.SettingsFind?.clear();
            note.setAttribute?.('role', 'alert');
            tellIn(note, String((reply && reply.error) || 'There was no answer. Save again.').replace(/^(?!Not saved)/, 'Not saved. '));
            window.SettingsSay?.show(note);
            return false;
          }
          show(reply);
          return true;
        };
        ctxLimitsEdited = () => !!shown && (shown[0] !== typed(limitIn) || shown[1] !== typed(rearmIn));
        saveCtxLimits = async () => !ctxLimitsEdited() || writeLimits();
      }
    }

    // Cancel button
    settingsViewerBody.querySelector('#sv-cancel-btn').addEventListener('click', () => {
      closeSettingsViewer();
    });

    field('sv-show-changed')?.addEventListener('click', () => window.SettingsFind.search('changed'));
    settingsViewerBody.querySelector('#sv-keys-btn')?.addEventListener('click', () => window.Help.open('keys'));

    // Check for updates button + current version + inline status
    // Some programs take all they have started with them when they end. Then the setting must not promise more.
    const keepRunning = field('sv-keep-running');
    const sayLimit = async () => {
      const limit = field('sv-keep-running-limit');
      if (keepRunning.checked && await window.api.sessionsEndWithStarter() === true) limit.hidden = false;
    };
    if (keepRunning) {
      keepRunning.addEventListener('change', sayLimit);
      sayLimit();
    }

    const checkUpdatesBtn = settingsViewerBody.querySelector('#sv-check-updates-btn');
    if (checkUpdatesBtn) {
      window.api.getAppVersion().then(v => {
        const el = settingsViewerBody.querySelector('#sv-current-version');
        if (el) el.textContent = `v${v}`;
      });
      window.showProgramPlace?.(settingsViewerBody.querySelector('#sv-program')); // program-notice.js
      listenForUpdates();
      checkUpdatesBtn.addEventListener('click', () => {
        // What comes of it is told by the events; a failure is one of them.
        Promise.resolve(window.api.updaterCheck()).then((reply) => {
          if (reply?.dev) field('sv-update-status').textContent = '\u2014 only an installed Switchboard can look for updates';
        }, () => {});
      });
    }

    const itsSave = field('sv-save-btn');
    const saveBtnIsHere = () => field('sv-save-btn') === itsSave;
    function hasEdits() {
      const { settings, error } = editedSettings();
      return !!error || Object.keys(settings).length > 0 || ctxLimitsEdited();
    }
    // After an import the form is behind. One with something typed in it stays: only that is saved.
    if (!isProject) window.SettingsCarry?.attach(settingsViewerBody, {
      reload: async () => { if (saveBtnIsHere() && settingsViewer.style.display !== 'none' && !hasEdits()) await openSettingsViewer(scope, projectPath); },
    });

    // Escape. The button Cancel says what it does; a key pressed too often does not.
    async function leave() {
      const isEdited = hasEdits();
      if (isEdited && !await confirmDialog('Close the settings? What you changed is not saved.', { confirm: 'Discard', danger: true })) return;
      closeSettingsViewer();
    }
    form = { leave, hasEdits };
    window.SettingsFind?.attach({ project: isProject, leave });

    // Remove project button
    const removeBtn = settingsViewerBody.querySelector('#sv-remove-btn');
    if (removeBtn) {
      removeBtn.addEventListener('click', async () => {
        if (!await hideFolder(projectPath, shortName)) return; // hide-undo.js
        settingsViewer.style.display = 'none';
        document.getElementById('placeholder').style.display = 'flex';
      });
    }
  }

  // Expose globally
  window.openSettingsViewer = openSettingsViewer;
  window.closeSettingsViewer = closeSettingsViewer;
  window.returnToSettings = returnToSettings;
  window.toggleGlobalSettings = toggleGlobalSettings;
})();
