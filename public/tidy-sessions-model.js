// tidy-sessions-model.js: which sessions the page "Tidy up sessions" shows, in which
// order, and which of them are chosen. No page in here, so node can test it.
//
// A session: { id, name, folder, where, used, messages, archived, byProgram, marks,
// fileMs }. The page adds what is read later: bytes and usedMs (undefined until then, null when
// it cannot be told), gone.
//
// One with a mark is only ever chosen by a click or a key on its own row. The marks
// that histories give come while the files are read, so a choice remembers how it was
// made: one that was swept up with others loses its place when a mark arrives.

(function (root) {
  'use strict';

  const FEW_MESSAGES = 3;
  const SAME_TIME_MS = 1000; // the lists keep whole milliseconds
  /** Of a mark: the word in the row, and what it means. */
  const MARKS = {
    pinned: ['pinned', 'It is pinned'],
    label: ['label', 'It has a label'],
    project: ['project', 'It belongs to a project'],
    schedule: ['schedule', 'A scheduled task lists it among its last runs'],
    history: ['linked', 'The history of another session names it'],
  };
  const FIRST_ORDER = { name: 'up', folder: 'up', used: 'up', messages: 'up', size: 'down' };

  /** The same day so many months ago; the last one of the month when that has no such day. */
  function monthsBefore(nowMs, months) {
    const date = new Date(nowMs);
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() - months);
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
    return date.getTime();
  }

  /** filter: { words, state: 'all' | 'archived' | 'listed', months, few, gone, byProgram } */
  function matcher(filter, nowMs) {
    const words = String(filter.words || '').toLowerCase().split(/\s+/).filter(Boolean);
    const before = filter.months ? monthsBefore(nowMs, filter.months) : Infinity;
    return (one) => (filter.state !== 'archived' || one.archived) && (filter.state !== 'listed' || !one.archived)
      && one.used < before
      && (!filter.few || one.messages < FEW_MESSAGES)
      && (!filter.gone || one.gone === true)
      && (!filter.byProgram || one.byProgram)
      && (!words.length || words.every((word) => one.name.toLowerCase().includes(word)));
  }

  const texts = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const VALUES = { used: (one) => one.used, messages: (one) => one.messages, size: (one) => one.bytes ?? null };

  /** A sorted copy. What is not known yet stands last, whichever way it goes; equal ones go by their last use. */
  function sorted(list, { by, order }) {
    const way = order === 'down' ? -1 : 1;
    const value = VALUES[by];
    const compare = value
      ? (a, b) => {
        const [x, y] = [value(a), value(b)];
        if (x === null || y === null) return (x === null) - (y === null);
        return way * (x - y);
      }
      : by === 'folder' ? (a, b) => way * texts.compare(a.where, b.where) : (a, b) => way * texts.compare(a.name, b.name);
    return [...list].sort((a, b) => compare(a, b) || a.used - b.used || (a.id < b.id ? -1 : 1));
  }

  function createModel() {
    let all = [];
    let byId = new Map();
    let shown = [];
    let places = new Map(); // id -> where it stands in shown
    let filter = { words: '', state: 'all', months: 0, few: false, gone: false, byProgram: false };
    let sort = { by: 'used', order: 'up' };
    let now = 0;
    const chosen = new Map(); // id -> true: by hand, false: with others
    const read = new Set();   // whose files were read, the running ones too
    let toRead = 0;
    let usedSince = false;    // one was used after the list was read

    /** Shows what the filter lets through. A row that goes takes its choice along: nothing is done to what cannot be seen. */
    function refresh() {
      shown = sorted(all.filter(matcher(filter, now)), sort);
      places = new Map(shown.map((one, i) => [one.id, i]));
      for (const id of chosen.keys()) if (!places.has(id)) chosen.delete(id);
    }

    function sweep(list) {
      let left = 0;
      for (const one of list) {
        if (one.marks.length) { if (!chosen.has(one.id)) left++; } else if (!chosen.has(one.id)) chosen.set(one.id, false);
      }
      return left;
    }

    const model = {
      /** running: ids that are not listed; their histories are read for what they name. */
      load(sessions, running, nowMs) {
        all = sessions;
        byId = new Map(all.map((one) => [one.id, one]));
        now = nowMs;
        chosen.clear();
        read.clear();
        toRead = all.length + running.length;
        usedSince = false;
        refresh();
      },
      get shown() { return shown; },
      get total() { return all.length; },
      get filter() { return filter; },
      get sort() { return sort; },
      get: (id) => byId.get(id),
      placeOf: (id) => places.get(id) ?? -1,
      setFilter(change) { filter = { ...filter, ...change }; refresh(); },
      /** Once more on the same column turns it round. */
      sortBy(by) {
        const turned = sort.order === 'up' ? 'down' : 'up';
        sort = { by, order: sort.by === by ? turned : FIRST_ORDER[by] };
        refresh();
      },
      refresh,

      isChosen: (id) => chosen.has(id),
      toggle(id) { if (!chosen.delete(id) && places.has(id)) chosen.set(id, true); },
      /** From one row to another, both included. Answers how many were left out for their mark. */
      chooseRange: (from, to) => sweep(shown.slice(Math.min(from, to), Math.max(from, to) + 1)),
      chooseAll: () => sweep(shown),
      chooseNone() { chosen.clear(); },

      /** What was read of some sessions: { id, bytes, usedMs, points }. */
      addSizes(sizes) {
        for (const { id, bytes, usedMs, points } of sizes) {
          read.add(id);
          const one = byId.get(id);
          if (one) Object.assign(one, { bytes, usedMs });
          if (one?.fileMs && usedMs > Math.max(one.fileMs + SAME_TIME_MS, one.used)) { one.used = usedMs; usedSince = true; }
          for (const other of points || []) model.mark(other, 'history');
        }
      },
      /** What was read can change the order and what a filter lets through: rows move once, when all is read. */
      settle() {
        if (usedSince || sort.by === 'size') refresh();
        usedSince = false;
      },
      /**
       * How some are now (now() of tidy-sessions.js). One that is missing runs or is gone. A mark that was not
       * in the row yet ends any choice, also one by hand: it was made without it.
       */
      update(ids, sessions) {
        const now = new Map(sessions.map((one) => [one.id, one]));
        for (const { id, archived, marks } of sessions) {
          const one = byId.get(id);
          if (!one) continue;
          one.archived = archived;
          for (const name of marks) if (!one.marks.includes(name)) { model.mark(id, name); chosen.delete(id); }
        }
        model.remove(ids.filter((id) => !now.has(id)));
        refresh();
      },
      mark(id, name) {
        const one = byId.get(id);
        if (!one || one.marks.includes(name)) return;
        one.marks = [...one.marks, name];
        if (chosen.get(id) === false) chosen.delete(id);
      },
      setGone(folders) {
        const gone = new Set(folders);
        for (const one of all) one.gone = gone.has(one.folder);
        if (filter.gone) refresh();
      },
      reading: () => ({ done: read.size, of: toRead, isDone: read.size >= toRead }),

      /** What the buttons work on. bytes: of those that are known; waits: the marks or the sizes for it are not all read. */
      choice() {
        const list = shown.filter((one) => chosen.has(one.id));
        const sum = (some) => some.reduce((bytes, one) => bytes + (one.bytes || 0), 0);
        const archived = list.filter((one) => one.archived);
        const swept = list.some((one) => chosen.get(one.id) === false);
        return {
          list, archived,
          toDelete: archived.filter((one) => one.usedMs !== null), // the others have no transcript any more
          listed: list.filter((one) => !one.archived),
          bytes: sum(list),
          sizesKnown: list.every((one) => one.bytes !== undefined),
          marksWait: swept && read.size < toRead,
          deleteWaits: archived.some((one) => one.usedMs === undefined),
        };
      },

      setArchived(ids, archived) {
        for (const id of ids) if (byId.has(id)) byId.get(id).archived = archived;
      },
      remove(ids) {
        const gone = new Set(ids);
        all = all.filter((one) => !gone.has(one.id));
        for (const id of gone) {
          // One that was not read yet still is, for what its history names.
          if (byId.delete(id) && read.delete(id)) toRead--;
        }
      },
    };
    return model;
  }

  const count = (n) => n.toLocaleString();
  const sessions = (n) => (n === 1 ? '1 session' : `${count(n)} sessions`);

  const newestOf = (list) => list.reduce((newest, one) => (one.used > (newest?.used || 0) ? one : newest), null);

  /** The question before some are deleted. notArchived, missing: how many chosen ones stay, the latter without a transcript. */
  function deleteQuestion(list, { notArchived = 0, missing = 0, sizeText, timeText, bin }) {
    const newest = newestOf(list);
    const marked = list.filter((one) => one.marks.length).length;
    const bytes = list.reduce((sum, one) => sum + (one.bytes || 0), 0);
    const lines = [sizeText(bytes) + (newest ? `. ${list.length === 1 ? 'It is' : 'The newest of them is'} “${newest.name}”, last used ${timeText(newest.used)}.` : '.')];
    if (marked) lines.push(`${count(marked)} of them ${marked === 1 ? 'has' : 'have'} a mark, such as pinned or named by another session.`);
    if (notArchived) lines.push(`${sessions(notArchived)} you chose ${notArchived === 1 ? 'is' : 'are'} not archived and will stay.`);
    if (missing) lines.push(`${sessions(missing)} you chose ${missing === 1 ? 'has' : 'have'} no transcript any more and will stay.`);
    return `Delete ${sessions(list.length)}?\n\n${lines.join('\n')}\n\n`
      + `The conversations, those of their agents and what Claude Code keeps to undo their changes go to the ${bin}. The files of your projects stay as they are.`;
  }

  const DONE = { archive: 'Archived', unarchive: 'Took out of the archive:', delete: 'Deleted' };

  /** What a run did, in one line. left: how many were not done; partly: of how many a part is still there; stopped: how many were to come. */
  function resultText(kind, { done, bytes = 0, left = 0, partly = 0, stopped = 0, sizeText = String, bin = '' }) {
    const parts = [done ? `${DONE[kind]} ${sessions(done)}${kind === 'delete' ? `, ${sizeText(bytes)}` : ''}.` : 'Nothing was changed.'];
    if (done && bin) parts.push(`${done === 1 ? 'It is' : 'They are'} in the ${bin}.`);
    if (partly) parts.push(`Of ${count(partly)} a part is still there.`);
    if (left) parts.push(`${count(left)} could not be ${{ archive: 'archived', unarchive: 'taken out', delete: 'deleted' }[kind]}.`);
    if (stopped) parts.push(`Stopped: ${count(stopped)} not tried.`);
    return parts.join(' ');
  }

  /** [{ why, names }], the most frequent reason first. */
  function reasons(left) {
    const found = new Map();
    for (const { name, why } of left) found.set(why, [...(found.get(why) || []), name]);
    return [...found].map(([why, names]) => ({ why, names })).sort((a, b) => b.names.length - a.names.length);
  }

  const exported = { createModel, MARKS, monthsBefore, deleteQuestion, resultText, reasons, sessions };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  else root.TidySessionsModel = exported;
})(typeof window !== 'undefined' ? window : globalThis);
