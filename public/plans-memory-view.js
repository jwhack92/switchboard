// --- Plans & Memory viewers ---
// Depends on globals: cachedPlans, plansContent, planPanel, planViewer,
// memoryContent, memoryPanel, memoryViewer, placeholder, terminalArea,
// statsViewer, settingsViewer, jsonlViewer (app.js)
// Depends on: formatDate (utils.js), pressable (press-keys.js), needEditor (editor-load.js),
// takeViewTurn (view-turn.js)

let currentPlanContent = "";
let currentPlanFilePath = "";
let currentPlanFilename = "";
let cachedMemoryData = { global: { files: [] }, projects: [] };
let currentMemoryFilePath = null;
const memoryCollapsedState = new Map();

// --- Plans ---
async function loadPlans() {
  cachedPlans = await window.api.getPlans();
  renderPlans();
  window.FirstStart?.show();
}

/** lines, words: of a search, where each matches (search-small.js). */
function renderPlans(plans, lines = {}, words = []) {
  plans = plans || cachedPlans;
  plansContent.innerHTML = '';
  if (plans.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'plans-empty';
    empty.textContent = 'No plans yet. Claude writes them in plan mode.';
    plansContent.appendChild(empty);
    return;
  }
  for (const plan of plans) {
    plansContent.appendChild(withSearchLine(buildPlanItem(plan), lines[plan.filename], words));
  }
}

function buildPlanItem(plan) {
  const item = document.createElement('div');
  item.className = 'session-item plan-item';

  const row = document.createElement('div');
  row.className = 'session-row';

  const info = document.createElement('div');
  info.className = 'session-info';

  const titleEl = document.createElement('div');
  titleEl.className = 'session-summary';
  titleEl.textContent = plan.title;

  const filenameEl = document.createElement('div');
  filenameEl.className = 'session-id';
  filenameEl.textContent = plan.filename;

  const metaEl = document.createElement('div');
  metaEl.className = 'session-meta';
  metaEl.textContent = formatDate(new Date(plan.modified));

  info.appendChild(titleEl);
  info.appendChild(filenameEl);
  info.appendChild(metaEl);
  row.appendChild(info);
  item.appendChild(row);

  pressable(item);
  item.addEventListener('click', () => openPlan(plan));
  return item;
}

async function openPlan(plan) {
  const stillWanted = takeViewTurn(); // the first one waits for the editor
  // Mark active in sidebar
  plansContent.querySelectorAll('.plan-item.active').forEach(el => { el.classList.remove('active'); el.ariaCurrent = null; });
  const items = plansContent.querySelectorAll('.plan-item');
  items.forEach(el => {
    if (el.querySelector('.session-id')?.textContent === plan.filename) {
      el.classList.add('active');
      el.ariaCurrent = 'true';
    }
  });

  const [result, noEditor] = await Promise.all([window.api.readPlan(plan.filename), needEditor()]);
  if (!stillWanted()) return;
  if (noEditor || result.error) { await alertDialog(noEditor || result.error, { title: plan.title }); return; }
  currentPlanContent = result.content;
  currentPlanFilePath = result.filePath;
  currentPlanFilename = plan.filename;

  // Hide everything else, the message history of a session too, show plan viewer
  hideAllViewers();
  placeholder.style.display = 'none';
  terminalArea.style.display = 'none';
  planViewer.style.display = 'flex';

  planPanel.open(plan.title, currentPlanFilePath, currentPlanContent, { notUtf8: result.notUtf8 });
  window.PlanSession?.show(plan.filename); // plan-session.js
}

function hideAllViewers() {
  planViewer.style.display = 'none';
  statsViewer.style.display = 'none';
  memoryViewer.style.display = 'none';
  settingsViewer.style.display = 'none';
  jsonlViewer.style.display = 'none';
  terminalArea.style.display = '';
}

function hidePlanViewer() {
  hideAllViewers();
}

