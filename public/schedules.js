// Scheduled tasks in the renderer: the list, the dialog that edits one, the
// dropdown that lists them, and the launch when main says one is due.
//
// A schedule is a saved prompt plus a time (public/schedule-time.js). Main
// ticks once a minute and sends 'schedule-due' with everything resolved; the
// session it starts is an ordinary one (launchNewSession) that carries the
// schedule's id so its row can show a clock chip. A schedule lives in one
// place: with a projectId it is listed in the project view under its track,
// without one it is a folder schedule on the Sessions tab, under `cwd`.
//
// This fork registers only the Claude harness, so there is no Codex branch
// anywhere below; the CLI row still reads the harness registry rather than a
// hardcoded list, so a harness added later appears without touching this file.
//
// Depends on globals: launchNewSession, openSessions, showContextMenu, loadProjects,
// escapeHtml, formatDate, shortProjectPath, PICONS, SessionConfig,
// SessionConfigForm, holdFields (dialogs.js), showStatusNote, clearStatusNote (status-note.js),
// goToSession (quick-switcher.js), sessionMap (app.js), WEEKDAYS/PRESETS/describeTiming/nextDueAt/describeNextRun
// (public/schedule-time.js).

let cachedSchedules = [];
let schedulesRead = false; // whether that is what main said last, or main did not answer

async function loadSchedules() {
  try {
    const list = await window.api.listSchedules();
    schedulesRead = Array.isArray(list);
    if (schedulesRead) cachedSchedules = list; // no answer: the last list stays
  } catch { schedulesRead = false; }
  if (typeof schedulesToStopChanged === 'function') schedulesToStopChanged();
  window.SchedulesPage?.schedulesChanged();
  return cachedSchedules;
}

function scheduleById(id) {
  return cachedSchedules.find(s => s.id === id) || null;
}

/** Folder schedules of a Sessions-tab folder. */
function schedulesForFolder(projectPath) {
  return cachedSchedules.filter(s => !s.projectId && s.cwd && samePathKey(s.cwd) === samePathKey(projectPath));
}

/** A project's schedules, from the tree node when it has them, else the cache. */
function schedulesForProject(project) {
  if (Array.isArray(project?.schedules)) return project.schedules;
  return cachedSchedules.filter(s => s.projectId === project?.id);
}

/**
 * Why a schedule is not firing, in words, or '' when it is. Mirrors
 * projects.js schedulePausedReason so the dropdown and main agree.
 */
function schedulePauseLabel(schedule, project = null) {
  if (!schedule.enabled) return 'off';
  if (project?.status === 'done') return 'paused: project done';
  if (schedule.trackId && project) {
    const track = (project.tracks || []).find(t => t.id === schedule.trackId);
    if (track?.status === 'done') return 'paused: track done';
  }
  return '';
}

function scheduleNextRunLabel(schedule, project = null) {
  const paused = schedulePauseLabel(schedule, project);
  if (paused) return paused;
  const now = Date.now();
  const due = nextDueAt(schedule, now);
  return due === null ? 'never' : describeNextRun(due, now);
}

function scheduleLastRunLabel(schedule) {
  if (!schedule.lastRunAt) return 'never';
  const at = Date.parse(schedule.lastRunAt);
  return Number.isFinite(at) ? formatDate(new Date(at)) : 'never';
}

// --- Launching ---

/** Start the session for a schedule main says is due, and answer its id. Never steals focus. Throws when it did not start. */
async function launchScheduledSession(launch) {
  if (!launch || launch.error || !launch.schedule || !launch.target) return;
  const { schedule, target, runtime } = launch;
  const runtimeId = runtime || 'claude';
  const defaults = await window.api.getEffectiveSettings(target.projectPath);
  const options = SessionConfig.resolveOptions(runtimeId, defaults, schedule.sessionConfig?.[runtimeId] || {});
  options.runtime = runtimeId;
  options.initialPrompt = schedule.prompt;
  options.scheduleId = schedule.id;
  if (launch.runId) options.scheduleRunId = launch.runId;
  const sessionId = await launchNewSession(target, options, { focus: false });
  const notOpened = 'Its terminal could not be opened. The new row in the session list shows why.';
  if (!sessionId) throw new Error(notOpened);
  const entry = openSessions.get(sessionId);
  if (entry) entry.onNotStarted = () => {
    clearStatusNote(runNoteKey(schedule.id));
    window.api.reportScheduleNotStarted(schedule.name, notOpened, launch.runId);
  };
  return sessionId;
}

