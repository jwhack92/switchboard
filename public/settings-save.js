// Saving on the Settings page. There is no Save: a switch or a list is saved when it is changed,
// a field when Enter is pressed or the keyboard leaves it, and also when the page, its window or
// the app closes. What cannot be saved, a number out of its range for one, is said at the field
// and kept with it (sessionStorage), over another view and over a reload.
//
//   const save = SettingsSave.create({ entries, field, row, base, write, storeKey, told, changed, mayWrite })
//     entries   those with a value (settings-list.js)
//     field     the control of an id
//     row       what is stored of its own, by key. It is kept up to date here
//     base(key) what counts where row has nothing
//     write(patch, unset)  answers a promise; { ok: false, error } and a throw are refusals
//     storeKey  under which the typed text that was not saved is kept
//     told({ saved: entry } | { undone: entry } | { problem: entry, text })   text '' : it is right again
//     changed() after any of the values changed: the marks
//     mayWrite(entry, value, now)  false or a promise of it: not to be written. null: no question
//   save.flush()     saves what is typed. Its promise is there when all of it is written or refused
//   save.problems()  the entries that are not saved: [{ entry, text }]
//   save.reset(key), save.undo(), save.canUndo()
//   save.take(patch) another window has saved these. undefined: there is no value of its own any more
//   save.baseChanged() what base() answers is another: the fields without a value of their own show it
//   save.valueOf(key), save.isOwn(key)
//
// Only the one that was changed is written, never the form: another window may have saved since.
(function () {
  const { DANGEROUS_SKIP, parse } = window.SettingsRows; // the script before this one

  /** The permission mode is one choice over two names. */
  const namesOf = (key) => (key === 'permissionMode' ? ['permissionMode', 'dangerouslySkipPermissions'] : [key]);
  /** The value of a setting among these, as its control has it. */
  const pick = (values, key) => (key === 'permissionMode' && values.dangerouslySkipPermissions ? DANGEROUS_SKIP : values[key] ?? '');
  const spread = (key, value) => {
    if (key !== 'permissionMode') return { [key]: value };
    if (value === undefined) return { permissionMode: undefined, dangerouslySkipPermissions: undefined };
    const isSkip = value === DANGEROUS_SKIP;
    return { permissionMode: isSkip ? null : value || null, dangerouslySkipPermissions: isSkip };
  };

  function create({ entries, field, row, base, write, storeKey, told, changed, mayWrite = () => null }) {
    const byKey = new Map(entries.map((entry) => [entry.key, entry]));
    const problems = new Map(); // key -> what is wrong with what is typed
    const turns = new Map();    // key -> the number of its last write: an older answer changes nothing
    const waiting = new Map();  // key -> writes without an answer
    const running = new Set();  // promises
    const asking = new Set();   // keys with a question on the screen
    let last = null;            // { key, before } of the last write, for Undo

    const el = (key) => field(byKey.get(key).id);
    // As before: null is a value of the permission mode, and of no other.
    const isOwn = (key) => (key === 'permissionMode' ? namesOf(key).some((name) => row[name] !== undefined) : row[key] !== undefined && row[key] !== null);
    const valueOf = (key) => (isOwn(key) ? pick(row, key) : base(key));
    const put = (key) => {
      const [control, value] = [el(key), valueOf(key)];
      if (control.type === 'checkbox') control.checked = value === true; else control.value = String(value);
    };
    const isTyped = (key) => ['number', 'text'].includes(byKey.get(key).kind);
    const differs = (key) => {
      if (!el(key)) return false; // the form is gone from the page
      const { value, error } = parse(byKey.get(key), el(key));
      return !!error || String(value) !== String(valueOf(key));
    };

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
    function send(key, values, { isUndo = false } = {}) {
      const before = Object.fromEntries(namesOf(key).map((name) => [name, row[name]]));
      const apply = (all) => { for (const [name, value] of Object.entries(all)) if (value === undefined) delete row[name]; else row[name] = value; };
      const turn = (turns.get(key) || 0) + 1;
      turns.set(key, turn);
      waiting.set(key, (waiting.get(key) || 0) + 1);
      apply(values);
      keep(key);
      setProblem(key, '');
      changed();
      const unset = Object.keys(values).filter((name) => values[name] === undefined);
      const patch = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
      let sent;
      try { sent = Promise.resolve(write(patch, unset)); } catch (err) { sent = Promise.reject(err); }
      const done = sent.then((reply) => { if (reply?.ok === false) throw new Error(reply.error || 'There was no answer.'); }).then(() => {
        if (turns.get(key) !== turn) return;
        last = isUndo ? null : { key, before };
        told(isUndo ? { undone: byKey.get(key) } : { saved: byKey.get(key) });
      }, (err) => {
        if (turns.get(key) !== turn) return;
        apply(before);
        // A field keeps what was typed. A switch would show what is not so.
        if (isTyped(key) && !isUndo) keep(key, el(key).value); else put(key);
        setProblem(key, `Not saved. ${String(err?.message || err).replace(/^Not saved\.? */, '')}`);
        changed();
      }).finally(() => { waiting.set(key, waiting.get(key) - 1); running.delete(done); });
      running.add(done);
    }

    /** Writes, after a question where one is needed. */
    function change(key, value, more) {
      const values = more?.values || spread(key, value);
      const next = value === undefined ? base(key) : value;
      const answer = mayWrite(byKey.get(key), next, valueOf(key));
      if (!answer) { send(key, values, more); if (value === undefined || more?.isUndo) put(key); return; }
      if (asking.has(key)) return;
      asking.add(key);
      const done = Promise.resolve(answer).then((yes) => {
        if (yes) send(key, values, more);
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

    for (const { key } of entries) {
      const control = el(key);
      control.addEventListener('change', () => commit(key));
      if (!isTyped(key)) continue;
      control.addEventListener('input', () => { keep(key, differs(key) ? control.value : undefined); setProblem(key, ''); });
      // Where the browser tells no "change": the field was hidden with its page, or its text put there by the app.
      control.addEventListener('focusout', () => { if (differs(key) && !problems.has(key)) commit(key); });
      control.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !e.repeat && differs(key)) commit(key); });
    }

    async function flush() {
      for (const { key } of entries) if (isTyped(key) && differs(key) && !problems.has(key)) commit(key);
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
      baseChanged() {
        for (const { key } of entries) if (!isOwn(key) && !waiting.get(key) && !asking.has(key) && !problems.has(key) && !(key in drafts())) put(key);
        changed();
      },
      take(patch) {
        for (const { key } of entries) {
          const names = namesOf(key).filter((name) => name in patch);
          // Its own write comes back too, and an older one must not undo a newer.
          if (!names.length || waiting.get(key)) continue;
          const wasTyped = isTyped(key) && (problems.has(key) || differs(key));
          for (const name of names) row[name] = patch[name];
          if (!wasTyped && !asking.has(key)) put(key);
        }
        changed();
      },
    };
  }

  window.SettingsSave = { create, pick };
})();
