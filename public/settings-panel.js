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
    }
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
      switch (type) {
        case 'checking': updateStatusEl.textContent = '\u2014 checking\u2026'; break;
        case 'update-available': updateStatusEl.textContent = `\u2014 v${data.version} available`; break;
        case 'update-not-available': updateStatusEl.textContent = '\u2014 up to date'; break;
        case 'download-progress': updateStatusEl.textContent = `\u2014 downloading ${Math.round(data.percent)}%`; break;
        case 'update-downloaded': updateStatusEl.textContent = `\u2014 v${data.version} ready, restart to update`; break;
        case 'error': updateStatusEl.textContent = '\u2014 check failed'; break;
      }
    });
  }

  async function openSettingsViewer(scope, projectPath) {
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

    const shortName = isProject ? shortProjectPath(projectPath) : '';

    settingsViewerTitle.textContent = isProject ? 'Project Settings — ' + shortName : 'Global Settings';

    // Show settings viewer, hide others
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

    function useGlobalCheckbox(fieldName) {
      if (!isProject) return '';
      const useGlobal = current[fieldName] === undefined || current[fieldName] === null;
      return `<label class="settings-use-global"><input type="checkbox" data-field="${fieldName}" class="use-global-cb" ${useGlobal ? 'checked' : ''}> Use global default</label>`;
    }

    function fieldValue(fieldName, fallback) {
      const base = appDefaults[fieldName] !== undefined ? appDefaults[fieldName] : fallback;
      if (isProject && (current[fieldName] === undefined || current[fieldName] === null)) {
        return globalSettings[fieldName] !== undefined ? globalSettings[fieldName] : base;
      }
      return current[fieldName] !== undefined ? current[fieldName] : base;
    }

    function fieldDisabled(fieldName) {
      if (!isProject) return '';
      return (current[fieldName] === undefined || current[fieldName] === null) ? 'disabled' : '';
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
    const fontFamilyValue = fieldValue('terminalFontFamily', '');
    const fontSizeValue = fieldValue('terminalFontSize', 12);
    const uiScaleValue = fieldValue('uiScale', 1);
    const projectBaseValue = fieldValue('projectBaseDir', '');
    const mcpEmulationValue = fieldValue('mcpEmulation', true);
    const shellProfileValue = fieldValue('shellProfile', 'auto');
    const restoreValue = fieldValue('restoreOnStartup', 'ask');
    const askBeforeQuitValue = fieldValue('askBeforeQuit', true);
    const speakRepliesValue = fieldValue('speakReplies', 'focused');
    const speakAlertsValue = fieldValue('speakAlerts', true);
    const speechVoiceValue = fieldValue('speechVoice', '');
    const speechRateValue = fieldValue('speechRate', 1);
    const speechWindowValue = fieldValue('speechWindowSec', 30);
    const notifyValues = notifySettings.values(fieldValue);

    // What the form is about to be rendered with. Compared against the form's
    // contents on save so an untouched field is not written out as an explicit
    // override. permissionMode is paired with dangerouslySkipPermissions here
    // because the two are one control in the UI.
    const renderedValues = {
      dangerouslySkipPermissions: dangerSkipValue,
      permissionMode: dangerSkipValue ? null : (permModeValue || null),
      worktree: worktreeValue,
      worktreeName: worktreeNameValue,
      chrome: chromeValue,
      preLaunchCmd: preLaunchValue,
      addDirs: addDirsValue,
      visibleSessionCount: visCountValue,
      sessionMaxAgeDays: maxAgeValue,
      terminalTheme: themeValue,
      terminalFontFamily: fontFamilyValue,
      terminalFontSize: fontSizeValue,
      uiScale: uiScaleValue,
      projectBaseDir: projectBaseValue,
      mcpEmulation: mcpEmulationValue,
      shellProfile: shellProfileValue,
      restoreOnStartup: restoreValue,
      askBeforeQuit: askBeforeQuitValue,
      speakReplies: speakRepliesValue,
      speakAlerts: speakAlertsValue,
      speechVoice: speechVoiceValue,
      speechRate: speechRateValue,
      speechWindowSec: speechWindowValue,
      ...notifyValues,
    };
    // min/max on a number input is advisory only, and the other read-backs in
    // this file do no clamping, so an out-of-range value would be stored.
    const clampNum = (n, lo, hi, fallback) =>
      (Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback);
    const unchanged = (a, b) =>
      a === b || (a == null && b == null) || String(a) === String(b);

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
      <div class="settings-section">
        <div class="settings-section-title">Claude CLI Options</div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Permission Mode</span>
              ${useGlobalCheckbox('permissionMode')}
            </div>
            <div class="settings-description">What Claude may do without asking you first</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-perm-mode" ${fieldDisabled('permissionMode')}>
              ${PERMISSION_MODES.map(m => m.value === null
                ? '<option value="">Default (none)</option>'
                : `<option value="${m.value}" ${permModeValue === m.value ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
              ).join('')}
              <option value="${DANGEROUS_SKIP}" ${permModeValue === DANGEROUS_SKIP ? 'selected' : ''}>Dangerous Skip (--dangerously-skip-permissions)</option>
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Worktree</span>
              ${useGlobalCheckbox('worktree')}
            </div>
            <div class="settings-description">Run each new session in an isolated git worktree</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-worktree" ${worktreeValue ? 'checked' : ''} ${fieldDisabled('worktree')}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Worktree Name</span>
              ${useGlobalCheckbox('worktreeName')}
            </div>
            <div class="settings-description">Name for the worktree and its branch. Leave empty to let Claude choose one.</div>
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
            <div class="settings-description">Let Claude use the Chrome browser</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-chrome" ${chromeValue ? 'checked' : ''} ${fieldDisabled('chrome')}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field settings-field-wide">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Additional Directories</span>
              ${useGlobalCheckbox('addDirs')}
            </div>
            <div class="settings-description">More folders that Claude may work in, separated by commas</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-add-dirs" placeholder="/path/to/dir1, /path/to/dir2" value="${escapeHtml(addDirsValue)}" ${fieldDisabled('addDirs')}>
          </div>
        </div>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">Session Launch</div>

        <div class="settings-field settings-field-wide">
          <div class="settings-field-info">
            <div class="settings-field-header">
              <span class="settings-label">Pre-launch Command</span>
              ${useGlobalCheckbox('preLaunchCmd')}
            </div>
            <div class="settings-description">Stands before the claude command. On Windows it runs in Git Bash unless the project picks another shell.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-pre-launch" placeholder="e.g. aws-vault exec profile --" value="${escapeHtml(preLaunchValue)}" ${fieldDisabled('preLaunchCmd')}>
          </div>
        </div>
      </div>

      ${isProject ? `<div class="settings-section" id="sv-ctx-limits-section">
        <div class="settings-section-title">Context Handoff</div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Handoff Limit (K tokens)</span>
            <div class="settings-description">A session in this project is asked for a handoff when its context passes this. 100 to 950. Leave empty for the default (<span id="sv-ctx-limit-default">400</span>K).</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-ctx-limit" min="100" max="950" step="1" placeholder="400">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Ask Again After (K tokens)</span>
            <div class="settings-description">After a handoff the session is asked again this far past it. 25 to 500. Leave empty for the default (<span id="sv-ctx-rearm-default">150</span>K). Both have their own Save button. Running sessions use them from their next step on.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-ctx-rearm" min="25" max="500" step="1" placeholder="150">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <div class="settings-description" id="sv-ctx-limits-note"></div>
          </div>
          <div class="settings-field-control">
            <button class="settings-check-updates-btn" id="sv-ctx-limits-save">Save Handoff Limits</button>
          </div>
        </div>
      </div>` : ''}

      ${!isProject ? `<div class="settings-section">
        <div class="settings-section-title">Application</div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">New project folder</span>
            <div class="settings-description">Where "Add project folder" starts to look. Leave empty for the place
              where you added the last one.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-project-base"
                   placeholder="the last one used"
                   value="${escapeHtml(String(projectBaseValue || ''))}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Text size</span>
            <div class="settings-description">Makes everything in the window larger or smaller.</div>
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
            <span class="settings-label">Terminal Theme</span>
            <div class="settings-description">Colors of the terminals</div>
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
            <span class="settings-label">Terminal Font</span>
            <div class="settings-description">An installed monospaced font, or several separated by commas. Leave empty for the built-in list.</div>
          </div>
          <div class="settings-field-control">
            <input type="text" class="settings-input" id="sv-terminal-font" placeholder="built-in"
                   value="${escapeHtml(String(fontFamilyValue || ''))}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Terminal Font Size</span>
            <div class="settings-description">8 to 32. Ctrl+mouse wheel over a terminal changes it too, in every window.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-terminal-font-size" min="8" max="32" step="1" value="${escapeHtml(String(fontSizeValue))}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Shell Profile</span>
            <div class="settings-description">Shell for plain terminals, shell tasks and pre-launch commands. On Windows, Claude sessions start claude.exe directly, and PowerShell profiles are not loaded.</div>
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

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Reopen last sessions at startup</span>
            <div class="settings-description">Claude sessions that were open when Switchboard last ran come back in the windows they were in. Plain terminals do not.</div>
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
            <span class="settings-label" id="sv-ask-quit-label">Ask before quitting</span>
            <div class="settings-description" id="sv-ask-quit-text">Show one question when quitting would stop a session that works or waits for your answer, a terminal with a running program, a task, or would lose text that is not saved.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-ask-quit" aria-labelledby="sv-ask-quit-label" aria-describedby="sv-ask-quit-text"${askBeforeQuitValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Speak Replies</span>
            <div class="settings-description">Read the focused session's reply aloud when it finishes a turn. Long replies are summarized to fit the time below.</div>
          </div>
          <div class="settings-field-control">
            <select class="settings-select" id="sv-speak-replies">
              <option value="off"${speakRepliesValue === 'off' ? ' selected' : ''}>Off</option>
              <option value="focused"${speakRepliesValue === 'focused' ? ' selected' : ''}>Focused session</option>
            </select>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Speak Alerts</span>
            <div class="settings-description">Announce background sessions that finish or need your input</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-speak-alerts"${speakAlertsValue ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Voice</span>
            <div class="settings-description">${speechVoices.length ? 'The voices of this computer' : 'No voice was found on this computer, so nothing can be spoken'}</div>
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
            <span class="settings-label">Speech Rate</span>
            <div class="settings-description">1 is normal, 3 the fastest, 0.5 the slowest.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-speech-rate" min="0.5" max="3" step="0.1" value="${speechRateValue}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Longest Spoken Reply (seconds)</span>
            <div class="settings-description">A reply that takes longer is summarized. A typical reply is about 90 seconds read in full.</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-speech-window" min="5" max="300" value="${speechWindowValue}">
          </div>
        </div>
        ${notifySettings.html(notifyValues)}

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Max Visible Sessions</span>
            <div class="settings-description">How many sessions a folder shows. The rest is behind "+N older".</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-visible-count" min="1" max="100" value="${visCountValue}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Session Max Age (days)</span>
            <div class="settings-description">Older sessions are behind "+N older", however few there are</div>
          </div>
          <div class="settings-field-control">
            <input type="number" class="settings-input settings-input-compact" id="sv-max-age" min="1" max="365" value="${maxAgeValue}">
          </div>
        </div>

        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">IDE Emulation</span>
            <div class="settings-description">Claude shows files and diffs in a panel beside the terminal. Turn it off to use your own editor. Only new sessions follow a change.</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-mcp-emulation" ${mcpEmulationValue ? 'checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>
      </div>` : ''}

      ${!isProject ? `<div class="settings-section">
        <div class="settings-section-title">Help</div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Keyboard Shortcuts</span>
            <div class="settings-description">Every key of the app, by place, with a filter</div>
          </div>
          <div class="settings-field-control">
            <button type="button" class="settings-check-updates-btn" id="sv-keys-btn">Keyboard shortcuts</button>
          </div>
        </div>
      </div>
      <div class="settings-section">
        <div class="settings-section-title">Updates</div>
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Version</span>
            <div class="settings-description"><span id="sv-current-version"></span> <span id="sv-update-status"></span></div>
          </div>
          <div class="settings-field-control">
            <button class="settings-check-updates-btn" id="sv-check-updates-btn">Check for Updates</button>
          </div>
        </div>
      </div>` : ''}

      <div class="settings-btn-row">
        <button class="settings-cancel-btn" id="sv-cancel-btn">Cancel</button>
        <button class="settings-save-btn" id="sv-save-btn">Save Settings</button>
        ${isProject ? '<button class="settings-remove-btn" id="sv-remove-btn">Hide Project</button>' : ''}
      </div>
    </div>
  `;

    nameFields(settingsViewerBody);
    // Or the first field is a whole sidebar of Tab away, and typing goes to what is covered.
    settingsViewerBody.tabIndex = -1;
    settingsViewerBody.focus();

    // Use-global checkboxes toggle field disabled state
    settingsViewerBody.querySelectorAll('.use-global-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        const field = cb.dataset.field;
        const fieldMap = {
          permissionMode: 'sv-perm-mode',
          worktree: 'sv-worktree',
          worktreeName: 'sv-worktree-name',
          chrome: 'sv-chrome',
          preLaunchCmd: 'sv-pre-launch',
          addDirs: 'sv-add-dirs',
        };
        const input = settingsViewerBody.querySelector('#' + fieldMap[field]);
        if (input) input.disabled = cb.checked;
      });
    });

    notifySettings.wire(settingsViewerBody);

    // Save button
    settingsViewerBody.querySelector('#sv-save-btn').addEventListener('click', async () => {
      let settings = {};

      if (isProject) {
        // Only save fields where "use global" is unchecked
        settingsViewerBody.querySelectorAll('.use-global-cb').forEach(cb => {
          if (!cb.checked) {
            const field = cb.dataset.field;
            const fieldMap = {
              permissionMode: () => settingsViewerBody.querySelector('#sv-perm-mode').value || null,
              worktree: () => settingsViewerBody.querySelector('#sv-worktree').checked,
              worktreeName: () => settingsViewerBody.querySelector('#sv-worktree-name').value.trim(),
              chrome: () => settingsViewerBody.querySelector('#sv-chrome').checked,
              preLaunchCmd: () => settingsViewerBody.querySelector('#sv-pre-launch').value.trim(),
              addDirs: () => settingsViewerBody.querySelector('#sv-add-dirs').value.trim(),
            };
            if (fieldMap[field]) settings[field] = fieldMap[field]();
          }
        });
        // permissionMode and dangerouslySkipPermissions are one choice in the
        // UI and mutually exclusive in main.js, so write them together.
        const pmCb = settingsViewerBody.querySelector('.use-global-cb[data-field="permissionMode"]');
        if (pmCb && !pmCb.checked) {
          const pm = settingsViewerBody.querySelector('#sv-perm-mode').value;
          settings.dangerouslySkipPermissions = pm === DANGEROUS_SKIP;
          settings.permissionMode = pm === DANGEROUS_SKIP ? null : (pm || null);
        }
      } else {
        const pm = settingsViewerBody.querySelector('#sv-perm-mode').value;
        settings.dangerouslySkipPermissions = pm === DANGEROUS_SKIP;
        settings.permissionMode = pm === DANGEROUS_SKIP ? null : (pm || null);
        settings.worktree = settingsViewerBody.querySelector('#sv-worktree').checked;
        settings.worktreeName = settingsViewerBody.querySelector('#sv-worktree-name').value.trim();
        settings.chrome = settingsViewerBody.querySelector('#sv-chrome').checked;
        settings.preLaunchCmd = settingsViewerBody.querySelector('#sv-pre-launch').value.trim();
        settings.addDirs = settingsViewerBody.querySelector('#sv-add-dirs').value.trim();
        settings.visibleSessionCount = parseInt(settingsViewerBody.querySelector('#sv-visible-count').value) || 10;
        settings.sessionMaxAgeDays = parseInt(settingsViewerBody.querySelector('#sv-max-age').value) || 3;
        settings.terminalTheme = settingsViewerBody.querySelector('#sv-terminal-theme').value || 'switchboard';
        settings.terminalFontFamily = settingsViewerBody.querySelector('#sv-terminal-font').value.trim();
        settings.terminalFontSize = clampNum(parseInt(settingsViewerBody.querySelector('#sv-terminal-font-size').value), 8, 32, 12);
        settings.uiScale = parseFloat(settingsViewerBody.querySelector('#sv-ui-scale').value) || 1;
        settings.projectBaseDir = settingsViewerBody.querySelector('#sv-project-base').value.trim();
        settings.mcpEmulation = settingsViewerBody.querySelector('#sv-mcp-emulation').checked;
        settings.shellProfile = settingsViewerBody.querySelector('#sv-shell-profile').value || 'auto';
        settings.restoreOnStartup = settingsViewerBody.querySelector('#sv-restore-startup').value || 'ask';
        settings.askBeforeQuit = settingsViewerBody.querySelector('#sv-ask-quit').checked;
        settings.speakReplies = settingsViewerBody.querySelector('#sv-speak-replies').value || 'off';
        settings.speakAlerts = settingsViewerBody.querySelector('#sv-speak-alerts').checked;
        settings.speechVoice = settingsViewerBody.querySelector('#sv-speech-voice').value || '';
        settings.speechRate = clampNum(parseFloat(settingsViewerBody.querySelector('#sv-speech-rate').value), 0.5, 3, 1);
        settings.speechWindowSec = clampNum(parseInt(settingsViewerBody.querySelector('#sv-speech-window').value), 5, 300, 30);
        Object.assign(settings, notifySettings.read(settingsViewerBody));
      }

      // An absent setting means "use the app default". Writing every field on
      // every Save turned that into a permanent explicit override for settings
      // the user never chose — which is how dangerouslySkipPermissions ended up
      // pinned to false. Keep only fields that were already stored or actually
      // edited, so a Save with no changes is a real no-op.
      if (!isProject) {
        for (const key of Object.keys(settings)) {
          if (current[key] === undefined && unchanged(settings[key], renderedValues[key])) {
            delete settings[key];
          }
        }
        // Ctrl+wheel saves the size while this panel is open somewhere, so an
        // unedited field here can be out of date and must not be written back.
        for (const key of ['terminalFontFamily', 'terminalFontSize']) {
          if (unchanged(settings[key], renderedValues[key])) delete settings[key];
        }
      }

      // Merge inside a transaction rather than read-modify-write out here.
      // The old sequence (getSetting -> spread -> setSetting) drops any key a
      // second window wrote in between, which is how a tightened setting could
      // silently revert to its default.
      if (typeof window.api.mergeSetting === 'function') {
        await window.api.mergeSetting(settingsKey, settings);
      } else {
        if (!isProject) {
          const existing = (await window.api.getSetting('global')) || {};
          settings = { ...existing, ...settings };
        }
        await window.api.setSetting(settingsKey, settings);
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

      // Notify if IDE Emulation changed
      if (!isProject && settings.mcpEmulation !== undefined
          && settings.mcpEmulation !== mcpEmulationValue) {
        const notice = document.createElement('div');
        notice.className = 'settings-notice';
        notice.textContent = 'IDE Emulation was changed. Only new sessions follow it.';
        const saveBtn = settingsViewerBody.querySelector('#sv-save-btn');
        saveBtn.parentElement.insertBefore(notice, saveBtn);
        setTimeout(() => notice.remove(), 8000);
      }

      const saveBtn = settingsViewerBody.querySelector('#sv-save-btn');
      saveBtn.textContent = '✓ Saved';
      saveBtn.style.background = '#2ea043';
      saveBtn.style.color = '#fff';
      setTimeout(() => closeSettingsViewer(), 600);
    });

    // Context handoff limits: the hook's <ctx folder>/limits.json, through main
    // (read-ctx-limits / write-ctx-limits, ctx-limits.js). Not part of Save
    // Settings: it is another file, and main may refuse a value, which is said
    // here. The inputs are in K tokens; blank = the default's.
    const ctxSection = settingsViewerBody.querySelector('#sv-ctx-limits-section');
    if (ctxSection) {
      const limitIn = settingsViewerBody.querySelector('#sv-ctx-limit');
      const rearmIn = settingsViewerBody.querySelector('#sv-ctx-rearm');
      const note = settingsViewerBody.querySelector('#sv-ctx-limits-note');
      const saveCtx = settingsViewerBody.querySelector('#sv-ctx-limits-save');
      const k = (tokens) => String(tokens / 1000);
      const show = (reply) => {
        if (!reply || reply.error) { note.textContent = 'Could not read the limits' + (reply && reply.error ? ' (' + reply.error + ').' : '.'); return; }
        limitIn.value = reply.own.limit == null ? '' : k(reply.own.limit);
        rearmIn.value = reply.own.rearm == null ? '' : k(reply.own.rearm);
        settingsViewerBody.querySelector('#sv-ctx-limit-default').textContent = k(reply.defaults.limit);
        settingsViewerBody.querySelector('#sv-ctx-rearm-default').textContent = k(reply.defaults.rearm);
        limitIn.placeholder = k(reply.defaults.limit);
        rearmIn.placeholder = k(reply.defaults.rearm);
        note.textContent = 'In use: ' + k(reply.effective.limit) + 'K, then ' + k(reply.effective.rearm) + 'K past each handoff.'
          + (reply.code === 'EVERSION' ? ' limits.json is not version 1, so the hook ignores it: the built-in numbers apply, and it is not saved over.'
            : reply.code === 'ESIZE' ? ' limits.json is over 64 KB, so the hook ignores it: the built-in numbers apply, and it is not saved over.'
            : reply.code ? ' limits.json could not be read (' + reply.code + '): the built-in numbers apply.' : '');
      };
      // parseLimitK (ctx-handoff.js): blank = null, text the input could not
      // read (validity.badInput) refused, else whole tokens.
      if (typeof window.api.readCtxLimits !== 'function' || typeof parseLimitK !== 'function') {
        ctxSection.style.display = 'none';
      } else {
        window.api.readCtxLimits(projectPath).then(show, () => show(null));
        saveCtx.addEventListener('click', async () => {
          const limit = parseLimitK(limitIn, 'The handoff limit');
          const rearm = parseLimitK(rearmIn, '“Ask Again After”');
          if (limit.error || rearm.error) { note.textContent = limit.error || rearm.error; return; }
          let reply;
          try { reply = await window.api.writeCtxLimits(projectPath, limit.value, rearm.value); }
          catch (err) { reply = { ok: false, error: String(err && err.message || err) }; }
          if (!reply || !reply.ok) { note.textContent = 'Not saved: ' + ((reply && reply.error) || 'no answer from Switchboard'); return; }
          show(reply);
          note.textContent = 'Saved. ' + note.textContent;
        });
      }
    }

    // Cancel button
    settingsViewerBody.querySelector('#sv-cancel-btn').addEventListener('click', () => {
      closeSettingsViewer();
    });

    settingsViewerBody.querySelector('#sv-keys-btn')?.addEventListener('click', () => window.KeyboardHelp.open());

    // Check for updates button + current version + inline status
    const checkUpdatesBtn = settingsViewerBody.querySelector('#sv-check-updates-btn');
    if (checkUpdatesBtn) {
      window.api.getAppVersion().then(v => {
        const el = settingsViewerBody.querySelector('#sv-current-version');
        if (el) el.textContent = `v${v}`;
      });
      listenForUpdates();
      checkUpdatesBtn.addEventListener('click', () => {
        window.api.updaterCheck();
      });
    }

    // Remove project button
    const removeBtn = settingsViewerBody.querySelector('#sv-remove-btn');
    if (removeBtn) {
      removeBtn.addEventListener('click', async () => {
        if (!await confirmDialog(`Hide "${shortName}" from the list?\n\nNothing is deleted. "Add project folder" shows it again.`, { confirm: 'Hide' })) return;
        await window.api.removeProject(projectPath);
        settingsViewer.style.display = 'none';
        document.getElementById('placeholder').style.display = 'flex';
        if (typeof loadProjects === 'function') loadProjects();
      });
    }
  }

  // Expose globally
  window.openSettingsViewer = openSettingsViewer;
  window.closeSettingsViewer = closeSettingsViewer;
  window.returnToSettings = returnToSettings;
})();