const runNoteKey = (scheduleId) => `schedule-run ${scheduleId}`;

/** Its session starts behind what is on screen, and its row can be far down the list: without a word the click seemed to do nothing. */
function sayRunStarted(schedule, sessionId) {
  if (window.SchedulesPage?.isOpen()) return; // the page says it itself
  showStatusNote({ key: runNoteKey(schedule.id), text: `“${schedule.name}” started.`, ms: 10000,
    action: { label: 'Show', run: () => goToSession({ session: sessionMap.get(sessionId) || { sessionId }, running: true }) } });
}

/** makesUp: the missed run this one makes up for, if it does. */
async function runScheduleNow(schedule, makesUp) {
  const launch = await window.api.startScheduleRun(schedule.id, makesUp);
  if (launch?.error) { sayFailure(`“${schedule.name}” was not started`, launch.error, ''); return; }
  try {
    const sessionId = await launchScheduledSession(launch);
    if (sessionId) sayRunStarted(schedule, sessionId);
  } catch (err) {
    window.api.reportScheduleNotStarted(schedule.name, err.message, launch.runId, true);
    sayFailure(`“${schedule.name}” was not started`, err, '');
  }
}

async function toggleScheduleEnabled(schedule) {
  const result = await window.api.updateSchedule(schedule.id, { enabled: !schedule.enabled });
  if (result?.error) sayFailure(`“${schedule.name}” was not turned ${schedule.enabled ? 'off' : 'on'}`, result.error, '');
  else await refreshSchedules();
}

/** Asked, though it has Undo: its prompt is nowhere else, and Undo ends with this window. isChanged: something is typed in its box. Answers whether it is gone. */
async function deleteScheduleFlow(schedule, { isChanged = false } = {}) {
  if (!await confirmDialog(`${isChanged ? 'What you changed here is lost. ' : ''}Undo brings the task back as it was saved, until this window closes.`, { title: `Delete the scheduled task “${schedule.name}”?`, confirm: 'Delete', danger: true })) return false;
  const result = await window.api.deleteSchedule(schedule.id);
  if (result?.error) sayFailure(`The scheduled task “${schedule.name}” is still there`, result.error, TRY_AGAIN);
  else {
    await refreshSchedules();
    noteRemoved(`Deleted the scheduled task “${schedule.name}”`, result.undo);
  }
  return !result?.error;
}

/** Reload the list and whatever is showing it. */
async function refreshSchedules() {
  await loadSchedules();
  loadProjects();
}

// --- The dropdown ---

const allSchedulesItem = () => ({ label: 'All scheduled tasks', icon: PICONS.clock(13), onClick: () => window.SchedulesPage.open() });

/**
 * Menu rows for a list of schedules, each with its own submenu, then a row to
 * add one. `place` says where a new one goes: { projectId, trackId } or { cwd }.
 */
function scheduleMenuItems(schedules, place, project = null) {
  const items = [];
  if (schedules.length) {
    items.push({ head: 'Scheduled tasks' });
    for (const s of schedules) {
      const paused = schedulePauseLabel(s, project);
      items.push({
        label: s.name,
        icon: PICONS.clock(13),
        muted: !!paused,
        hint: paused || scheduleNextRunLabel(s, project),
        submenu: [
          { head: describeTiming(s) },
          { label: 'Edit…', icon: PICONS.pencil(13), onClick: () => showScheduleDialog({ schedule: s, project }) },
          { label: 'Run now', icon: PICONS.play(13), onClick: () => runScheduleNow(s) },
          { label: s.enabled ? 'Turn off' : 'Turn on', icon: PICONS.check(13), onClick: () => toggleScheduleEnabled(s) },
          { label: 'Last runs', icon: PICONS.clock(13), onClick: () => window.SchedulesPage.open(s.id) },
          { sep: true },
          { label: 'Delete…', icon: PICONS.trash(13), danger: true, onClick: () => deleteScheduleFlow(s) },
        ],
      });
    }
    items.push({ sep: true });
  }
  items.push({ label: 'New scheduled task…', icon: PICONS.plus(13), onClick: () => showScheduleDialog({ ...place, project }) });
  if (schedules.length) items.push(allSchedulesItem());
  return items;
}