// --- Memory ---

async function loadMemories() {
  cachedMemoryData = await window.api.getMemories();
  renderMemories();
  window.FirstStart?.show();
}

function renderMemories(filterIds, lines = {}, words = []) {
  memoryContent.innerHTML = '';
  const data = cachedMemoryData;
  const allFiles = [...data.global.files, ...data.projects.flatMap(p => p.files)];
  if (allFiles.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'plans-empty';
    empty.textContent = 'No agent files yet. CLAUDE.md is one: Claude reads it in every session.';
    memoryContent.appendChild(empty);
    return;
  }

  const inOrder = (files) => (filterIds ? bestFirst(files, (file) => file.filePath, [...filterIds]) : files);

  const groups = [];

  // Global group
  if (data.global.files.length > 0) {
    const globalFiles = filterIds ? data.global.files.filter(f => filterIds.has(f.filePath)) : data.global.files;
    if (globalFiles.length > 0) groups.push(['__global__', 'Global', inOrder(globalFiles)]);
  }

  // Per-project groups
  for (const proj of data.projects) {
    const projFiles = filterIds ? proj.files.filter(f => filterIds.has(f.filePath)) : proj.files;
    if (projFiles.length === 0) continue;
    groups.push([proj.folder, proj.shortName, inOrder(projFiles)]);
  }
  // In a search the group with the best file comes first.
  for (const [key, label, files] of filterIds ? bestFirst(groups, ([, , [best]]) => best.filePath, [...filterIds]) : groups) {
    memoryContent.appendChild(buildMemoryGroup(key, label, files, (file, item) => withSearchLine(item, lines[file.filePath], words)));
  }
}

function buildMemoryGroup(key, label, files, dressed = (_file, item) => item) {
  const group = document.createElement('div');
  group.className = 'project-group';
  const isCollapsed = memoryCollapsedState.get(key) === true; // default expanded
  if (isCollapsed) group.classList.add('collapsed');

  // Header
  const header = document.createElement('div');
  header.className = 'project-header';

  const arrow = document.createElement('span');
  arrow.className = 'arrow';
  arrow.innerHTML = '&#9660;';
  header.appendChild(arrow);

  const nameSpan = document.createElement('span');
  nameSpan.className = 'project-name';
  nameSpan.textContent = label;
  header.appendChild(nameSpan);

  const countBadge = document.createElement('span');
  countBadge.className = 'memory-file-count';
  countBadge.textContent = files.length;
  header.appendChild(countBadge);

  pressable(header, { label: `${label}, ${files.length} file${files.length === 1 ? '' : 's'}`, expanded: !isCollapsed });
  header.addEventListener('click', () => {
    const nowCollapsed = !group.classList.contains('collapsed');
    group.classList.toggle('collapsed');
    memoryCollapsedState.set(key, nowCollapsed);
    header.setAttribute('aria-expanded', String(!nowCollapsed));
  });

  group.appendChild(header);

  // Files list
  const filesList = document.createElement('div');
  filesList.className = 'project-sessions';
  for (const file of files) {
    filesList.appendChild(dressed(file, buildMemoryItem(file)));
  }
  group.appendChild(filesList);

  return group;
}

