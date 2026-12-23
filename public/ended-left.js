// ended-left.js: the last line of Processes: which sessions that have ended left files that are not
// committed. The column "Still open" knows only those that run, so in the morning one opened the
// page of each session of the day before, or the Git tab of each project.
//
//   createEndedLeft({ onOpen })   { el, close }: the part below the list (process-view.js)
//
// Nothing is read before the button is pressed: main looks into the transcripts of the last days
// (session-left.js). Names come from transcripts: only ever set as text.
//
// Reads when called: sessionMap (app.js), SessionChains (session-chains.js), shortProjectPath (utils.js).
(function () {
  'use strict';

  const files = (n) => `${n} ${n === 1 ? 'file' : 'files'} not committed`;
  const sessions = (n) => `${n} ${n === 1 ? 'session' : 'sessions'}`;

  /** answer: that of main, or null. What is not known is said. */
  function endedText(answer) {
    if (!answer) return 'The sessions that have ended could not be read. Close this and try again.';
    const { list, looked, unknown, days, more } = answer;
    if (!looked) return `No session has ended in the last ${days} days.`;
    return [
      `Of ${sessions(looked)} that ended in the last ${days} days, ${list.length || 'none'} ${list.length === 1 ? 'has' : 'have'} files that are not committed${list.length ? '' : ', as far as is known'}.`,
      unknown && `Of ${unknown} it is not known: ${unknown === 1 ? 'its folder is' : 'their folders are'} gone or ${unknown === 1 ? 'does' : 'do'} not answer, or could not be read.`,
      more && `${more} older ${more === 1 ? 'one was' : 'ones were'} left out.`,
    ].filter(Boolean).join(' ');
  }

  function createEndedLeft({ onOpen }) {
    const make = (tag, className, text = '') => { const el = document.createElement(tag); el.className = className; if (text) el.textContent = text; return el; };
    const el = make('div', 'ended-left');
    const button = make('button', 'process-view-close ended-left-btn', 'Files not committed of ended sessions');
    button.type = 'button';
    const said = make('div', 'ended-left-said');
    said.setAttribute('role', 'status');
    said.tabIndex = -1;
    const rows = make('div', 'ended-left-list');
    el.append(button, said, rows);
    let closed = false;

    function rowOf({ id, count, names }) {
      const session = sessionMap.get(id);
      const row = make('div', 'process-view-row process-view-item');
      const name = make('div', 'ended-left-name');
      const label = (session && SessionChains.nameOf(session)) || `Session ${id.slice(0, 8)}`;
      const folder = make('span', 'process-view-folder', session?.projectPath ? shortProjectPath(session.projectPath) : '');
      folder.title = session?.projectPath || '';
      name.append(make('span', 'process-view-name', label), folder);
      const left = make('span', 'process-view-left is-open', files(count));
      left.title = [...names, ...(count > names.length ? [`and ${count - names.length} more`] : [])].join('\n');
      const show = make('button', 'process-view-end ended-left-show', 'Show');
      show.type = 'button';
      show.title = 'Work of this session: its files, commits and branches';
      show.setAttribute('aria-label', `Show the work of ${label}`);
      show.addEventListener('click', () => onOpen(id));
      row.append(name, left, show);
      return row;
    }

    async function look() {
      if (button.getAttribute('aria-disabled') === 'true') return;
      button.setAttribute('aria-disabled', 'true');    // not disabled: that takes the keyboard off it
      said.textContent = 'Reading the sessions of the last days…';
      const answer = await window.api.endedSessionsLeft().catch(() => null);
      if (closed) return;
      const had = document.activeElement === button;
      button.remove();
      said.textContent = endedText(answer);
      rows.append(...(answer?.list || []).map(rowOf));
      if (had) (rows.querySelector('button') || said).focus({ preventScroll: true });
    }
    button.addEventListener('click', look);

    return { el, close() { closed = true; } };
  }

  const api = { createEndedLeft, endedText };
  if (typeof window !== 'undefined') window.EndedLeft = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