/** The Sessions-tab clock: straight to the dialog when the folder has none, else the list. */
function showFolderScheduleMenu(projectPath, anchor) {
  const schedules = schedulesForFolder(projectPath);
  if (!schedules.length) { showScheduleDialog({ cwd: projectPath }); return; }
  showContextMenu(scheduleMenuItems(schedules, { cwd: projectPath }), { anchor });
}

/** Behind "Scheduled tasks" in the menu of a project: its tasks by track, a new one, and the page of all. */
function projectScheduleItems(project) {
  const schedules = schedulesForProject(project);
  const items = [];
  const groups = [{ track: null, list: schedules.filter(s => !s.trackId) }];
  for (const t of project.tracks || []) groups.push({ track: t, list: schedules.filter(s => s.trackId === t.id) });
  for (const g of groups) {
    if (!g.list.length) continue;
    const rows = scheduleMenuItems(g.list, { projectId: project.id, trackId: g.track?.id || null }, project);
    // One heading per track, then only the tasks: they are what has a submenu.
    items.push({ head: g.track ? g.track.name : 'General' });
    items.push(...rows.filter(r => r.submenu));
  }
  if (items.length) items.push({ sep: true });
  items.push({ label: 'New scheduled task…', icon: PICONS.plus(13), onClick: () => showScheduleDialog({ projectId: project.id, trackId: null, project }) });
  items.push(allSchedulesItem());
  return items;
}

/** Tint and badge for a clock button, from how many schedules it has. */
function decorateScheduleButton(btn, schedules) {
  const live = schedules.filter(s => s.enabled).length;
  btn.classList.toggle('has-schedules', schedules.length > 0);
  btn.classList.toggle('all-off', schedules.length > 0 && live === 0);
  let badge = btn.querySelector('.schedule-count');
  if (schedules.length) {
    if (!badge) { badge = document.createElement('span'); badge.className = 'schedule-count'; btn.appendChild(badge); }
    badge.textContent = String(schedules.length);
    btn.title = schedules.length === 1 ? '1 scheduled task' : `${schedules.length} scheduled tasks`;
  } else {
    if (badge) badge.remove();
    btn.title = 'New scheduled task';
  }
}

// --- The chip on a session row ---

/**
 * "clock Name · 9:00 AM" for a session a schedule started, else ''. `compact`
 * has no time, and a narrow sidebar drops the name (.mark-label); the tooltip
 * has both.
 */
function scheduleChipHtml(session, { compact = false } = {}) {
  if (!session?.scheduleId) return '';
  const schedule = scheduleById(session.scheduleId);
  const name = schedule ? schedule.name : 'Scheduled';
  const at = Date.parse(session.scheduledAt || '');
  const when = Number.isFinite(at) ? ScheduleRunText.clockTime(new Date(at)) : '';
  const title = `Started by the scheduled task “${name}”` + (Number.isFinite(at) ? ` at ${new Date(at).toLocaleString()}` : '');
  if (compact) return `<span class="pane-tag pane-tag--schedule pane-tag--compact" title="${escapeHtml(title)}">${PICONS.clock(11)}<span class="mark-label">${escapeHtml(name)}</span></span>`;
  return `<span class="pane-tag pane-tag--schedule" title="${escapeHtml(title)}">${PICONS.clock(9)}${escapeHtml(name)}${when ? ` · ${escapeHtml(when)}` : ''}</span>`;
}

// --- The dialog ---

function pad2(n) { return String(n).padStart(2, '0'); }

/**
 * Create or edit a schedule. `schedule` set means edit; otherwise `place`
 * says where the new one goes: { projectId, trackId } or { cwd }. `project`
 * is the tree node, for the track picker and the pause label.
 */
