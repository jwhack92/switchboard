// note-list.js: what the Notes page lists, as data.
//
// noteView() turns main's answers (get-memories, get-plans, get-notes) and a search into
// what the chosen kind shows: rows, the newest first, or sections and groups, with their
// words; plans-memory-view.js draws them. All that the page can say is decided here, so
// that a test can ask for each state.
// Pure: no DOM.

(function (root) {
  const OPEN_UP_TO = 30;      // files; a larger group starts closed
  const HITS_OPEN = 300;      // up to so many hits of a search are all shown; drawing thousands takes a second

  /** What can be chosen over the list, and what a row says of its kind. */
  const NOTE_KINDS = [
    { id: 'all', label: 'All' },
    { id: 'memory', label: 'Memory', source: 'Memory' },
    { id: 'plan', label: 'Plans', source: 'Plan' },
    { id: 'handoff', label: 'Handoffs', source: 'Handoff' },
    { id: 'kb', label: 'Knowledge', source: 'Knowledge' },
  ];
  const sourceOf = (kind) => NOTE_KINDS.find((one) => one.id === kind).source;
  const isNoteKind = (kind) => NOTE_KINDS.some((one) => one.id === kind);

  /**
   * The name of a note in the list. The first words of a handoff are the same in most of them
   * ("Handoff from session 1a2b3c4d (its name): "): the row says already that it is one, and what it is about is behind them.
   */
  const rowName = (kind, title) => (kind === 'handoff' && title.replace(/^handoff(?:\s+(?:from|of)\s+session\s+[0-9a-f]{6,})?(?:\s*\([^()]*\))?\s*[:,\u2013\u2014-]\s+/i, '')) || title;

  const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

  /** → (file) => whether another one of `files` has its name too: only then is there more to say than the name. */
  function twins(files, nameOf) {
    const count = new Map();
    for (const file of files) count.set(nameOf(file), (count.get(nameOf(file)) || 0) + 1);
    return (file) => count.get(nameOf(file)) > 1;
  }

  /** What a scan did not take from a knowledge folder, in words, or ''. */
  function leftOutText(leftOut) {
    const { more, large, links, unread } = leftOut || {};
    const parts = [
      more && 'files past the first 5,000 or 100 MB',
      large && `${plural(large, 'file', 'files')} over 2 MB`,
      links && plural(links, 'symbolic link', 'symbolic links'),
      unread && `${plural(unread, 'file or folder', 'files or folders')} that could not be read`,
    ].filter(Boolean);
    return parts.length ? `Left out: ${parts.join('; ')}.` : '';
  }

  function folderWords({ state, error, leftOut, files }) {
    if (state === 'loading') return 'This folder is being read.';
    if (state === 'missing') return 'This folder was not found.';
    if (state !== 'ok') return `This folder could not be read: ${error}.`;
    return [files.length ? '' : 'No .md file in this folder.', leftOutText(leftOut)].filter(Boolean).join(' ');
  }

  function handoffWords({ state, error, older, large, files }) {
    if (state === 'loading') return 'The handoffs are being read.';
    if (state !== 'ok') return `The handoffs could not be read: ${error}.`;
    return [
      files.length ? '' : 'No handoff was written yet.',
      older ? `${plural(older, 'older one is', 'older ones are')} not listed.` : '',
      large ? `Left out: ${plural(large, 'file', 'files')} over 2 MB.` : '',
    ].filter(Boolean).join(' ');
  }

  // --- The newest first, in one list ---

  const NOT_READ = { memory: 'The memory files could not be read.', plan: 'The plans could not be read.', notes: 'The knowledge folders and handoffs could not be read.' };

  /** Each note once: { kind, path, title, where, modified, file }. planWhere(plan): the folder of the session that wrote it, or ''. */
  function allRows({ memory, plans, notes, planWhere = () => '' }) {
    const rows = new Map();
    const add = (kind, path, title, where, file) => { if (!rows.has(path)) rows.set(path, { kind, path, title, where, modified: file.modified, file }); };
    const isRead = (answer) => answer && answer !== 'failed';
    if (isRead(memory)) {
      for (const file of memory.global.files) add('memory', file.filePath, file.name || file.filename, 'Global', file);
      for (const project of memory.projects) for (const file of project.files) add('memory', file.filePath, file.name || file.filename, project.shortName, file);
    }
    if (isRead(plans)) for (const plan of plans) add('plan', plan.path, plan.title, planWhere(plan), plan);
    if (isRead(notes)) {
      for (const file of notes.handoffs.files) add('handoff', file.path, file.title, file.project || '', file);
      for (const folder of notes.folders) for (const file of folder.files) add('kb', file.path, file.title, [folder.name, ...file.rel.split('/').slice(0, -1)].join('/'), file);
    }
    const at = new Map([...rows.values()].map((row) => [row, Date.parse(row.modified) || 0]));
    return [...at.keys()].sort((a, b) => at.get(b) - at.get(a));
  }

  /** What of the notes could not be read: their rows are missing in the list of all kinds. */
  function failedWords({ handoffs, folders }) {
    const failed = folders.filter(({ state }) => state !== 'ok' && state !== 'loading');
    return [
      handoffs.state !== 'ok' && handoffWords(handoffs),
      ...failed.map(({ name, state, error }) => `The knowledge folder “${name}” ${state === 'missing' ? 'was not found' : `could not be read: ${error}`}.`),
    ].filter(Boolean);
  }

  /** → { rows, left, words }: the first `most` of the kind, how many more there are, and what is to be said over them. */
  function newestRows(kind, { memory, plans, notes, planWhere }, most) {
    const asked = { all: { memory, plan: plans, notes }, plan: { plan: plans }, handoff: { notes } }[kind];
    // All of them at once: each that came by itself would push the rows of the others down.
    if (Object.values(asked).some((answer) => !answer) || (asked.notes?.handoffs?.state === 'loading')) return { rows: [], left: 0, words: 'Loading…' };
    const all = allRows({ memory: asked.memory, plans: asked.plan, notes: asked.notes, planWhere }).filter((row) => kind === 'all' || row.kind === kind);
    const words = Object.keys(asked).filter((one) => asked[one] === 'failed').map((one) => NOT_READ[one]);
    if (kind === 'handoff' && !words.length) words.push(handoffWords(notes.handoffs));
    if (kind === 'all' && notes !== 'failed') words.push(...failedWords(notes));
    if (!words.length && !all.length) words.push(kind === 'plan' ? 'No plans yet. Claude writes them in plan mode.' : 'No notes yet. CLAUDE.md is one: Claude reads it in every session.');
    return { rows: all.slice(0, most), left: Math.max(0, all.length - most), words: words.filter(Boolean).join(' ') };
  }

  /**
   * What the page shows of a kind: { rows, left, words, sections, others }.
   *   kind     one of NOTE_KINDS
   *   most     so many rows at first, and more with "Show more"
   *   search   looks through every kind; another one than All shows its hits only
   *   others   how many the search has in the other kinds, when there is none in this one
   */
  function noteView({ kind, most = Infinity, planWhere, ...given }) {
    const none = { rows: [], left: 0, words: '', sections: [], others: 0 };
    if (!given.search && kind !== 'memory' && kind !== 'kb') return { ...none, ...newestRows(kind, { ...given, planWhere }, most) };
    const all = noteSections(given);
    if (kind === 'all') return { ...none, sections: all };
    const own = all.filter((section) => section.kind === kind).map((section) => ({ ...section, title: '' })); // the choice says it
    if (own.length && (!given.search || own[0].groups.length)) return { ...none, sections: own };
    if (given.search?.failed) return { ...none, sections: all };
    const others = given.search ? given.search.ids.size : 0;
    const { label } = NOTE_KINDS.find((one) => one.id === kind);
    return { ...none, others, words: given.search ? `Nothing found in ${label} for “${given.search.query}”${given.search.reading ? ' yet' : ''}.` : '' };
  }

  /**
   * memory      get-memories' answer, null while it is on its way, 'failed'
   * plans       get-plans' answer, the same
   * notes       get-notes' answer, the same
   * openState   (key) → whether the user opened (true) or closed (false) the group, or undefined
   * search      { query, ids: a Set, the best first, failed, reading: not all notes were read yet, open: a Map of the groups the user opened or closed in it } or null
   *
   * → [{ kind, title, source, words, offersSettings, groups }], a group being
   *   { key, label, tooltip, words, count, isOpen, files, groups }.
   */
  function noteSections({ memory, plans = [], notes, openState, search = null }) {
    const isHit = search ? (f) => search.ids.has(f.path || f.filePath) : () => true;
    const place = new Map([...search?.ids || []].map((id, i) => [id, i]));
    const placeOf = (f) => place.get(f.path || f.filePath);
    const bestOf = (g) => Math.min(...g.files.map(placeOf), ...g.groups.map(bestOf));
    const group = (key, label, all, more = {}) => {
      const files = all.filter(isHit);
      if (search) files.sort((a, b) => placeOf(a) - placeOf(b));
      const inner = more.groups || [];
      const count = files.length + inner.reduce((sum, g) => sum + g.count, 0);
      const chosen = search ? search.open?.get(key) : openState(key);
      const isShort = count <= OPEN_UP_TO || (!!search && search.ids.size <= HITS_OPEN);
      return { key, label, tooltip: '', words: '', ...more, files, groups: inner, count, isOpen: chosen ?? isShort };
    };
    // In a search the group with the best file comes first.
    const kept = (groups) => (search ? groups.filter((g) => g.count).sort((a, b) => bestOf(a) - bestOf(b)) : groups);

    const own = { kind: 'memory', title: '', source: sourceOf('memory'), words: '', groups: [] };
    if (memory === 'failed') own.words = NOT_READ.memory;
    else if (!memory) own.words = 'Loading…';
    else {
      own.groups = kept([group('__global__', 'Global', memory.global.files), ...memory.projects.map((p) => group(p.folder, p.shortName, p.files))])
        .filter((g) => g.count);
      if (!own.groups.length) own.words = 'No memory files yet. CLAUDE.md is one: Claude reads it in every session.';
    }

    const planned = { kind: 'plan', title: '', source: sourceOf('plan'), words: '', groups: [] };
    if (plans === 'failed') planned.words = NOT_READ.plan;
    else if (plans?.length) planned.groups = kept([group('plans', 'Plans', plans)]);

    const kb = { kind: 'kb', title: 'Knowledge', source: sourceOf('kb'), words: '', groups: [] };
    const handoffs = { kind: 'handoff', title: '', source: sourceOf('handoff'), words: '', groups: [] };
    if (notes === 'failed') kb.words = NOT_READ.notes;
    else if (!notes) kb.words = 'Loading…';
    else {
      kb.offersSettings = !notes.folders.length;
      if (kb.offersSettings) kb.words = 'No knowledge folder was chosen yet.';
      kb.groups = kept(notes.folders.map((folder) => {
        const bySub = new Map();
        for (const f of folder.files) {
          const sub = f.rel.slice(0, Math.max(0, f.rel.lastIndexOf('/')));
          if (!bySub.has(sub)) bySub.set(sub, []);
          bySub.get(sub).push(f);
        }
        const top = bySub.get('') || [];
        bySub.delete('');
        const key = `kb:${folder.path}`;
        return group(key, folder.name, top, {
          tooltip: folder.path,
          words: search ? '' : folderWords(folder),
          groups: kept([...bySub].sort(([a], [b]) => (a < b ? -1 : 1)).map(([sub, files]) => group(`${key}\u001f${sub}`, sub, files))),
        });
      }));
      handoffs.groups = kept([group('handoffs', 'Handoffs', notes.handoffs.files, { words: search ? '' : handoffWords(notes.handoffs) })]);
    }

    const sections = [own, planned, kb, handoffs];
    if (!search) return sections.filter((s) => s.words || s.groups.length);
    const found = sections.filter((s) => s.groups.length).map((s) => ({ ...s, words: '', offersSettings: false }));
    let words = '';
    if (search.failed) words = 'The notes could not be searched.';
    else if (!found.length) words = `Nothing found for “${search.query}”${search.reading ? ' yet' : ''}.`;
    if (!found.length) return [{ ...own, groups: [], words }];
    found[0].words = words;
    return found;
  }

  const api = { NOTE_KINDS, isNoteKind, sourceOf, noteView, noteSections, rowName, leftOutText, plural, twins };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteList = api;
})(typeof window !== 'undefined' ? window : globalThis);
