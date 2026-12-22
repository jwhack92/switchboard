// The page of the scheduled tasks: for each one what became of its last run and
// when it runs next, and unfolded its last 20 runs.
//
//   SchedulesPage.open(scheduleId)   that one unfolded; from the menu of a clock
//                                    (schedules.js) and the quick switcher
//
// It is one more view of the panel over the window (git-graph-panel.js). Main
// keeps the runs (schedule-runs.js in the root) and says when one has changed.
// The page asks for them when it opens and at such a word, and while its window
// is hidden not at all. Names, reasons and replies are only ever set as text.
//
// The rest reads these when it is called:
//   schedules.js: cachedSchedules, runScheduleNow, showScheduleDialog, schedulePauseLabel
//   schedule-time.js: describeTiming, nextDueAt; schedule-run-text.js: ScheduleRunText
//   git-graph-panel.js: openPanelOver, historyPanel
//   quick-switcher.js: closeCoveringViews, goToSession, ignoreHeldKey; open-menus.js: closeOpenMenus
//   app.js: sessionMap, activePtyIds; projects-view.js: findTreeProject; utils.js: shortProjectPath

(function () {
  'use strict';

  let panel = null; // of git-graph-panel.js
  let view = null;

  const isOpen = () => !!panel && historyPanel === panel;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(label, key, name, onClick, className = 'gg-btn') {
    const node = el('button', className, label);
    node.type = 'button';
    node.dataset.key = key; // the keyboard finds it again by this
    if (name) node.setAttribute('aria-label', `${label}: ${name}`);
    node.addEventListener('click', onClick);
    return node;
  }

  function whereOf(schedule, project) {
    if (!schedule.projectId) return shortProjectPath(schedule.cwd);
    const track = project?.tracks?.find((one) => one.id === schedule.trackId);
    return [project?.name, track?.name].filter(Boolean).join(' · ');
  }

  function nextText(schedule, project, now) {
    const paused = schedulePauseLabel(schedule, project);
    if (paused) return `Next: none, it is ${paused}`;
    const due = nextDueAt(schedule, now);
    return due === null ? 'Next: never' : `Next: ${ScheduleRunText.runTime(due, now)}`;
  }

  function createView(first) {
    const root = el('div', 'sr-view');
    const note = el('div', 'sr-note', 'Reading the runs…');
    note.setAttribute('role', 'status');
    const list = el('ul', 'sr-list');
    root.append(note, list);

    const unfolded = new Set(first ? [first] : []);
    let toShow = first;
    let runs = null;
    let gone = false, loading = false, again = false, stale = false;

    async function load() {
      if (document.hidden) { stale = true; return; }
      if (loading) { again = true; return; }
      loading = true;
      stale = false;
      let got;
      try { got = await window.api.listScheduleRuns(); } catch (err) { got = { error: err.message }; }
      loading = false;
      if (gone) return;
      if (got.error) note.textContent = `The runs cannot be read: ${got.error}`;
      else { runs = got; draw(); }
      if (again) { again = false; load(); }
    }

    const starting = new Set(); // schedule ids
    async function start(schedule, makesUp) {
      ignoreHeldKey(); // a held Enter presses again and again
      if (starting.has(schedule.id)) return; // a second press would be a second session
      starting.add(schedule.id);
      try { await runScheduleNow(schedule, makesUp); } finally { starting.delete(schedule.id); }
    }

    async function openRun(run) {
      const session = sessionMap.get(run.sessionId);
      if (!session) { note.textContent = 'Its session is no longer in the list.'; return; }
      await goToSession({ session, running: activePtyIds.has(run.sessionId) });
    }

    /** What a run is, and what can be done about it. */
    function runLine(schedule, run, key, now) {
      const line = el('div', `sr-run is-${run.state}`);
      const { text, more } = ScheduleRunText.describeRun(run, now);
      const words = el('div', 'sr-words');
      words.append(el('span', 'sr-said', more ? `${text}:` : text));
      if (more) words.append(' ', el('span', 'sr-more', more));
      line.append(words);
      const name = `${schedule.name}, ${ScheduleRunText.runTime(run.at, now)}`;
      if (run.sessionId) line.append(button('Open session', `open ${key}`, name, () => openRun(run), run.state === 'waiting' ? 'gg-btn sr-main' : 'gg-btn'));
      if (run.state === 'missed' && !run.madeUpBy) line.append(button('Make up for it', `makeup ${key}`, name, () => start(schedule, run.id)));
      return line;
    }

    function item(schedule, now) {
      const project = schedule.projectId ? findTreeProject(schedule.projectId) : null;
      const mine = runs[schedule.id] || [];
      const { id } = schedule;
      const box = el('li', 'sr-item');
      box.dataset.schedule = id;

      const head = el('div', 'sr-head');
      const title = el('div', 'sr-title');
      title.append(el('h3', 'sr-name', schedule.name), el('span', 'sr-where', [whereOf(schedule, project), describeTiming(schedule)].filter(Boolean).join(' · ')));
      head.append(title,
        button('Run now', `run ${id}`, schedule.name, () => start(schedule)),
        button('Edit…', `edit ${id}`, schedule.name, () => showScheduleDialog({ schedule, project })));
      box.append(head);

      if (mine.length) box.append(runLine(schedule, mine[0], `last ${id}`, now));
      else {
        // One from before the runs were kept.
        const at = Date.parse(schedule.lastRunAt || '');
        box.append(el('div', 'sr-run', Number.isFinite(at) ? `Started ${ScheduleRunText.runTime(at, now)}` : 'Has not run yet'));
      }
      box.append(el('div', 'sr-next', nextText(schedule, project, now)));

      if (mine.length > 1) {
        const isOpenNow = unfolded.has(id);
        const past = el('ol', 'sr-past');
        past.id = `sr-past-${id}`;
        past.hidden = !isOpenNow;
        const fill = () => past.replaceChildren(...mine.map((run) => {
          const row = el('li');
          row.append(runLine(schedule, run, run.id, now));
          return row;
        }));
        if (isOpenNow) fill();
        const fold = button(`Last ${mine.length} runs`, `fold ${id}`, schedule.name, () => {
          past.hidden = !past.hidden;
          if (past.hidden) unfolded.delete(id); else { unfolded.add(id); fill(); }
          fold.setAttribute('aria-expanded', String(!past.hidden));
        }, 'sr-fold');
        fold.setAttribute('aria-expanded', String(isOpenNow));
        fold.setAttribute('aria-controls', past.id);
        box.append(fold, past);
      }
      return box;
    }

    function draw() {
      const now = Date.now();
      const at = list.contains(document.activeElement) ? document.activeElement : null;
      const focused = at?.closest('.sr-item').dataset.schedule;
      const top = list.scrollTop;
      list.replaceChildren(...cachedSchedules.map((schedule) => item(schedule, now)));
      list.scrollTop = top;
      if (at) {
        const buttons = [...list.querySelectorAll('button')];
        // One that has done its work is gone, "Make up for it": then the first one of its task.
        const next = buttons.find((one) => one.dataset.key === at.dataset.key) || itemOf(focused)?.querySelector('button');
        if (next) next.focus({ preventScroll: true }); else root.closest('.gg-panel').focus();
      }
      note.textContent = cachedSchedules.length ? '' : 'There are no scheduled tasks. The clock on a folder or a project makes one.';
      if (toShow) {
        const target = itemOf(toShow);
        toShow = null;
        target?.scrollIntoView({ block: 'nearest' });
        target?.querySelector('button').focus({ preventScroll: true });
      }
    }

    const itemOf = (id) => [...list.children].find((one) => one.dataset.schedule === id);
    const seen = () => { if (!document.hidden && stale) load(); };
    document.addEventListener('visibilitychange', seen);

    return {
      mount: (body) => { body.append(root); load(); },
      focus() { if (!root.contains(document.activeElement)) root.closest('.gg-panel').focus(); },
      destroy() { gone = true; document.removeEventListener('visibilitychange', seen); },
      load,
      /** The schedules themselves were read again (schedules.js). */
      redraw() { if (runs) draw(); },
      show(id) { unfolded.add(id); toShow = id; if (runs) draw(); },
    };
  }

  function open(scheduleId = null) {
    if (isOpen()) { if (scheduleId) view.show(scheduleId); return; }
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    openPanelOver({ sessionId: null, title: 'Scheduled tasks', view: () => (view = createView(scheduleId)) });
    panel = historyPanel;
  }

  window.api.onScheduleRunsChanged(() => { if (isOpen()) view.load(); });
  window.SchedulesPage = { open, isOpen, schedulesChanged() { if (isOpen()) view.redraw(); } };
})();