function showScheduleDialog({ schedule = null, projectId = null, trackId = null, cwd = null, project = null } = {}) {
  const editing = !!schedule;
  const isProject = editing ? !!schedule.projectId : !!projectId;
  const tracks = (project?.tracks || []).filter(t => t.status !== 'done' || t.id === schedule?.trackId);
  const fromFile = !!schedule?.sourceFile;
  const configs = SessionConfig.normalizeByCli(schedule?.sessionConfig || {});
  const state = {
    every: schedule?.every || 'day',
    atHour: schedule?.atHour ?? 9,
    atMinute: schedule?.atMinute ?? 0,
    weekday: schedule?.weekday ?? 1,
    cron: schedule?.cron || null,
  };

  const overlay = document.createElement('div');
  overlay.className = 'new-session-overlay';
  const dialog = document.createElement('div');
  // Both classes, deliberately. .schedule-dialog carries this dialog's own sizing;
  // .new-session-dialog is what carries the viewport cap and the sticky action bar
  // (style.css) that keep Cancel/Save reachable once the dialog outgrows the window.
  // This is the tallest dialog in the app, so it is the one that needs them.
  dialog.className = 'new-session-dialog schedule-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', editing ? 'Edit scheduled task' : 'New scheduled task');

  const where = isProject
    ? (project ? project.name : 'this project')
    : shortProjectPath(editing ? schedule.cwd : cwd);

  dialog.innerHTML = `
    <h3>${editing ? 'Edit scheduled task' : 'New scheduled task'} — ${escapeHtml(where)}</h3>
    <div class="settings-field settings-field-wide">
      <div class="settings-field-info"><span class="settings-label">Name</span></div>
      <div class="settings-field-control"><input type="text" class="settings-input" id="sd-name" aria-label="Name" placeholder="e.g. Morning digest" value="${escapeHtml(schedule?.name || '')}"></div>
    </div>
    ${isProject ? `
    <div class="settings-field">
      <div class="settings-field-info"><span class="settings-label">Track</span><div class="settings-description">Its sessions start here</div></div>
      <div class="settings-field-control">
        <select class="settings-select" id="sd-track" aria-label="Track">
          <option value="">General</option>
          ${tracks.map(t => `<option value="${escapeHtml(t.id)}" ${(editing ? schedule.trackId : trackId) === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
        </select>
      </div>
    </div>` : ''}
    <div class="settings-field settings-field-wide">
      <div class="settings-field-info"><span class="settings-label">When</span><div class="settings-description" id="sd-when-desc"></div></div>
      <div class="settings-field-control sd-when">
        <div class="sd-presets" id="sd-presets" role="group" aria-label="When"></div>
        <div class="sd-time-row" id="sd-time-row">
          <label id="sd-weekday-wrap">on <select class="settings-select" id="sd-weekday">${WEEKDAYS.map((d, i) => `<option value="${i}" ${state.weekday === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
          <label id="sd-time-wrap">at <input type="time" class="settings-input settings-input-compact sd-time" id="sd-time" value="${pad2(state.atHour)}:${pad2(state.atMinute)}"></label>
          <label id="sd-minute-wrap">at minute <input type="number" min="0" max="59" class="settings-input settings-input-compact" id="sd-minute" value="${state.atMinute}"></label>
        </div>
      </div>
    </div>
    <div class="settings-field settings-field-wide">
      <div class="settings-field-info"><span class="settings-label">Prompt</span><div class="settings-description">${fromFile ? 'Imported from a schedule file. The file stays the source of truth; this prompt only points at it.' : 'The first message of each session. It knows nothing of the others.'}</div></div>
      <div class="settings-field-control"><textarea class="settings-input sd-prompt" id="sd-prompt" aria-label="Prompt" rows="6" placeholder="What should the session do?">${escapeHtml(schedule?.prompt || '')}</textarea></div>
    </div>
    <div class="settings-field">
      <div class="settings-field-info"><span class="settings-label">Program</span></div>
      <div class="settings-field-control">
        <select class="settings-select" id="sd-cli" aria-label="Program"></select>
      </div>
    </div>
    <div class="settings-field settings-field-wide">
      <div class="settings-field-info"><span class="settings-label">Session settings</span><div class="settings-description settings-late" id="sd-defaults-folder">Loading folder defaults…</div></div>
      <div class="settings-field-control"><select class="settings-select" id="sd-config-mode" aria-label="Session settings" disabled>
        <option value="defaults">Use folder defaults</option><option value="custom">Customize</option>
      </select></div>
    </div>
    <div class="session-config-fields" id="sd-config-fields" hidden></div>
    <div class="settings-field">
      <div class="settings-field-info"><span class="settings-label">On</span><div class="settings-description">Off keeps it, but it does not run</div></div>
      <div class="settings-field-control"><label class="settings-toggle"><input type="checkbox" id="sd-enabled" aria-label="On" ${schedule ? (schedule.enabled ? 'checked' : '') : 'checked'}><span class="settings-toggle-slider"></span></label></div>
    </div>
    <div class="settings-field">
      <div class="settings-field-info"><span class="settings-label">Catch up on missed runs</span><div class="settings-description">Once afterwards, if Switchboard was closed or the computer slept.</div></div>
      <div class="settings-field-control"><label class="settings-toggle"><input type="checkbox" id="sd-catchup" aria-label="Catch up on missed runs" ${schedule?.catchUp ? 'checked' : ''}><span class="settings-toggle-slider"></span></label></div>
    </div>
    ${editing ? `<div class="sd-runs mono">Last run: ${escapeHtml(scheduleLastRunLabel(schedule))} · Next run: <span id="sd-next"></span></div>` : ''}
    <div class="sd-error" id="sd-error" role="alert" hidden></div>
    <div class="new-session-actions">
      ${editing ? '<button type="button" class="sd-delete-btn">Delete</button>' : ''}
      <span class="ws-flex"></span>
      <button type="button" class="new-session-cancel-btn">Cancel</button>
      <button type="button" class="new-session-start-btn" disabled>${editing ? 'Save' : 'Create'}</button>
    </div>`;

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);
  const keys = holdDialogKeys(overlay);
  nameFields(dialog);

  const presetsEl = dialog.querySelector('#sd-presets');
  const whenDesc = dialog.querySelector('#sd-when-desc');
  const timeInput = dialog.querySelector('#sd-time');
  const minuteInput = dialog.querySelector('#sd-minute');
  const weekdaySel = dialog.querySelector('#sd-weekday');
  const errorEl = dialog.querySelector('#sd-error');
  const configMode = dialog.querySelector('#sd-config-mode');
  const configFields = dialog.querySelector('#sd-config-fields');
  const defaultsFolder = dialog.querySelector('#sd-defaults-folder');
  const saveButton = dialog.querySelector('.new-session-start-btn');
  let configForm = null;
  let configRuntime = null;
  let effectiveDefaults = {};
  let configVersion = 0;
  let configRequest = null;
  let configReady = false;

  // The CLI list comes from the harness registry, like the track row's does,
  // so a CLI added later appears here and one switched off in settings does
  // not. A schedule already naming a disabled one keeps it, visibly.
  //
  // Seeded with Claude and only then refined, because this fork's preload may
  // not expose getHarnesses: a dialog that throws here would be a dialog that
  // never opens, and the registry has exactly one entry to add anyway.
  // Its folder is known once the defaults are read (refreshConfiguration).
  window.SavedPrompts?.addButton(dialog.querySelector('#sd-prompt'), {
    repeats: true, place: () => ({ folder: defaultsFolder.title || schedule?.cwd || cwd || project?.root || '', name: project?.name }),
  });

  const cliSel = dialog.querySelector('#sd-cli');
  const renderCli = (harnesses) => {
    const selected = cliSel.options.length ? cliSel.value : (schedule?.cli || '');
    const options = [{ id: '', label: isProject ? 'Track default' : 'Default (Claude)' }, ...harnesses.map(h => ({ id: h.id, label: h.label }))];
    if (schedule?.cli && !options.some(o => o.id === schedule.cli)) options.push({ id: schedule.cli, label: `${schedule.cli} (off in settings)` });
    cliSel.replaceChildren();
    for (const opt of options) {
      const o = document.createElement('option');
      o.value = opt.id; o.textContent = opt.label; o.selected = selected === opt.id;
      cliSel.appendChild(o);
    }
  };
  renderCli([{ id: 'claude', label: 'Claude' }]);
  Promise.resolve()
    .then(() => window.api.getHarnesses?.())
    .then(list => { if (list && dialog.isConnected) renderCli(list.filter(h => h.enabled !== false)); })
    .catch(() => {});

  function keepConfiguration() {
    if (configForm && configMode.value === 'custom') configs[configRuntime] = configForm.getOverrides();
  }

  function renderConfiguration() {
    configFields.hidden = configMode.value !== 'custom';
    configForm = null;
    configFields.replaceChildren();
    if (configFields.hidden) return;
    const runtime = configRuntime;
    if (!SessionConfig.own(configs, runtime)) configs[runtime] = {};
    configForm = SessionConfigForm.mount(configFields, {
      runtime, defaults: effectiveDefaults, overrides: configs[runtime], inherit: true,
      onChange: values => { configs[runtime] = values; },
    });
  }

  async function refreshConfiguration() {
    keepConfiguration();
    const version = ++configVersion;
    configReady = false;
    configForm = null;
    configFields.hidden = true;
    configMode.disabled = true;
    saveButton.disabled = true;
    defaultsFolder.textContent = 'Loading folder defaults…';
    try {
      const place = isProject
        ? { projectId: editing ? schedule.projectId : projectId, trackId: dialog.querySelector('#sd-track').value || null }
        : { cwd: editing ? schedule.cwd : cwd };
      const context = await window.api.getScheduleContext({ ...place, cli: cliSel.value || null });
      if (version !== configVersion || !dialog.isConnected) return;
      if (context?.error) throw new Error(context.error);
      const defaults = await window.api.getEffectiveSettings(context.target.projectPath);
      if (version !== configVersion || !dialog.isConnected) return;
      configRuntime = context.runtime || 'claude';
      effectiveDefaults = defaults;
      // Only Claude is registered in this fork, so anything else shows its own
      // id rather than a name invented here.
      const label = configRuntime === 'claude' ? 'Claude' : configRuntime;
      defaultsFolder.textContent = `${label} defaults from ${context.target.projectPath}`;
      defaultsFolder.title = context.target.projectPath;
      configMode.value = SessionConfig.own(configs, configRuntime) ? 'custom' : 'defaults';
      configMode.disabled = false;
      renderConfiguration();
      configReady = true;
      saveButton.disabled = false;
    } catch (err) {
      if (version !== configVersion || !dialog.isConnected) return;
      defaultsFolder.textContent = 'The settings of the folder could not be read. What is wrong stands at the bottom.';
      showError(err.message);
    }
  }
  const reloadConfiguration = () => { configRequest = refreshConfiguration(); };
  cliSel.onchange = reloadConfiguration;
  const trackSelect = dialog.querySelector('#sd-track');
  if (trackSelect) trackSelect.onchange = reloadConfiguration;
  configMode.onchange = () => {
    if (configMode.value === 'defaults') delete configs[configRuntime];
    renderConfiguration();
  };
  reloadConfiguration();

  function currentTiming() {
    const t = { every: state.every, atHour: null, atMinute: null, weekday: null, cron: null };
    if (state.every === 'cron') { t.cron = state.cron; return t; }
    if (state.every === 'hour') t.atMinute = Number(minuteInput.value) || 0;
    if (['day', 'weekdays', 'week'].includes(state.every)) {
      const [h, m] = String(timeInput.value || '09:00').split(':').map(Number);
      t.atHour = Number.isFinite(h) ? h : 9;
      t.atMinute = Number.isFinite(m) ? m : 0;
    }
    if (state.every === 'week') t.weekday = Number(weekdaySel.value) || 0;
    return t;
  }

  function renderPresets() {
    const back = rememberFocus(presetsEl);
    presetsEl.innerHTML = PRESETS.map(p =>
      `<button type="button" class="permission-option sd-preset${state.every === p.every ? ' selected' : ''}" data-every="${p.every}" aria-pressed="${state.every === p.every}"><span class="perm-name">${escapeHtml(p.label)}</span></button>`
    ).join('') + (state.every === 'cron'
      ? `<div class="sd-cron-note">Keeps the file's timing: <strong>${escapeHtml(describeTiming({ every: 'cron', cron: state.cron }))}</strong>. Pick a preset to replace it — there is no way back.</div>`
      : '');
    presetsEl.querySelectorAll('.sd-preset').forEach(btn => {
      btn.onclick = () => {
        state.every = btn.dataset.every;
        renderPresets();
        presetsEl.querySelector('.sd-preset.selected').focus(); // the button that had the keyboard is gone
      };
    });
    dialog.querySelector('#sd-time-row').hidden = state.every === 'cron' || state.every === '15m' || state.every === '30m';
    dialog.querySelector('#sd-weekday-wrap').hidden = state.every !== 'week';
    dialog.querySelector('#sd-time-wrap').hidden = !['day', 'weekdays', 'week'].includes(state.every);
    dialog.querySelector('#sd-minute-wrap').hidden = state.every !== 'hour';
    updateWhenDesc();
    back();
  }

  function updateWhenDesc() {
    const timing = currentTiming();
    whenDesc.textContent = describeTiming(timing);
    const next = dialog.querySelector('#sd-next');
    if (next) {
      const now = Date.now();
      const due = nextDueAt(timing, now);
      next.textContent = due === null ? 'never' : describeNextRun(due, now);
    }
  }
  timeInput.oninput = updateWhenDesc;
  minuteInput.oninput = updateWhenDesc;
  weekdaySel.onchange = updateWhenDesc;
  renderPresets();

  function close() { configVersion++; overlay.remove(); document.removeEventListener('keydown', onKey); keys.release(); }
  function showError(msg) { tellIn(errorEl, msg); errorEl.hidden = false; }

  /** What stands in the fields, as text to compare. */
  const shown = () => JSON.stringify([currentTiming(), configs, ...['name', 'prompt', 'cli', 'track'].map(id => dialog.querySelector('#sd-' + id)?.value),
    ...['enabled', 'catchup'].map(id => dialog.querySelector('#sd-' + id).checked)]);
  const atStart = shown();
  const draft = keepFields(overlay, `schedule:${schedule?.id || trackId || projectId || cwd}`, { // dialogs.js
    field: dialog.querySelector('#sd-prompt'), verb: 'save', isThere: editing,
    texts: () => ({ name: dialog.querySelector('#sd-name').value, prompt: dialog.querySelector('#sd-prompt').value }),
    put(kept) { dialog.querySelector('#sd-name').value = kept.name || ''; dialog.querySelector('#sd-prompt').value = kept.prompt || ''; },
    rest: () => JSON.stringify([currentTiming(), configs, ...['cli', 'track'].map(id => dialog.querySelector('#sd-' + id)?.value), ...['enabled', 'catchup'].map(id => dialog.querySelector('#sd-' + id).checked)]),
  });
  const leave = holdFields(overlay, 'a scheduled task', () => shown() !== atStart, close, undefined, draft);

  let saving = false;
  async function save() {
    // Ctrl+Enter repeats while it is held, and each one would create a schedule.
    if (saving) return;
    saving = true;
    try { await saveOnce(); } finally { saving = false; }
  }

  async function saveOnce() {
    await configRequest;
    if (!dialog.isConnected || !configReady) return;
    try { keepConfiguration(); } catch (err) { showError(err.message); return; }
    const timing = currentTiming();
    const patch = {
      name: dialog.querySelector('#sd-name').value,
      prompt: dialog.querySelector('#sd-prompt').value,
      ...timing,
      cli: dialog.querySelector('#sd-cli').value || null,
      sessionConfig: configs,
      enabled: dialog.querySelector('#sd-enabled').checked,
      catchUp: dialog.querySelector('#sd-catchup').checked,
    };
    if (isProject) patch.trackId = dialog.querySelector('#sd-track').value || null;
    let result;
    if (editing) result = await window.api.updateSchedule(schedule.id, patch);
    else result = await window.api.createSchedule(isProject ? { ...patch, projectId } : { ...patch, cwd });
    if (result?.error) { showError(result.error); return; }
    draft.drop();
    close();
    await refreshSchedules();
  }

  dialog.querySelector('.new-session-cancel-btn').onclick = leave;
  dialog.querySelector('.new-session-start-btn').onclick = save;
  const del = dialog.querySelector('.sd-delete-btn');
  if (del) del.onclick = async () => { if (await deleteScheduleFlow(schedule, { isChanged: shown() !== atStart })) { draft.drop(); close(); } }; // what was typed stays until then

  function onKey(e) {
    if (!isTopLayer(overlay)) return;
    if (e.key === 'Escape') { e.stopPropagation(); leave(); }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
  }
  document.addEventListener('keydown', onKey);
  dialog.querySelector('#sd-name').focus(); // at once: until then a key goes to the terminal behind, an Escape too
}

// --- Wiring ---

if (typeof window !== 'undefined' && window.api?.onScheduleDue) {
  window.api.onScheduleDue((launch) => {
    launchScheduledSession(launch).catch(err => {
      console.error('[schedule] launch failed', err);
      window.api.reportScheduleNotStarted?.(launch.schedule.name, err.message, launch.runId);
    });
  });
}
