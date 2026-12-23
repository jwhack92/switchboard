// --- Stats view ---
// Depends on globals: escapeHtml (utils.js), statsViewerBody (app.js)
// Optional: loadTokenStats (token-stats-view.js), behind a typeof guard.

// Which sub-tab the Stats view shows. Kept here, not in the DOM, so leaving
// the Stats tab and coming back lands on the same one. Default is Activity.
let statsSubtab = 'activity';
let statsSubtabsWired = false;

// The days of the stats cache are 'YYYY-MM-DD'. A calendar day is written that
// way from its own year, month and date, never with toISOString: that is the
// day in UTC, and east of Greenwich midnight still belongs to the day before.
function statsDayKey(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

// Noon, for stepping by days: where the clocks change at midnight, midnight is missing once a year.
function statsToday() {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return today;
}

const STATS_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const statsDayNumber = (key) => Date.parse(key + 'T00:00:00Z') / 86400000;

// What a bar or a cell says on hover, for a screen reader too: a title on a plain div is not read out.
function statsPicture(node, text) {
  node.title = text;
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', text.replace(/\n/g, ', '));
}

function statsGroup(node, label) {
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', label);
}

function statsTokensBody() {
  return document.getElementById('stats-tokens-body');
}

// Wired on the first loadStats rather than at script load: this file is parsed
// before app.js and must not depend on anything being ready at that moment.
function wireStatsSubtabs() {
  if (statsSubtabsWired) return;
  const buttons = document.querySelectorAll('#stats-viewer-header .stats-subtab');
  if (!buttons || !buttons.length) return;
  statsSubtabsWired = true;
  for (const btn of buttons) {
    btn.addEventListener('click', () => setStatsSubtab(btn.dataset.subtab));
  }
}

function setStatsSubtab(name) {
  const next = name === 'tokens' ? 'tokens' : 'activity';
  // A click on the tab already showing must not start another /stats run.
  if (next === statsSubtab) return;
  statsSubtab = next;
  loadStats();
}

// The dispatcher. Called by app.js on every Stats tab click and by the strip.
// It shows one container and hides the other; each renderer writes only into
// its own container, so an Activity refresh that is still pending when Tokens
// is clicked finishes out of sight instead of landing on the Tokens view.
function loadStats() {
  wireStatsSubtabs();
  const tokensBody = statsTokensBody();
  // Without the container or the script (an old index.html, a failed script
  // load) the view falls back to Activity, exactly as before this change.
  const showTokens = statsSubtab === 'tokens' && !!tokensBody && typeof loadTokenStats === 'function';

  const buttons = document.querySelectorAll('#stats-viewer-header .stats-subtab');
  for (const btn of buttons || []) {
    const active = btn.dataset.subtab === (showTokens ? 'tokens' : 'activity');
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }

  statsViewerBody.style.display = showTokens ? 'none' : '';
  document.getElementById('stats-viewer-header')?.classList.toggle('shows-tokens', showTokens); // the note there is about the other page
  if (tokensBody) tokensBody.style.display = showTokens ? '' : 'none';

  // refreshStats spawns a PTY /stats run (main.js); it is not started while
  // Tokens is the active sub-tab.
  if (showTokens) return loadTokenStats();
  return renderActivity();
}

let cachedUsage = null; // the limits as this render read them

/** An answer about the limits, with the time it is from: it can be drawn again much later. */
function usageReadNow(usage) {
  return { ...usage, _readAt: Date.now() - (Number.isFinite(usage?.ageMs) ? Math.max(0, usage.ageMs) : 0) };
}

// Counts the renders, so that only the latest one writes when several wait.
let activityRender = 0;

// The note of a refresh that is under way. Beside numbers it stands in the header:
// over them it pushed them down when it came and up when it went.
let statsNote = null;
function dropStatsNote() { statsNote?.remove(); statsNote = null; }

// A refresh with nothing to do answers at once; its note would only flicker.
const STATS_NOTE_AFTER_MS = 300;

// The cached numbers are drawn at once. The refresh goes on in the main process
// and is drawn when it is done, also after the page was left and opened again
// (every caller gets the same run). It stops after a minute unless `long` is set
// (stats-refresh.js); the page then offers the long one.
async function renderActivity({ long = false } = {}) {
  const render = ++activityRender;
  dropStatsNote();
  const current = () => render === activityRender;
  const refresh = window.api.refreshStats({ long }).catch(() => ({ statsError: 'Switchboard could not ask Claude for them.' }));
  // An older reading of the limits would look like the current one.
  cachedUsage = null;
  window.api.getUsage().catch(() => ({ _error: true })).then((usage) => {
    if (!current()) return;
    cachedUsage = usageReadNow(usage);
    buildUsageSection(cachedUsage);
  });

  const cached = await window.api.getStats().catch(() => null);
  if (!current()) return;
  if (cached) drawActivity(cached);
  else {
    statsViewerBody.replaceChildren();
    if (cachedUsage) buildUsageSection(cachedUsage); // its answer was the quicker one
  }

  const atOnce = cached && await Promise.race([refresh, new Promise((resolve) => setTimeout(resolve, STATS_NOTE_AFTER_MS))]);
  if (!current()) return;
  if (!atOnce) {
    statsNote = statsUpdatingNote(cached, long);
    // The long one was asked for in the page, and has more to say than the header has room for.
    if (cached && !long) document.getElementById('stats-viewer-header').appendChild(statsNote);
    else statsViewerBody.insertBefore(statsNote, statsViewerBody.firstChild);
  }

  const result = await refresh;
  if (!current()) return;
  dropStatsNote();
  drawActivity(result?.stats || cached, { statsError: result?.statsError, statsCode: result?.statsCode, done: true });
  if (result?.tooLong) statsViewerBody.insertBefore(statsTooLongNote(result.stats), statsViewerBody.firstChild);
}

function statsTooLongNote(stats) {
  const note = document.createElement('div');
  note.className = 'stats-refresh-error';
  note.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = `${stats ? `These numbers go up to ${stats.lastComputedDate || 'the last update'}` : 'There are no numbers yet'}, and a minute was not enough to update them. `
    + 'Claude Code reads every conversation on this computer for that. With a long history it can take an hour or more and slow other work down. ';
  const button = document.createElement('button');
  button.className = 'stats-long-update';
  button.textContent = 'Update anyway';
  button.onclick = () => renderActivity({ long: true });
  note.append(text, button);
  return note;
}

function statsUpdatingNote(cached, long) {
  const note = document.createElement('div');
  note.className = 'stats-spinner';
  note.setAttribute('role', 'status');
  const icon = document.createElement('div');
  icon.className = 'stats-spinner-icon';
  const text = document.createElement('span');
  text.textContent = `Updating stats\u2026${cached ? ` The numbers below go up to ${cached.lastComputedDate || 'the last update'}.` : ''}`
    + (long ? ' This can take an hour or more. It goes on when you leave this page, and stops when Switchboard closes.' : '');
  text.title = text.textContent; // in the header it can be cut off
  note.append(icon, text);
  return note;
}

function drawActivity(stats, { statsError = null, statsCode = null, done = false } = {}) {
  const scrollTop = statsViewerBody.scrollTop;
  const usage = cachedUsage; // null while the answer is under way: it draws itself
  statsViewerBody.replaceChildren();

  // A refresh that fails must say so. Falling back to the cache and rendering it
  // without comment is how this page showed April data for five months.
  if (statsError) {
    const notice = document.createElement('div');
    notice.className = 'stats-refresh-error';
    notice.setAttribute('role', 'status');
    notice.textContent = `Your activity could not be updated. ${statsError}${stats ? ' These are the numbers from last time.' : ''}`;
    statsNextStep(notice, statsCode);
    statsViewerBody.appendChild(notice);
  }

  if (!stats && done && !statsError) {
    const empty = document.createElement('div');
    empty.className = 'plans-empty';
    empty.textContent = 'No activity yet. It is counted from your Claude sessions.';
    statsViewerBody.appendChild(empty);
  }

  if (stats) {
    // dailyActivity may be an array of {date, messageCount, ...} or an object
    const rawDaily = stats.dailyActivity || {};
    let dailyMap = {};
    if (Array.isArray(rawDaily)) {
      for (const entry of rawDaily) {
        dailyMap[entry.date] = entry.messageCount || 0;
      }
    } else {
      for (const [date, data] of Object.entries(rawDaily)) {
        dailyMap[date] = typeof data === 'number' ? data : (data?.messageCount || data?.messages || data?.count || 0);
      }
    }
    buildHeatmap(dailyMap, stats.lastComputedDate);
    buildDailyBarChart(stats);
    buildStatsSummary(stats, dailyMap);
  }

  // Build usage section below charts (from /usage output)
  if (usage) buildUsageSection(usage);

  if (stats) {
    const notice = document.createElement('div');
    notice.className = 'stats-notice';
    const lastDate = stats.lastComputedDate || 'unknown';
    notice.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" style="vertical-align:-2px;margin-right:6px;flex-shrink:0"><circle cx="8" cy="8" r="7"/><line x1="8" y1="5" x2="8" y2="9"/><circle cx="8" cy="11.5" r="0.5" fill="currentColor" stroke="none"/></svg>Counted by Claude Code, up to ${escapeHtml(lastDate)}.`;
    statsViewerBody.appendChild(notice);
  }
  statsViewerBody.scrollTop = scrollTop;
}

/** The button that helps with what is missing: Claude Code itself, or the sign-in. */
function statsNextStep(notice, code) {
  const start = window.FirstStart;
  if (!start || !code) return;
  const [first] = start.words('sessions').actions;
  // Nobody can sign in to a program that is not there.
  if (code === 'signed-out' && first?.[0] === 'install') return;
  const action = code === 'no-claude' ? ['install', 'How to install Claude Code']
    : ['start', 'folder'].includes(first?.[0]) ? first : ['find', 'Open a session…'];
  const row = document.createElement('div');
  row.append(start.button(action, false));
  notice.append(row);
}

function usageProblem(usage) {
  switch (usage._reason) {
    case 'no_token': return 'The limits belong to a Claude subscription, and nobody is signed in to one here. Type /login in a session to sign in.';
    case 'http_401': return 'The sign-in to Claude has expired. The next session you use renews it.';
    case 'http_429': return 'The limits were asked for too often, so the service answers later.';
    case 'no_five_hour': case 'no_reset_instant': case 'bad_json':
      return 'The answer about your limits has a form that this version of Switchboard cannot read.';
    case 'network': return 'The limits could not be read: no answer from Anthropic. Check the connection.';
    default: return 'The limits could not be read. Try again later.';
  }
}

/** The limits an answer names: { label, pct, reset }, pct null for a value that is no percentage. */
function usageItems(usage) {
  // Prefer the API's self-describing `limits` rows: they carry their own label
  // and cover model-scoped windows (e.g. "Week (Fable)") that no fixed key list
  // can anticipate. The flat keys below are the fallback for an older response
  // shape — the per-model ones among them have gone null server-side.
  const items = Array.isArray(usage.limits) && usage.limits.length
    ? usage.limits.map(l => ({ label: l.label, pct: l.percent, reset: l.reset }))
    : [
      { key: 'session', label: 'Five hours', resetKey: 'sessionReset' },
      { key: 'weekAll', label: 'Week (all models)', resetKey: 'weekAllReset' },
      { key: 'weekSonnet', label: 'Week (Sonnet)', resetKey: 'weekSonnetReset' },
      { key: 'weekOpus', label: 'Week (Opus)', resetKey: 'weekOpusReset' },
    ].map(i => ({ label: i.label, pct: usage[i.key], reset: usage[i.resetKey] }));
  return items.filter(item => item.pct !== undefined && item.pct !== null)
    .map(item => ({ ...item, pct: Number.isFinite(item.pct) && item.pct >= 0 ? item.pct : null }));
}

let usageRefreshHadKeys = false;

function buildUsageSection(usage) {
  // Remove existing usage container if present (for refresh)
  const existing = statsViewerBody.querySelector('.usage-container');
  const hadKeys = !!usageRefreshHadKeys || !!document.activeElement?.closest?.('.usage-container');
  usageRefreshHadKeys = false;
  if (existing) existing.remove();

  const container = document.createElement('div');
  container.className = 'usage-container';

  const titleRow = document.createElement('div');
  titleRow.className = 'usage-title-row';
  const title = document.createElement('div');
  title.className = 'daily-chart-title';
  const items = usage._rateLimited || usage._error ? [] : usageItems(usage);
  // The page can stay open for hours, and nothing reads the limits again by itself.
  const readAt = new Date(usage._readAt ?? usageReadNow(usage)._readAt);
  title.textContent = items.length
    ? `Usage limits \u00b7 as of ${String(readAt.getHours()).padStart(2, '0')}:${String(readAt.getMinutes()).padStart(2, '0')}`
    : 'Usage limits';
  titleRow.appendChild(title);

  const refreshBtn = document.createElement('button');
  refreshBtn.className = 'usage-refresh-btn';
  refreshBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>';
  refreshBtn.title = 'Read the limits again';
  refreshBtn.setAttribute('aria-label', 'Read the limits again');
  refreshBtn.onclick = async () => {
    refreshBtn.classList.add('usage-refresh-spinning');
    usageRefreshHadKeys = document.activeElement === refreshBtn; // disabled, it loses them
    refreshBtn.disabled = true;
    let freshUsage;
    try { freshUsage = await window.api.getUsage(); } catch { freshUsage = { _error: true }; }
    // The page was drawn again meanwhile: that reading is the newer one.
    if (!container.parentNode) return;
    cachedUsage = usageReadNow(freshUsage);
    buildUsageSection(cachedUsage);
  };
  titleRow.appendChild(refreshBtn);
  container.appendChild(titleRow);

  // Show rate limit or error notice
  if (!items.length) {
    const notice = document.createElement('div');
    notice.className = 'usage-rate-limited';
    if (usage._rateLimited) {
      const secs = usage.retryAfterSeconds || 0;
      const mins = Math.ceil(secs / 60);
      notice.textContent = secs > 0
        ? `The limits were asked for too often. Try again in about ${mins} minute${mins !== 1 ? 's' : ''}.`
        : 'The limits were asked for too often. Try again later.';
    } else if (usage._error) {
      notice.textContent = usageProblem(usage);
      if (usage._reason === 'no_token') statsNextStep(notice, 'signed-out');
    } else {
      notice.textContent = 'The answer about your usage named no limits, so none are shown.';
    }
    container.appendChild(notice);
    const statsNotice = statsViewerBody.querySelector('.stats-notice');
    if (statsNotice) statsViewerBody.insertBefore(container, statsNotice);
    else statsViewerBody.appendChild(container);
    if (hadKeys && document.activeElement === document.body) refreshBtn.focus(); // not if the user went on
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'usage-grid';

  for (const item of items) {
    const pct = item.pct;
    const card = document.createElement('div');
    card.className = 'usage-card';

    const header = document.createElement('div');
    header.className = 'usage-card-header';
    const label = document.createElement('span');
    label.className = 'usage-card-label';
    label.textContent = item.label;
    header.appendChild(label);
    const pctEl = document.createElement('span');
    pctEl.className = 'usage-card-pct';
    pctEl.textContent = pct === null ? 'unknown' : pct + '%';
    header.appendChild(pctEl);
    card.appendChild(header);

    if (pct !== null) {
      const track = document.createElement('div');
      track.className = 'usage-track';
      const fill = document.createElement('div');
      fill.className = 'usage-fill' + (pct >= 80 ? ' usage-fill-high' : '');
      fill.style.width = Math.min(Math.max(pct, 1), 100) + '%';
      track.appendChild(fill);
      card.appendChild(track);
    }

    if (item.reset) {
      const reset = document.createElement('div');
      reset.className = 'usage-card-reset';
      reset.textContent = 'Resets ' + item.reset;
      card.appendChild(reset);
    }

    grid.appendChild(card);
  }

  container.appendChild(grid);
  // Insert before the stats notice footer if it exists, otherwise append
  const statsNotice = statsViewerBody.querySelector('.stats-notice');
  if (statsNotice) statsViewerBody.insertBefore(container, statsNotice);
  else statsViewerBody.appendChild(container);
  if (hadKeys && document.activeElement === document.body) refreshBtn.focus(); // not if the user went on
}

function buildDailyBarChart(stats) {
  const rawTokens = stats.dailyModelTokens || [];
  const rawActivity = stats.dailyActivity || [];

  // Build maps for last 30 days
  const tokenMap = {};
  if (Array.isArray(rawTokens)) {
    for (const entry of rawTokens) {
      let total = 0;
      for (const count of Object.values(entry.tokensByModel || {})) total += count;
      tokenMap[entry.date] = total;
    }
  }
  const activityMap = {};
  if (Array.isArray(rawActivity)) {
    for (const entry of rawActivity) activityMap[entry.date] = entry;
  }

  // Generate last 30 days
  const days = [];
  const dates = [];
  const today = statsToday();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    dates.push(d);
    days.push(statsDayKey(d));
  }
  // Claude's cache ends with the last day it has counted. What comes after it is not known, which is not 0.
  const counted = STATS_DAY_RE.test(stats.lastComputedDate) ? stats.lastComputedDate : null;

  const tokenValues = days.map(d => tokenMap[d] || 0);
  const msgValues = days.map(d => activityMap[d]?.messageCount || 0);
  const toolValues = days.map(d => activityMap[d]?.toolCallCount || 0);
  const maxTokens = Math.max(...tokenValues, 1);
  const maxMsgs = Math.max(...msgValues, 1);

  const container = document.createElement('div');
  container.className = 'daily-chart-container';

  const title = document.createElement('div');
  title.className = 'daily-chart-title';
  title.textContent = 'Last 30 days';
  container.appendChild(title);

  const chart = document.createElement('div');
  chart.className = 'daily-chart';
  statsGroup(chart, 'Tokens and messages per day, last 30 days');

  for (let i = 0; i < days.length; i++) {
    const col = document.createElement('div');
    col.className = 'daily-chart-col';

    const bar = document.createElement('div');
    bar.className = 'daily-chart-bar';
    const pct = (tokenValues[i] / maxTokens) * 100;
    bar.style.height = Math.max(pct, tokenValues[i] > 0 ? 3 : 0) + '%';

    const msgPct = (msgValues[i] / maxMsgs) * 100;
    const msgBar = document.createElement('div');
    msgBar.className = 'daily-chart-bar-msgs';
    msgBar.style.height = Math.max(msgPct, msgValues[i] > 0 ? 3 : 0) + '%';

    const d = dates[i];
    const dayLabel = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    let tokStr;
    if (tokenValues[i] >= 1e6) tokStr = (tokenValues[i] / 1e6).toFixed(1) + 'M';
    else if (tokenValues[i] >= 1e3) tokStr = (tokenValues[i] / 1e3).toFixed(1) + 'K';
    else tokStr = tokenValues[i].toString();
    const unknown = counted && days[i] > counted && !(days[i] in tokenMap) && !(days[i] in activityMap);
    statsPicture(col, unknown ? `${dayLabel}\nNot counted yet`
      : `${dayLabel}\n${tokStr} tokens\n${msgValues[i]} messages\n${toolValues[i]} tool calls`);

    const label = document.createElement('div');
    label.className = 'daily-chart-label';
    label.textContent = d.getDate().toString();

    col.appendChild(bar);
    col.appendChild(msgBar);
    col.appendChild(label);
    chart.appendChild(col);
  }

  container.appendChild(chart);

  // Legend
  const legend = document.createElement('div');
  legend.className = 'daily-chart-legend';
  legend.innerHTML = '<span class="daily-chart-legend-dot tokens"></span> Tokens <span class="daily-chart-legend-dot msgs"></span> Messages';
  container.appendChild(legend);

  statsViewerBody.appendChild(container);
}

function buildHeatmap(counts, counted) {
  const container = document.createElement('div');
  container.className = 'heatmap-container';

  // Generate 52 weeks of dates ending today
  const today = statsToday();
  const dayOfWeek = today.getDay(); // 0=Sun
  const endDate = new Date(today);
  const startDate = new Date(today);
  startDate.setDate(startDate.getDate() - (52 * 7 + dayOfWeek));

  // Month labels
  const monthLabels = document.createElement('div');
  monthLabels.className = 'heatmap-month-labels';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  let lastMonth = -1;
  const weekStarts = [];
  const d = new Date(startDate);
  while (d <= endDate) {
    if (d.getDay() === 0) {
      weekStarts.push(new Date(d));
    }
    d.setDate(d.getDate() + 1);
  }

  // Calculate month label positions
  const colWidth = 16; // 13px cell + 3px gap
  for (let w = 0; w < weekStarts.length; w++) {
    const m = weekStarts[w].getMonth();
    if (m !== lastMonth) {
      const label = document.createElement('span');
      label.className = 'heatmap-month-label';
      label.textContent = months[m];
      label.style.position = 'absolute';
      label.style.left = (w * colWidth) + 'px';
      monthLabels.appendChild(label);
      lastMonth = m;
    }
  }
  monthLabels.style.position = 'relative';
  monthLabels.style.height = '16px';
  container.appendChild(monthLabels);

  // Grid wrapper (day labels + grid)
  const wrapper = document.createElement('div');
  wrapper.className = 'heatmap-grid-wrapper';

  // Day labels
  const dayLabels = document.createElement('div');
  dayLabels.className = 'heatmap-day-labels';
  const dayNames = ['', 'Mon', '', 'Wed', '', 'Fri', ''];
  for (const name of dayNames) {
    const label = document.createElement('div');
    label.className = 'heatmap-day-label';
    label.textContent = name;
    dayLabels.appendChild(label);
  }
  wrapper.appendChild(dayLabels);

  // Quartile thresholds
  const nonZero = Object.values(counts).filter(c => c > 0).sort((a, b) => a - b);
  const q1 = nonZero[Math.floor(nonZero.length * 0.25)] || 1;
  const q2 = nonZero[Math.floor(nonZero.length * 0.5)] || 2;
  const q3 = nonZero[Math.floor(nonZero.length * 0.75)] || 3;

  // Grid
  const grid = document.createElement('div');
  grid.className = 'heatmap-grid';
  statsGroup(grid, 'Messages per day, last year. Days without activity are left out.');

  const cursor = new Date(startDate);
  while (cursor <= endDate) {
    const dateStr = statsDayKey(cursor);
    const count = counts[dateStr] || 0;
    let level = 0;
    if (count > 0) {
      if (count <= q1) level = 1;
      else if (count <= q2) level = 2;
      else if (count <= q3) level = 3;
      else level = 4;
    }

    const cell = document.createElement('div');
    cell.className = `heatmap-cell heatmap-level-${level}`;
    const displayDate = cursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    if (count > 0) statsPicture(cell, `${displayDate}: ${count} messages`);
    else cell.title = `${displayDate}: ${STATS_DAY_RE.test(counted) && dateStr > counted ? 'Not counted yet' : 'No activity'}`;
    grid.appendChild(cell);

    cursor.setDate(cursor.getDate() + 1);
  }

  wrapper.appendChild(grid);
  container.appendChild(wrapper);

  // Legend
  const legend = document.createElement('div');
  legend.className = 'heatmap-legend';
  const lessLabel = document.createElement('span');
  lessLabel.className = 'heatmap-legend-label';
  lessLabel.textContent = 'Less';
  legend.appendChild(lessLabel);
  for (let i = 0; i <= 4; i++) {
    const cell = document.createElement('div');
    cell.className = `heatmap-legend-cell heatmap-level-${i}`;
    legend.appendChild(cell);
  }
  const moreLabel = document.createElement('span');
  moreLabel.className = 'heatmap-legend-label';
  moreLabel.textContent = 'More';
  legend.appendChild(moreLabel);
  container.appendChild(legend);

  statsViewerBody.appendChild(container);
  container.scrollLeft = container.scrollWidth; // where it is too wide: the last weeks, not the first
}

/**
 * The streak that is still going on and the longest one, in days. `counted` is
 * the last day the cache holds: the days after it are not known, so they do not
 * end a streak. When it is long ago nothing is known about now: current is null.
 */
function calculateStreak(counts, counted) {
  const active = Object.keys(counts).filter(day => counts[day] > 0 && STATS_DAY_RE.test(day)).sort().map(statsDayNumber);
  let longest = 0;
  let streak = 0;
  active.forEach((day, i) => {
    streak = i > 0 && active[i - 1] === day - 1 ? streak + 1 : 1;
    if (streak > longest) longest = streak;
  });
  const today = statsDayNumber(statsDayKey(statsToday()));
  const last = active.length ? active[active.length - 1] : -Infinity;
  const known = STATS_DAY_RE.test(counted) ? statsDayNumber(counted) : today - 1;
  // Today can still bring something. The cache is behind by one more day where
  // the local day is ahead of the one in UTC.
  if (known < today - 2 && last < today - 1) return { current: null, longest };
  return { current: last >= Math.min(today - 1, known) ? streak : 0, longest };
}

function buildStatsSummary(stats, dailyMap) {
  const summaryEl = document.createElement('div');
  summaryEl.className = 'stats-summary';

  const { current: currentStreak, longest: longestStreak } = calculateStreak(dailyMap, stats.lastComputedDate);

  // Total messages from map
  let totalMessages = 0;
  for (const count of Object.values(dailyMap)) {
    totalMessages += count;
  }
  // Prefer stats.totalMessages if available and larger
  if (stats.totalMessages && stats.totalMessages > totalMessages) {
    totalMessages = stats.totalMessages;
  }

  // Without a total: the sessions of each day, or nothing. The number of days is not a number of sessions.
  const perDay = (Array.isArray(stats.dailyActivity) ? stats.dailyActivity : []).filter(day => Number.isFinite(day?.sessionCount));
  const totalSessions = Number.isFinite(stats.totalSessions) ? stats.totalSessions
    : perDay.length ? perDay.reduce((sum, day) => sum + day.sessionCount, 0) : null;

  // Model usage — values are objects with token counts, show as cards
  const models = stats.modelUsage || {};

  const cards = [
    { value: totalSessions === null ? '\u2013' : totalSessions.toLocaleString('en-US'), label: 'All sessions' },
    { value: totalMessages.toLocaleString('en-US'), label: 'All messages' },
    { value: currentStreak === null ? '\u2013' : currentStreak + 'd', label: 'Current streak' },
    { value: longestStreak + 'd', label: 'Longest streak' },
  ];

  // The cache lists a model under its alias and under its dated name: one card, with both.
  const byName = new Map();
  for (const [model, usage] of Object.entries(models)) {
    const shortName = model.replace(/^claude-/, '').replace(/-\d{8}$/, '');
    byName.set(shortName, (byName.get(shortName) || 0) + (usage?.inputTokens || 0) + (usage?.outputTokens || 0));
  }
  for (const [label, tokens] of byName) {
    // Format token count in millions/thousands
    let valueStr;
    if (tokens >= 1e9) valueStr = (tokens / 1e9).toFixed(1) + 'B';
    else if (tokens >= 1e6) valueStr = (tokens / 1e6).toFixed(1) + 'M';
    else if (tokens >= 1e3) valueStr = (tokens / 1e3).toFixed(1) + 'K';
    else valueStr = String(tokens);
    cards.push({ value: valueStr, label: label + ' tokens' });
  }

  for (const card of cards) {
    const el = document.createElement('div');
    el.className = 'stat-card';
    el.innerHTML = `<span class="stat-card-value">${escapeHtml(card.value)}</span><span class="stat-card-label">${escapeHtml(card.label)}</span>`;
    summaryEl.appendChild(el);
  }

  statsViewerBody.appendChild(summaryEl);
}