function buildMemoryItem(file) {
  const item = document.createElement('div');
  item.className = 'session-item memory-item';
  item.dataset.filepath = file.filePath;

  const row = document.createElement('div');
  row.className = 'session-row';

  // Icon: schedule clock for schedule-*.md files, brain for everything else
  const isSchedule = file.filename.startsWith('schedule-');
  const icon = document.createElement('span');
  icon.className = isSchedule ? 'memory-schedule-icon' : 'memory-brain-icon';
  icon.innerHTML = isSchedule
    ? ICONS.schedule(15)
    : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/><path d="M17.599 6.5a3 3 0 0 0 .399-1.375"/><path d="M6.003 5.125A3 3 0 0 0 6.401 6.5"/><path d="M3.477 10.896a4 4 0 0 1 .585-.396"/><path d="M19.938 10.5a4 4 0 0 1 .585.396"/><path d="M6 18a4 4 0 0 1-1.967-.516"/><path d="M19.967 17.484A4 4 0 0 1 18 18"/></svg>';
  row.appendChild(icon);

  const info = document.createElement('div');
  info.className = 'session-info';

  const titleEl = document.createElement('div');
  titleEl.className = 'session-summary';
  // Every skill is a SKILL.md: it goes by the name of its folder.
  titleEl.textContent = file.name || file.filename;

  const pathEl = document.createElement('div');
  pathEl.className = 'session-id';
  pathEl.textContent = file.displayPath;

  const metaEl = document.createElement('div');
  metaEl.className = 'session-meta';
  metaEl.textContent = formatDate(new Date(file.modified));

  info.appendChild(titleEl);
  info.appendChild(pathEl);
  info.appendChild(metaEl);
  row.appendChild(info);
  // The name and not the row: a schedule's row holds a button of its own.
  pressable(titleEl, { label: `${file.name || file.filename}, ${file.displayPath}` });

  // Play button for schedule files
  if (isSchedule) {
    const playBtn = document.createElement('button');
    playBtn.className = 'schedule-play-btn';
    playBtn.title = 'Run now';
    playBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 384 512" fill="currentColor" stroke="currentColor" stroke-width="0"><path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80L0 432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z"></path></svg>';
    const playIcon = '<svg width="12" height="12" viewBox="0 0 384 512" fill="currentColor" stroke="currentColor" stroke-width="0"><path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80L0 432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z"></path></svg>';
    const spinnerIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>';
    const checkIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    playBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      playBtn.classList.add('running');
      playBtn.innerHTML = spinnerIcon;
      playBtn.title = 'Starting…';
      const result = await window.api.runScheduleNow(file.filePath);
      playBtn.classList.remove('running');
      if (result && !result.ok) {
        // Nothing was started, so the button must not say Launched.
        playBtn.innerHTML = playIcon;
        playBtn.title = 'Run now';
        console.error('Schedule run failed:', result.error);
        await alertDialog(result.error, { title: `“${file.name || file.filename}” was not run` });
        return;
      }
      playBtn.classList.add('done');
      playBtn.innerHTML = checkIcon;
      playBtn.title = 'Started';
      setTimeout(() => {
        playBtn.classList.remove('done');
        playBtn.innerHTML = playIcon;
        playBtn.title = 'Run now';
      }, 2000);
    });
    row.appendChild(playBtn);
  }

  item.appendChild(row);

  item.addEventListener('click', () => openMemory(file));
  return item;
}

async function openMemory(file) {
  const stillWanted = takeViewTurn();
  // Mark active in sidebar
  memoryContent.querySelectorAll('.memory-item.active').forEach(el => { el.classList.remove('active'); el.ariaCurrent = null; });
  const target = memoryContent.querySelector(`.memory-item[data-filepath="${CSS.escape(file.filePath)}"]`);
  if (target) {
    target.classList.add('active');
    target.ariaCurrent = 'true';
  }

  const [{ content, notUtf8, error }, noEditor] = await Promise.all([window.api.readMemory(file.filePath), needEditor()]);
  if (!stillWanted()) return;
  if (noEditor) { await alertDialog(noEditor, { title: file.filename }); return; }
  if (error) { await alertDialog(error, { title: `“${file.filename}” was not opened` }); return; }
  currentMemoryFilePath = file.filePath;

  // Show memory viewer in main area
  hideAllViewers();
  placeholder.style.display = 'none';
  terminalArea.style.display = 'none';
  memoryViewer.style.display = 'flex';

  memoryPanel.open(file.name ? `${file.name}/${file.filename}` : file.filename, file.filePath, content, { notUtf8 });
}
