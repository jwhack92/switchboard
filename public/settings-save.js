// Saving on the Settings page. There is no Save: a switch or a list is saved when it is changed,
// a field when Enter is pressed or the keyboard leaves it, and also when the page, its window or
// the app closes. What cannot be saved, a number out of its range for one, is said at the field
// and kept with it (sessionStorage), over another view and over a reload.
//
//   const save = SettingsSave.create({ entries, field, row, under, write, storeKey, told, changed, mayWrite })
//     entries   those with a value (settings-list.js)
//     field     the control of an id
//     row       what is stored of its own, by key. It is kept up to date here
//     under     what counts where row has nothing, by key. Kept up to date here too
//     write(patch, unset, was)  answers a promise; { ok: false, error } and a throw are refusals. was: only for Undo, what it
//               takes away. now with a refusal: another window has changed that since, and this is what counts
//     storeKey  under which the typed text that was not saved is kept
//     told({ saved: entry, isFinal } | { undone: entry } | { stale: entry } | { problem: entry, text })
//               isFinal: no Undo for it. stale: another window changed it since, so Undo is no longer offered.
//               With a text when it was pressed already
//               text '' : it is right again
//     changed() after any of the values changed: the marks
//     mayWrite(entry, value, now, isUndo)  null: no question. Else a promise: false is not to be written, 'final'
//               is written and cannot be taken back
//   save.flush({ isLast })  saves what is typed. Its promise is there when all of it is written or refused.
//                    isLast: the page goes, so nothing is asked, and what needs a question is left
//   save.problems()  the entries that are not saved: [{ entry, text }]
//   save.reset(key), save.undo(), save.canUndo()
//   save.take(patch, unset)  another window has saved these
//   save.takeUnder(patch)    the same for what is under the row
//   save.valueOf(key), save.isOwn(key)
//   SettingsSave.valueOf(row, under, key)  what counts, as the control has it
//
// Only the one that was changed is written, never the form: another window may have saved since.
(function () {
  const { DANGEROUS_SKIP, parse } = window.SettingsRows; // the script before this one

  /** The permission mode is one choice over two names. */
  const namesOf = (key) => (key === 'permissionMode' ? ['permissionMode', 'dangerouslySkipPermissions'] : [key]);
  /** The value of a setting among these, as its control has it. */
  const pick = (values, key) => (key === 'permissionMode' && values.dangerouslySkipPermissions ? DANGEROUS_SKIP : values[key] ?? '');
  // Each of the two names of the permission mode counts for itself: a file of an earlier version can have only one.
  const valueIn = (row, under, key) => pick({ ...under, ...Object.fromEntries(namesOf(key)
    .filter((name) => row[name] !== undefined && (row[name] !== null || key === 'permissionMode')).map((name) => [name, row[name]])) }, key);
  const spread = (key, value) => {
    if (key !== 'permissionMode') return { [key]: value };
    if (value === undefined) return { permissionMode: undefined, dangerouslySkipPermissions: undefined };
    const isSkip = value === DANGEROUS_SKIP;
    return { permissionMode: isSkip ? null : value || null, dangerouslySkipPermissions: isSkip };
  };

  function create({ entries, field, row, under, write, storeKey, told, changed, mayWrite = () => null }) {
    const byKey = new Map(entries.map((entry) => [entry.key, entry]));
    const problems = new Map(); // key -> what is wrong with what is typed
    const turns = new Map();    // key -> the number of its last write: an older answer changes nothing
    const waiting = new Map();  // key -> the values that were sent and have no answer yet
    const stored = { ...row };  // what main has, where row is ahead of it
    const shown = new Map();    // key -> the text that was put into its field: as long as it stands there, nobody has typed
    const running = new Set();  // promises
    const asking = new Set();   // keys with a question on the screen
    let last = null;            // { key, before } of the last write, for Undo

    const el = (key) => field(byKey.get(key).id);
    // As before: null is a value of the permission mode, and of no other.
    const isOwn = (key) => (key === 'permissionMode' ? namesOf(key).some((name) => row[name] !== undefined) : row[key] !== undefined && row[key] !== null);
    const base = (key) => pick(under, key);
    const valueOf = (key) => valueIn(row, under, key);
    const some = (key, values) => Object.fromEntries(namesOf(key).map((name) => [name, values[name]]));
    const apply = (all, values) => { for (const [name, value] of Object.entries(values)) if (value === undefined) delete all[name]; else all[name] = value; };
    const put = (key) => {
      const [control, value] = [el(key), valueOf(key)];
      if (control.type === 'checkbox') control.checked = value === true; else control.value = String(value);
      shown.set(key, control.value);
    };
    const isTyped = (key) => ['number', 'text'].includes(byKey.get(key).kind);
    const differs = (key) => {
      if (!el(key)) return false; // the form is gone from the page
      // Not looked at closer: a file can hold what no field takes, a number out of its range for one.
      if (el(key).value === shown.get(key)) return false;
      const { value, error } = parse(byKey.get(key), el(key));
      return !!error || String(value) !== String(valueOf(key));
    };

    const isBeingTyped = (key) => isTyped(key) && (problems.has(key) || differs(key));

    // --- What is typed and not saved ---

    const drafts = () => { try { return JSON.parse(sessionStorage.getItem(storeKey)) || {}; } catch { return {}; } };
    function keep(key, text) {
      try {
        const all = drafts();
        if (text === undefined ? !(key in all) : all[key] === text) return;
        if (text === undefined) delete all[key]; else all[key] = text;
        if (Object.keys(all).length) sessionStorage.setItem(storeKey, JSON.stringify(all)); else sessionStorage.removeItem(storeKey);
      } catch { /* a page without a store: it is only not there after a reload */ }
    }
    function setProblem(key, text) {
      if (!text && !problems.has(key)) return;
      if (text) problems.set(key, text); else problems.delete(key);
      told({ problem: byKey.get(key), text });
    }

    // --- Writing ---

    /** values: { name: value or undefined }. Sent before this returns, or a page that goes would take it along. */
    function send(key, values, { isUndo = false, isFinal = false } = {}) {
      const turn = (turns.get(key) || 0) + 1;
      turns.set(key, turn);
      waiting.set(key, [...(waiting.get(key) || []), values]);
      const was = isUndo ? some(key, row) : null;
      apply(row, values);
      shown.set(key, el(key).value);
      keep(key);
      setProblem(key, '');
      changed();
      const unset = Object.keys(values).filter((name) => values[name] === undefined);
      const patch = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
      let sent;
      try { sent = Promise.resolve(write(patch, unset, was)); } catch (err) { sent = Promise.reject(err); }
      const done = sent.then((reply) => { if (reply?.ok === false) throw Object.assign(new Error(reply.error || 'There was no answer.'), { now: reply.now }); }).then(() => {
        const before = some(key, stored);
        apply(stored, values);
        if (turns.get(key) !== turn) return;
        last = isUndo || isFinal ? null : { key, before };
        told(isUndo ? { undone: byKey.get(key) } : { saved: byKey.get(key), isFinal });
      }, (err) => {
        if (err.now) apply(stored, err.now);
        if (turns.get(key) !== turn) return;
        apply(row, some(key, stored));
        shown.delete(key);
        if (err.now) {
          last = null;
          put(key);
          told({ stale: byKey.get(key), text: err.message });
          changed();
          return;
        }
        // A field keeps what was typed. A switch would show what is not so.
        if (isTyped(key) && !isUndo) keep(key, el(key).value); else put(key);
        setProblem(key, `Not saved. ${plainWords(err).text.replace(/^Not saved\.? */, '')}`);
        changed();
      }).finally(() => { waiting.set(key, waiting.get(key).filter((one) => one !== values)); running.delete(done); });
      running.add(done);
    }

    /** Writes, after a question where one is needed. */
    function change(key, value, more) {
      const values = more?.values || spread(key, value);
      const next = value === undefined ? base(key) : value;
      const answer = mayWrite(byKey.get(key), next, valueOf(key), !!more?.isUndo);
      if (!answer) { send(key, values, more); if (value === undefined || more?.isUndo) put(key); return; }
      if (asking.has(key)) return;
      asking.add(key);
      const done = Promise.resolve(answer).then((yes) => {
        if (yes) send(key, values, { ...more, isFinal: yes === 'final' });
        else keep(key);
        put(key);
        changed();
      }).finally(() => { asking.delete(key); running.delete(done); });
      running.add(done);
    }

    function commit(key) {
      if (asking.has(key)) return;
      const { value, error } = parse(byKey.get(key), el(key));
      if (error) {
        keep(key, el(key).value);
        setProblem(key, error);
        return;
      }
      if (value === undefined ? !isOwn(key) : String(value) === String(valueOf(key))) {
        keep(key);
        setProblem(key, '');
        if (value === undefined) put(key);
        return;
      }
      change(key, value);
    }

    // The window is left, not the field: what is half typed goes on when the user comes back, and counts only then.
    const isAway = (key) => isTyped(key) && document.activeElement === el(key) && document.hasFocus?.() === false;

    for (const { key } of entries) {
      const control = el(key);
      shown.set(key, control.value);
      control.addEventListener('change', () => { if (!isAway(key)) commit(key); });
      if (!isTyped(key)) continue;
      control.addEventListener('input', () => { keep(key, differs(key) ? control.value : undefined); setProblem(key, ''); });
      // Where the browser tells no "change": the field was hidden with its page, or its text put there by the app.
      control.addEventListener('focusout', () => { if (differs(key) && !problems.has(key) && !isAway(key)) commit(key); });
      control.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !e.repeat && differs(key)) commit(key); });
    }

    async function flush({ isLast = false } = {}) {
      for (const { key, asks } of entries) if (!(asks && isLast) && isTyped(key) && differs(key) && !problems.has(key)) commit(key);
      while (running.size) await Promise.all(running);
    }

    /** What was typed before the page was loaded again, or left behind with an error. */
    function takeBack() {
      for (const [key, text] of Object.entries(drafts())) {
        if (!byKey.has(key)) continue;
        el(key).value = text;
        commit(key);
      }
    }

    return {
      flush, takeBack, valueOf, isOwn, put,
      problems: () => [...problems].map(([key, text]) => ({ entry: byKey.get(key), text })),
      isUnsaved: () => problems.size > 0 || entries.some(({ key }) => isTyped(key) && differs(key)),
      reset: (key) => change(key, undefined),
      canUndo: () => !!last,
      undo() {
        if (!last) return null;
        const { key, before } = last;
        const value = namesOf(key).every((name) => before[name] === undefined) ? undefined : pick(before, key);
        change(key, value, { values: before, isUndo: true });
        return byKey.get(key);
      },
      take(patch, unset = []) {
        for (const { key } of entries) {
          const names = namesOf(key).filter((name) => name in patch || unset.includes(name));
          if (!names.length) continue;
          const news = Object.fromEntries(names.map((name) => [name, unset.includes(name) ? undefined : patch[name]]));
          // Its own write comes back too, and an older one must not undo a newer.
          const words = (values) => String(valueIn(values, under, key));
          if (waiting.get(key)?.some((sent) => words(sent) === words(news))) continue;
          const isTouched = isBeingTyped(key);
          const was = String(valueOf(key));
          apply(stored, news);
          if (waiting.get(key)?.length) continue; // the newer one is on its way, or is refused and this counts
          apply(row, news);
          if (last?.key === key && String(valueOf(key)) !== was) { last = null; told({ stale: byKey.get(key) }); }
          if (!isTouched && !asking.has(key)) put(key); else shown.delete(key); // the text from before is no longer what is stored
        }
        changed();
      },
      takeUnder(patch) {
        const still = entries.filter(({ key }) => !isBeingTyped(key) && !asking.has(key));
        Object.assign(under, patch);
        shown.clear();
        for (const { key } of still) put(key);
        changed();
      },
    };
  }

  window.SettingsSave = { create, pick, valueOf: valueIn };
})();
