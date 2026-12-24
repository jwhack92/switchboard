// note-list.js: what the Memory tab lists, as data.
//
// noteSections() turns main's answers (get-memories, get-notes) and a search into
// sections and groups with their words; plans-memory-view.js draws them. All that
// the tab can say is decided here, so that a test can ask for each state.
// Pure: no DOM.

(function (root) {
  const OPEN_UP_TO = 30;      // files; a larger group starts closed
  const HITS_OPEN = 300;      // up to so many hits of a search are all shown; drawing thousands takes a second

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

  /**
   * memory      get-memories' answer, null while it is on its way, 'failed'
   * notes       get-notes' answer, the same
   * openState   (key) → whether the user opened (true) or closed (false) the group, or undefined
   * search      { query, ids: a Set, the best first, failed, open: a Map of the groups the user opened or closed in it } or null
   *
   * → [{ kind, title, source, words, offersSettings, groups }], a group being
   *   { key, label, tooltip, words, count, isOpen, files, groups }.
   */
  function noteSections({ memory, notes, openState, search = null }) {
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

    const own = { kind: 'memory', title: '', source: 'Agent file', words: '', groups: [] };
    if (memory === 'failed') own.words = 'The agent files could not be read.';
    else if (!memory) own.words = 'Loading…';
    else {
      own.groups = kept([group('__global__', 'Global', memory.global.files), ...memory.projects.map((p) => group(p.folder, p.shortName, p.files))])
        .filter((g) => g.count);
      if (!own.groups.length) own.words = 'No agent files yet. CLAUDE.md is one: Claude reads it in every session.';
    }

    const kb = { kind: 'kb', title: 'Knowledge', source: 'Knowledge', words: '', groups: [] };
    const handoffs = { kind: 'handoff', title: '', source: 'Handoff', words: '', groups: [] };
    if (notes === 'failed') kb.words = 'The knowledge folders and handoffs could not be read.';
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

    const sections = [own, kb, handoffs];
    if (!search) return sections.filter((s) => s.words || s.groups.length);
    const found = sections.filter((s) => s.groups.length).map((s) => ({ ...s, words: '', offersSettings: false }));
    let words = '';
    if (search.failed) words = 'The notes could not be searched.';
    else if (!found.length) words = `Nothing found for “${search.query}”.`;
    if (!found.length) return [{ ...own, groups: [], words }];
    found[0].words = words;
    return found;
  }

  const api = { noteSections, leftOutText, plural, twins };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteList = api;
})(typeof window !== 'undefined' ? window : globalThis);
