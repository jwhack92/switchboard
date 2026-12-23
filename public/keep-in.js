// keep-in.js: "Keep in", in the menu of a session's terminal, for the selected text. What was
// decided in one session and holds for all of them goes into the CLAUDE.md of its folder, and
// what is left for tomorrow into the todos of its project. Before, one copied it, looked for
// the file or the project in another tab, pasted it there and came back.
//
// CLAUDE.md is what every later session is told, and a terminal shows text from anywhere. So
// the file opens beside the terminal with the text at its end, not saved: the user reads it
// and saves it. A todo is one line of a list, which nobody reads before the user starts it.
// What cannot be seen in the terminal goes into neither.
//
// Reads when called: cachedProjectTreeAll, isPathInside, projectForSession, loadProjectFiles, selectProject (projects-view.js),
// planState (projects-view.js), activeTab (app.js), openFileToAdd (file-panel.js), sessionOnScreen (quick-switcher.js), clickTab
// (view-history.js), showStatusNote (status-note.js), showCopyNote (copy-text.js),
// pathBasename (projects-view.js).

(function () {
  'use strict';

  const POINTS_MAX = 20;
  const POINT_CHARS = 500;     // longer is no todo
  const TEXT_CHARS = 20000;
  const PROJECTS_MAX = 3;      // one folder can be in several
  const FILES = ['CLAUDE.md', '.claude/CLAUDE.md'];

  const MARK = /^\s*(?:[-*+\u2022\u25e6\u2023]|\d{1,3}[.)]|[\u2610\u2611\u2612\u2714])\s+(?:\[[ xX]\]\s+)?(?=\S)/;
  const HIDDEN = /[^\P{C}\n]|\p{Default_Ignorable_Code_Point}/gu;

  /** The text as it was seen: no line ends of Windows, nothing hidden, no mark of an answer, and no more indent than it needs. */
  function tidy(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/[^\S\n]/g, ' ').replace(HIDDEN, '')
      .replace(/^\s*[\u25cf\u23fa] /, (mark) => ' '.repeat(mark.length)).split('\n').map((line) => line.trimEnd());
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines.at(-1)) lines.pop();
    if (!lines.length) return '';
    // A selection begins in the middle of a row as a rule: its first line says nothing of the indent.
    const indents = lines.slice(1).filter(Boolean).map((line) => line.search(/\S/));
    const indent = indents.length ? Math.min(...indents) : 0;
    return [lines[0].trimStart(), ...lines.slice(1).map((line) => line.slice(indent))].join('\n');
  }

  /** The points of a list, each as one line, or the whole text as one. The heading over a list is none. */
  function pointsOf(text) {
    const points = [];
    let isList = false;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const mark = MARK.exec(line);
      if (mark) {
        if (!isList && points.length && /:$/.test(points.join(' '))) points.length = 0;
        isList = true;
        points.push(line.slice(mark[0].length).trim());
      } else if (points.length) points[points.length - 1] += ` ${line.trim()}`;
      else points.push(line.trim());
    }
    return points;
  }

  const todos = (n) => (n === 1 ? '1 todo' : `${n} todos`);

  async function toClaudeFile({ sessionId, projectPath }, text) {
    const folder = pathBasename(projectPath);
    let file = null;
    for (const name of FILES) {
      const answer = await window.api.readProjectFile(projectPath, name, { asText: true }).catch((err) => ({ ok: false, error: err.message }));
      if (answer.ok) { file = answer.filePath; break; }
      if (answer.code !== 'ENOENT') { showCopyNote(`${name} of ${folder} cannot be opened. ${answer.error}`); return; }
    }
    if (!file) { showCopyNote(`${folder} has no CLAUDE.md. /init in the session makes one.`); return; }
    if (sessionOnScreen() !== sessionId) return;    // the user has gone on
    if (!await openFileToAdd(sessionId, file, text)) showCopyNote('Nothing was added to CLAUDE.md: it is not open for editing.');
  }

  function showTodos(project) {
    if (activeTab !== 'projects') clickTab('projects');
    planState(project).atTodos = true;
    selectProject(project.id, { tab: 'plan' });
  }

  async function toTodos(project, points) {
    let added = 0, error = '';
    for (const point of points) {
      const answer = await window.api.appendPlanItem(project.id, 'todos', point).catch((err) => ({ error: err.message }));
      if (answer?.error) { error = answer.error; break; }
      added++;
    }
    if (added) await loadProjectFiles(project, { force: true });
    const text = error ? `${added ? `Only ${added} of ${todos(points.length)}` : 'Nothing'} was added to ${project.name}. ${error}` : `${todos(added)} added to ${project.name}`;
    showStatusNote({ key: 'keep-in', text, error: !!error, ms: error ? 0 : 8000, action: added ? { label: 'Show', run: () => showTodos(project) } : null });
  }

  /** The project a session belongs to, or else those that its folder is attached to. */
  function projectsOf(session) {
    const own = projectForSession(session)?.project;
    if (own) return [own];
    return (cachedProjectTreeAll?.projects || []).filter((project) => (project.folders || []).some(({ path }) => isPathInside(session.projectPath, path))).slice(0, PROJECTS_MAX);
  }

  /** The rows behind "Keep in". text: the selection, with whole lines. */
  function items(entry, text) {
    const { session } = entry;
    if (session.type === 'terminal' || !session.projectPath) return [];
    const kept = tidy(text);
    if (!kept) return [];
    const points = pointsOf(kept);
    const isTooLong = points.length > POINTS_MAX || points.some((point) => point.length > POINT_CHARS);
    // On a card of the grid no file can open beside the terminal.
    return [
      sessionOnScreen() === session.sessionId && { label: 'CLAUDE.md of this folder', disabled: kept.length > TEXT_CHARS, hint: kept.length > TEXT_CHARS ? 'too long' : 'you save it', onClick: () => toClaudeFile(session, kept) },
      ...projectsOf(session).map((project) => ({ label: `Todos of ${project.name}`, disabled: isTooLong, hint: isTooLong ? 'too long' : todos(points.length), onClick: () => toTodos(project, points) })),
    ].filter(Boolean);
  }

  const api = { items, tidy, pointsOf };
  if (typeof window !== 'undefined') window.KeepIn = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
